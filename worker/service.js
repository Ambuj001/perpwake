import {spendingBudget} from "./spending-budget.js";
import {buyReport,checkReceipts} from "./report-purchase.js";
import {carryStatus} from "./hbar-carry.js";
import {strategyProof} from "./strategy-proof.js";
import {runRelay,relayConfig} from "./relay.js";
import {hederaAction} from "../harness/hedera-mainnet.js";
import {resolve,dirname,join} from "node:path";
import {createHash} from "node:crypto";
import https from "node:https";
import {readFileSync} from "node:fs";
import {verifyOwnerSession} from "../api/login.js";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { verifyMessage } from "viem";
import { runMarket } from "./run-market.js";
import { initial, validate } from "./engine.js";
const db = new DatabaseSync(process.env.SHADOW_DB || "shadow.sqlite");
db.exec(
  "PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, config TEXT,state TEXT);CREATE TABLE IF NOT EXISTS journal(id TEXT,time INTEGER,event TEXT,state TEXT);CREATE TABLE IF NOT EXISTS commands(nonce TEXT PRIMARY KEY)",
);
const spending = spendingBudget(db);
const allow = (process.env.SHADOW_OWNERS || "").toLowerCase().split(","),
  jobs = new Map();
let schedules;
async function start(id, c, s) {
  const persist = (event, now) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (event) {
        db.prepare("INSERT INTO journal VALUES(?,?,?,?)").run(
          id,
          now,
          event,
          JSON.stringify(s),
        );
      }
      db.prepare("UPDATE agents SET state=? WHERE id=?").run(
        JSON.stringify(s),
        id,
      );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  let runner;
  if(c.kind==="hosted-relay") runner=runRelay(c,s,persist);
  else {
    schedules ??= await fetch("https://api.arcus.xyz/v1/markets/feeSchedules",{signal:AbortSignal.timeout(8000)}).then(r=>r.json());
    runner=runMarket(c,s,schedules,persist);
  }
  jobs.set(id, { s, ...runner });
}
for (const r of db.prepare("SELECT * FROM agents").all()) {
  const s = JSON.parse(r.state);
  if (s.pending)
    db.prepare("INSERT INTO journal VALUES(?,?,?,?)").run(
      r.id,
      Date.now(),
      "unresolved order on restart",
      JSON.stringify(s),
    );
  if (s.pending?.posted) s.halt = "reconciliation required";
  s.pending = null;
  db.prepare("UPDATE agents SET state=? WHERE id=?").run(
    JSON.stringify(s),
    r.id,
  );
  await start(r.id, JSON.parse(r.config), s);
}
const serve = async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
      if(req.url==="/carry" && req.method==="GET")return res.end(JSON.stringify(carryStatus));
      if (req.url === "/health")
        return res.end(JSON.stringify({ mode: "shadow", agents: jobs.size }));
      if (req.method !== "POST" || req.url !== "/command")
        throw Error("Invalid request");
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 16000) throw Error("Request too large");
      }
      const { message, signature } = JSON.parse(raw),
        m = JSON.parse(message);
      if(process.env.REQUIRE_PRIVY==="1" && (await verifyOwnerSession(req.headers.cookie)).address !== m.owner?.toLowerCase())throw Error("Sign in to the owner profile.");
      if (
        m.domain !== "perpwake.vercel.app/shadow" ||
        (!allow.includes(m.owner.toLowerCase()) && !(process.env.PUBLIC_RELAY === "1" && m.config?.kind === "hosted-relay")) ||
        !Number.isSafeInteger(m.time) ||
        Math.abs(Date.now() - m.time) > 60000 ||
        !/^\d{1,40}$/.test(m.slot) ||
        !(await verifyMessage({ address: m.owner, message, signature }))
      )
        throw Error("Invalid owner command");
      if(!["start","status","pause","model","checkpoint","hcsticket","hcspublish","strategyTicket","strategyStart","strategyVerify","budgetSet","budgetStatus","budgetBuy"].includes(m.action) || typeof m.nonce!=="string" || m.nonce.length>80)throw Error("Invalid command");
      if(m.config?.kind==="hosted-relay")m.config=relayConfig(m.config);
      db.prepare("INSERT INTO commands VALUES(?)").run(m.nonce);
      const id = m.owner.toLowerCase() + ":" + m.slot,
        old = jobs.get(id);
      if (["budgetSet","budgetStatus","budgetBuy"].includes(m.action)) {
        if (m.config?.kind !== "hosted-relay") throw Error("Choose hosted Relay.");
        if (m.action==="budgetSet") return res.end(JSON.stringify(spending.set(id,m.cap)));
        if (m.action==="budgetBuy") return res.end(JSON.stringify(await buyReport(id,spending)));
        await checkReceipts(db,id);
        return res.end(JSON.stringify(spending.status(id)));
      }
      const provider=m.provider || "native";
      const credential=JSON.parse(raw).credential;
      let startingProof;
      if (["strategyTicket","strategyStart","strategyVerify"].includes(m.action)) {
        if (m.config?.kind !== "hosted-relay") throw Error("Choose hosted Relay.");
        const stored = db.prepare("SELECT config,state FROM agents WHERE id=?").get(id);
        const verifying = m.action === "strategyVerify";
        if (verifying && !JSON.parse(stored?.state || "{}").startingProof)
          throw Error("This slot has no starting strategy proof.");
        if (!verifying && stored) throw Error("Choose an unused slot for a new strategy proof.");
        const config = verifying ? JSON.parse(stored.config) : m.config;
        const { journal, digest } = strategyProof(m.owner, m.slot, config);
        const proof = { schema:"perpwake.strategy.v1", digest, strategySummary:journal,
          receiptPath:join(dirname(resolve(process.env.SHADOW_DB || "shadow.sqlite")),digest+".hcs") };
        const input = {owner:m.owner.toLowerCase(),file:digest,signature:m.receiptSignature,nonce:m.receiptNonce};
        if (verifying) {
          if (JSON.parse(stored.state).startingProof.digest !== digest) throw Error("Starting settings changed.");
          const receipt = await hederaAction("verify",input,proof);
          return res.end(JSON.stringify({journal,digest,...receipt}));
        }
        if (m.action === "strategyTicket") {
          const ticket = await hederaAction("ticket",input,proof);
          return res.end(JSON.stringify({...ticket,journal,digest}));
        }
        if (m.digest !== digest) throw Error("Request a matching strategy ticket.");
        // A confirmed publication can be reused if starting the worker previously failed.
        const fs = await import("node:fs/promises");
        const previous = await fs.readFile(proof.receiptPath,"utf8").then(JSON.parse).catch(e=>{
          if(e.code === "ENOENT") return null;
          throw e;
        });
        const receipt = previous || await hederaAction("publish",input,proof);
        if(receipt.state !== "Confirmed" || receipt.digest !== digest) throw Error("Reconcile the pending HCS receipt.");
        startingProof = {digest,topic:receipt.topic,sequence:receipt.sequence,transaction:receipt.transaction};
        m.action = "start";
      }
      if(m.action==="model"){
        if(!["native","openai","anthropic"].includes(provider) || (provider!=="native" && (typeof credential!=="string" || credential.length<12 || credential.length>2048)))throw Error("Select a provider and enter your provider API key.");
        if(m.config?.kind!=="hosted-relay" || (old && !old.attach))throw Error("Select hosted Relay.");
        if(old)old.attach(provider,credential);
        else m.action="startModel";
      }
      if(m.action==="hcsticket" || m.action==="hcspublish"){
        if(!old?.s.checkpoint || old.s.checkpoint!==m.digest)throw Error("Export a current checkpoint first.");
        const input={owner:m.owner.toLowerCase(),file:m.digest,signature:m.receiptSignature,nonce:m.receiptNonce};
        const proof={digest:m.digest,receiptPath:join(dirname(resolve(process.env.SHADOW_DB || "shadow.sqlite")),m.digest+".hcs")};
        return res.end(JSON.stringify(await hederaAction(m.action==="hcsticket"?"ticket":"publish",input,proof)));
      }
      if(m.action==="checkpoint"){
        if(!old?.attach)throw Error("Hosted Relay unavailable.");
        const events=db.prepare("SELECT time,event,state FROM journal WHERE id=? ORDER BY rowid DESC LIMIT 32").all(id).reverse().map(row=>({time:row.time,event:row.event,model:JSON.parse(row.state).model?.review}));
        const journal=JSON.stringify({schema:"perpwake.shadow.checkpoint.v1",owner:m.owner.toLowerCase(),slot:m.slot,network:"shadow",observedAt:old.s.observedAt,quotes:old.s.quotes,events,provider:old.s.provider,review:old.s.review,model:old.s.model,state:old.s.ledger});
        const digest=createHash("sha256").update(journal).digest("hex");
        old.s.checkpoint=digest;
        db.prepare("UPDATE agents SET state=? WHERE id=?").run(JSON.stringify(old.s),id);
        return res.end(JSON.stringify({journal,digest}));
      }
      if (
        m.action === "start" &&
        old &&
        JSON.stringify(m.config) !==
          db.prepare("SELECT config FROM agents WHERE id=?").get(id).config
      )
        throw Error("Create a new slot for changed settings");
      if (["start","startModel"].includes(m.action) && !old) {
        const relay=m.config.kind==="hosted-relay";
        if(relay && jobs.size >= 32)throw Error("Worker at capacity");
        if(!relay)validate(m.config);
        const budget = Number(process.env.SHADOW_BUDGET_USD || 10000);
        const allocated = db
          .prepare("SELECT config FROM agents WHERE id LIKE ?")
          .all(m.owner.toLowerCase() + ":%")
          .reduce(
            (total, r) => total + Number(JSON.parse(r.config).allocation),
            0,
          );
        if (
          !Number.isFinite(budget) ||
          allocated + Number(m.config.allocation) > budget
        )
          throw Error("Insufficient unallocated shadow USD");
        const s = relay ? {cash:m.config.allocation,events:0,halt:null} : initial(m.config);
        if (startingProof) s.startingProof = startingProof;
        db.prepare("INSERT INTO agents VALUES(?,?,?)").run(
          id,
          JSON.stringify(m.config),
          JSON.stringify(s),
        );
        try {await start(id,m.config,s);if(m.action==="startModel")jobs.get(id).attach(provider,credential);} catch(e){db.prepare("DELETE FROM agents WHERE id=?").run(id);throw e;}
      } else if (m.action === "pause" && old) {
        old.detach?.();
        old.s.halt ??= "owner pause";
        old.s.pending = null;
        db.prepare("UPDATE agents SET state=? WHERE id=?").run(
          JSON.stringify(old.s),
          id,
        );
      } else if (
        m.action === "start" &&
        old?.s.halt === "owner pause" &&
        !old.s.pos
      ) {
        old.s.halt = null;
        db.prepare("UPDATE agents SET state=? WHERE id=?").run(
          JSON.stringify(old.s),
          id,
        );
      } else if (
        m.action === "start" &&
        old &&
        JSON.stringify(m.config) !==
          db.prepare("SELECT config FROM agents WHERE id=?").get(id).config
      )
        throw Error(
          "Existing agent configuration is immutable; create another slot",
        );
      res.end(JSON.stringify({ state: jobs.get(id)?.s || null }));
    } catch (e) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: e.message }));
    }
  };
const server=process.env.SHADOW_TLS_CERT
  ? https.createServer({cert:readFileSync(process.env.SHADOW_TLS_CERT),key:readFileSync(process.env.SHADOW_TLS_KEY)},serve)
  : http.createServer(serve);
server.listen(
    Number(process.env.PORT || 8788),
    process.env.BIND_HOST || "127.0.0.1",
  );
