import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { verifyMessage } from "viem";
import { openMarket } from "../src/terminal-feed.js";
import { step, initial, validate } from "./engine.js";
const db = new DatabaseSync(process.env.SHADOW_DB || "shadow.sqlite");
db.exec(
  "PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, config TEXT,state TEXT);CREATE TABLE IF NOT EXISTS journal(id TEXT,time INTEGER,event TEXT,state TEXT);CREATE TABLE IF NOT EXISTS commands(nonce TEXT PRIMARY KEY)",
);
const allow = (process.env.SHADOW_OWNERS || "").toLowerCase().split(","),
  jobs = new Map();
const schedules = await fetch(
  "https://api.arcus.xyz/v1/markets/feeSchedules",
).then((r) => r.json());
function start(id, c, s) {
  const fee = schedules.feeSchedules.find(
    (x) => x.marketDisplayName === c.market,
  )?.tiers[0];
  if (!fee) throw Error("Fee schedule unavailable");
  const books = {},
    prev = {},
    maker = fee.makerFeePpm / 100,
    taker = fee.takerFeePpm / 100;
  let copySince = Date.now() * 1000,
    active = true;
  function update(side, trade) {
    if (!active) return;
    const now = Date.now(),
      day = s.day,
      peak = s.peak;
    const event = step(c, s, {
      now,
      b: books.Arcus,
      side,
      trade,
      maker,
      taker,
    });
    if (event || day !== s.day || peak !== s.peak) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (event) {
          s.events++;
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
    }
  }
  const close = openMarket(
    c.market,
    (q) => {
      books[q.venue] = q;
    },
    (v) => {
      delete books[v];
    },
  );
  const tick = setInterval(() => {
    const now = Date.now(),
      qs = ["Arcus", "Binance", "Bybit"].map((v) => books[v]);
    let side;
    if (
      qs.every(
        (q) =>
          q?.valid &&
          now - q.receivedAtMs <= c.fresh &&
          now >= q.eventUs / 1000 &&
          now - q.eventUs / 1000 <= c.fresh,
      )
    ) {
      const mids = qs.map((q) => (q.bid + q.ask) / 2),
        changes = mids
          .slice(1)
          .map(
            (p, i) =>
              10000 *
              (p /
                (c.strategy === "Cross-venue lead" ? mids[0] : prev[i] || p) -
                1),
          );
      [prev[0], prev[1]] = mids.slice(1);
      if (c.strategy !== "Copy public fills") {
        const threshold =
          +c.edge +
          Number(c.slip) +
          Math.max(+c.fee, (c.order === "Post only" ? maker : taker) + taker);
        for (const sign of [1, -1])
          if (
            changes[c.condition === "Both reference venues" ? "every" : "some"](
              (x) => sign * x > threshold,
            )
          )
            side = sign === 1 ? "BUY" : "SELL";
      }
    } else {
      delete prev[0];
      delete prev[1];
    }
    update(side);
  }, 50);
  let busy = false;
  const poll = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (s.pending?.posted) {
        const o = s.pending;
        const u = new URL("https://api.arcus.xyz/v1/trades");
        u.search = new URLSearchParams({
          market: c.market,
          from: o.posted * 1000,
          to: Math.min(Date.now(), o.until) * 1000,
          limit: 500,
        });
        const { trades } = await fetch(u, {
          signal: AbortSignal.timeout(2000),
        }).then((r) => r.json());
        if (s.pending === o)
          for (const t of trades.sort((a, b) => a.timestamp - b.timestamp)) {
            if (s.pending !== o) break;
            update(null, t);
          }
      }
      if (c.strategy === "Copy public fills") {
        const { fills } = await fetch(
          "https://api.arcus.xyz/v1/fills?address=" + c.source + "&limit=100",
          { signal: AbortSignal.timeout(2000) },
        ).then((r) => r.json());
        for (const f of fills.sort((a, b) => a.createdAt - b.createdAt)) {
          if (f.createdAt <= copySince) continue;
          copySince = f.createdAt;
          if (
            f.marketDisplayName === c.market &&
            Date.now() - f.createdAt / 1000 < c.fresh
          )
            update(f.side);
        }
      }
    } catch {
    } finally {
      busy = false;
    }
  }, 500);
  jobs.set(id, {
    s,
    stop() {
      active = false;
      clearInterval(tick);
      clearInterval(poll);
      close();
    },
  });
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
  start(r.id, JSON.parse(r.config), s);
}
http
  .createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    try {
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
      if (
        m.domain !== "perpwake.vercel.app/shadow" ||
        !allow.includes(m.owner.toLowerCase()) ||
        !Number.isSafeInteger(m.time) ||
        Math.abs(Date.now() - m.time) > 60000 ||
        !/^\d{1,40}$/.test(m.slot) ||
        !(await verifyMessage({ address: m.owner, message, signature }))
      )
        throw Error("Invalid owner command");
      db.prepare("INSERT INTO commands VALUES(?)").run(m.nonce);
      const id = m.owner.toLowerCase() + ":" + m.slot,
        old = jobs.get(id);
      if (
        m.action === "start" &&
        old &&
        JSON.stringify(m.config) !==
          db.prepare("SELECT config FROM agents WHERE id=?").get(id).config
      )
        throw Error("Create a new slot for changed settings");
      if (m.action === "start" && !old) {
        validate(m.config);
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
        const s = initial(m.config);
        db.prepare("INSERT INTO agents VALUES(?,?,?)").run(
          id,
          JSON.stringify(m.config),
          JSON.stringify(s),
        );
        start(id, m.config, s);
      } else if (m.action === "pause" && old) {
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
  })
  .listen(
    Number(process.env.PORT || 8788),
    process.env.BIND_HOST || "127.0.0.1",
  );
