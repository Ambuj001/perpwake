// PerpWake Terminal: testnet trading book recorded on Hedera Consensus Service.
// Fills are simulated at live Hyperliquid prices (paper money); every order,
// close and agent setting is a real Hedera testnet transaction on one topic.
// Callers: the web Terminal (signed-in session) and users' own AI agents via
// the MCP server (personal key). The agent can also run from the cron.
import { createHmac, randomBytes } from "node:crypto";
import { verifyMessage } from "viem";
import { fetchFunding } from "../carry/feeds.js";
import { candidates, POLICY } from "../carry/engine.js";
import { MIRROR, createTopic, decode, findTopic, publish, signerFromEnv } from "../carry/journal.js";

export const TRADE_MEMO = "perpwake-trades/v1";
export const BUDGET = 10000;
export const FEE = { hl: 0.045, lt: 0, pc: 0.04, vr: 0 };
export const COINS = ["BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "SUI", "AVAX", "LINK", "BNB", "HBAR", "ENA"];
const DEFAULT_CFG = { running: false, strategy: "harvest", size: 1000, maxOpen: 3, minApr: 15, tp: 3, sl: 2 };
const YEAR_H = 24 * 365;
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- identity ----------
const secret = () => process.env.PERPWAKE_MCP_SECRET || process.env.CRON_SECRET || process.env.HEDERA_AGENT_KEY || "";
export function mcpKeyFor(owner) {
  return owner.toLowerCase().slice(2) + "." + createHmac("sha256", secret()).update("mcp:" + owner.toLowerCase()).digest("base64url").slice(0, 24);
}
export function ownerFromKey(key) {
  const [hex, sig] = String(key || "").split(".");
  if (!secret() || !/^[0-9a-f]{40}$/.test(hex || "") || !sig) return null;
  const owner = "0x" + hex;
  return mcpKeyFor(owner) === key ? owner : null;
}
// Reads the wallet-signed session cookie set at sign-in (valid 8 h).
export async function sessionOwner(req) {
  const cookies = Object.fromEntries((req.headers.cookie || "").split(/; */).filter(Boolean).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]));
  if (!cookies["__Host-pw-session"]) return null;
  const p = JSON.parse(Buffer.from(cookies["__Host-pw-session"], "base64url").toString());
  const age = Date.now() - p.issued;
  if (!(age >= 0 && age < 8 * 3600 * 1000)) return null;
  const origin = "https://" + req.headers.host;
  const message = ["Sign in to PerpWake", origin, "Privy user: " + p.subject, "Account: " + p.address, "Nonce: " + p.nonce, "Issued: " + p.issued, "This signs you in for eight hours. No trading permission is granted."].join("\n");
  return (await verifyMessage({ address: p.address, message, signature: p.signature })) ? p.address.toLowerCase() : null;
}

// ---------- market data (cached briefly per warm function) ----------
let midsCache = { at: 0, value: null }, feedCache = { at: 0, value: null };
export async function mids() {
  if (Date.now() - midsCache.at < 3000) return midsCache.value;
  const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "allMids" }), signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error("Hyperliquid prices unavailable");
  midsCache = { at: Date.now(), value: await r.json() };
  return midsCache.value;
}
export async function feed() {
  if (Date.now() - feedCache.at < 20000 && feedCache.value) return feedCache.value;
  feedCache = { at: Date.now(), value: await fetchFunding() };
  return feedCache.value;
}
const hlApr = (f, coin) => f.rows.find((r) => r.venue === "hl" && r.coin === coin)?.apr ?? 0;
function pairApr(f, coin, s, l) {
  const pick = (v) => f.rows.find((r) => r.venue === v && r.coin === coin)?.apr;
  const a = pick(s), b = pick(l);
  return Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
}

// ---------- book ----------
export function fold(entries, owner) {
  const trades = new Map();
  let cfg = { ...DEFAULT_CFG };
  const events = [];
  for (const e of [...entries].sort((a, b) => a.sequence - b.sequence)) {
    const b = e.body;
    if (!b || b.v !== 1 || b.o !== owner) continue;
    const tx = { sequence: e.sequence, time: e.time, txId: e.txId, txUrl: e.txUrl };
    // Two agent runs can fire at once (open tab, cron, MCP) before either record reaches the mirror.
    // Apply the rules in Hedera order, so a duplicate or over-limit open is shown as skipped, not traded.
    if (b.t === "open") {
      const open = [...trades.values()].filter((t) => t.status === "open");
      const dup = b.src === "agent" && open.some((t) => t.src === "agent" && t.coin === b.c && t.kind === b.k);
      const full = (b.src === "agent" && open.length >= cfg.maxOpen) || open.length >= 10 || open.reduce((s, t) => s + t.size, 0) + b.n > BUDGET;
      if (dup || full) { events.push({ ...tx, type: "skip", id: b.id, src: b.src, coin: b.c, side: b.s, kind: b.k, reason: dup ? "duplicate" : "limit", ts: b.ts }); continue; }
    }
    if (b.t === "close" && trades.get(b.id)?.status !== "open") continue; // second close of the same trade
    if (b.t === "open") trades.set(b.id, { id: b.id, kind: b.k, coin: b.c, side: b.s, size: b.n, entry: b.p, venues: b.vn, entryApr: b.a, src: b.src, openedAt: b.ts, openTx: tx, status: "open" });
    else if (b.t === "close" && trades.has(b.id)) Object.assign(trades.get(b.id), { status: "closed", exit: b.p, pnl: b.pnl, closedAt: b.ts, closeTx: tx, reason: b.r, closedBy: b.src });
    else if (b.t === "cfg") cfg = { ...DEFAULT_CFG, ...b.cfg };
    const tr = trades.get(b.id);
    events.push({ ...tx, type: b.t, id: b.id, src: b.src, coin: b.c || tr?.coin, side: b.s || tr?.side, kind: b.k || tr?.kind, pnl: b.pnl, reason: b.r, running: b.cfg?.running, strategy: b.cfg?.strategy, ts: b.ts });
  }
  return { trades: [...trades.values()], cfg, events: events.reverse() };
}

// Live PnL for one trade. Perps: price move + funding − fees. Carry pairs are hedged:
// funding spread − fees on both legs.
export function pnlOf(t, { mark, apr, nowMs = Date.now() }) {
  const end = t.status === "closed" ? t.closedAt : nowMs;
  const hours = Math.max(0, (end - t.openedAt) / 3600000);
  if (t.kind === "carry") {
    const [s, l] = t.venues || ["hl", "lt"];
    const spread = Number.isFinite(apr) ? (t.entryApr + apr) / 2 : t.entryApr;
    const funding = t.size * (spread / 100) * (hours / YEAR_H);
    const fees = t.size * ((FEE[s] + FEE[l]) / 100) * (t.status === "closed" ? 2 : 1);
    return { price: 0, funding: r2(funding), fees: r2(fees), total: r2(funding - fees), hours };
  }
  const dir = t.side === "long" ? 1 : -1;
  const px = t.status === "closed" ? t.exit : mark;
  const price = Number.isFinite(px) && t.entry ? (dir * (px - t.entry) / t.entry) * t.size : 0;
  const funding = -dir * t.size * ((apr || 0) / 100) * (hours / YEAR_H);
  const fees = t.size * (FEE.hl / 100) * (t.status === "closed" ? 2 : 1);
  return { price: r2(price), funding: r2(funding), fees: r2(fees), total: r2(price + funding - fees), hours };
}

// ---------- the user's agent (pure planning) ----------
export function planTick(cfg, open, f, m, nowMs = Date.now()) {
  const actions = [];
  for (const t of open) {
    const mark = Number(m[t.coin]);
    const apr = t.kind === "carry" ? pairApr(f, t.coin, ...(t.venues || [])) : hlApr(f, t.coin);
    const p = pnlOf(t, { mark, apr, nowMs });
    const pct = (p.total / t.size) * 100;
    let reason = null;
    if (pct >= cfg.tp) reason = "take-profit";
    else if (pct <= -cfg.sl) reason = "stop-loss";
    else if (t.kind === "carry" && apr !== null && apr < POLICY.exitApr) reason = "spread-faded";
    else if (t.kind === "perp" && t.src === "agent" && ((t.side === "short" && apr < cfg.minApr / 3) || (t.side === "long" && apr > -cfg.minApr / 3))) reason = "funding-faded";
    if (reason) actions.push({ type: "close", id: t.id, reason });
  }
  if (!cfg.running) return [];
  const remaining = open.filter((t) => !actions.some((a) => a.id === t.id));
  const held = new Set(remaining.map((t) => t.coin));
  const slots = Math.max(0, cfg.maxOpen - remaining.length);
  const exposure = remaining.reduce((s, t) => s + t.size, 0);
  const affordable = Math.max(0, Math.floor((BUDGET - exposure) / cfg.size));
  let room = Math.min(slots, affordable, 2);
  if (cfg.strategy === "carry") {
    for (const c of candidates(f, { ...POLICY, minEntryApr: cfg.minApr }).filter((c) => !c.reasons.length && !held.has(c.coin))) {
      if (room-- <= 0) break;
      actions.push({ type: "open", kind: "carry", coin: c.coin, venues: [c.short, c.long], apr: c.spread, why: `funding spread ${c.spread}%/yr` });
    }
  } else {
    const rows = f.rows.filter((r) => r.venue === "hl" && r.oiUsd >= POLICY.minOiUsd && Math.abs(r.apr) >= cfg.minApr && Math.abs(r.apr) <= POLICY.maxAbsApr && Number(m[r.coin]) > 0 && !held.has(r.coin))
      .sort((a, b) => Math.abs(b.apr) - Math.abs(a.apr));
    for (const r of rows) {
      if (room-- <= 0) break;
      actions.push({ type: "open", kind: "perp", coin: r.coin, side: r.apr > 0 ? "short" : "long", apr: r.apr, why: `funding ${r2(r.apr)}%/yr pays ${r.apr > 0 ? "shorts" : "longs"}` });
    }
  }
  return actions;
}

// ---------- Hedera journal ----------
let topicPromise = null;
async function tradeTopic(create = false) {
  const signer = signerFromEnv();
  const payer = signer?.account || process.env.HEDERA_AGENT_ACCOUNT_ID || "0.0.11717182";
  const found = await findTopic(payer, { memo: TRADE_MEMO }).catch(() => null);
  if (found || !create) return found;
  if (!signer) throw new Error("Hedera signer not configured");
  topicPromise ||= createTopic(signer, TRADE_MEMO);
  return topicPromise;
}
async function readAll(topic) {
  if (!topic) return [];
  const out = [];
  let url = MIRROR + "/topics/" + topic + "/messages?limit=100&order=asc";
  for (let i = 0; i < 20 && url; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) break;
    const j = await r.json();
    out.push(...(j.messages || []).map(decode).filter(Boolean));
    url = j.links?.next ? "https://testnet.mirrornode.hedera.com" + j.links.next : null;
  }
  return out;
}
async function record(body) {
  const signer = signerFromEnv();
  if (!signer) throw new Error("Hedera signer not configured");
  const topic = await tradeTopic(true);
  return { topic, ...(await publish(signer, topic, { v: 1, ts: Date.now(), ...body })) };
}

// ---------- operations ----------
export async function account(owner) {
  const topic = await tradeTopic();
  const [entries, m, f] = await Promise.all([readAll(topic), mids(), feed()]);
  const book = fold(entries, owner);
  let realized = 0, unrealized = 0;
  for (const t of book.trades) {
    t.mark = Number(m[t.coin]) || null;
    t.apr = t.kind === "carry" ? pairApr(f, t.coin, ...(t.venues || [])) : hlApr(f, t.coin);
    t.live = pnlOf(t, { mark: t.mark, apr: t.apr });
    if (t.status === "closed") realized += t.pnl ?? t.live.total; else unrealized += t.live.total;
  }
  const open = book.trades.filter((t) => t.status === "open");
  const preview = planTick({ ...book.cfg, running: true }, open, f, m).filter((a) => a.type === "open").slice(0, 3);
  return { owner, network: "hedera-testnet", topic, topicUrl: topic ? "https://hashscan.io/testnet/topic/" + topic : null,
    budget: BUDGET, equity: r2(BUDGET + realized + unrealized), realized: r2(realized), unrealized: r2(unrealized),
    exposure: r2(open.reduce((s, t) => s + t.size, 0)), cfg: book.cfg, trades: book.trades.reverse(), events: book.events.slice(0, 60),
    ideas: preview, coins: COINS.filter((c) => Number(m[c]) > 0), fees: FEE, journaling: Boolean(signerFromEnv()) };
}

async function openTrade(owner, { coin, side, size, kind = "perp", venues, apr, why }, src) {
  coin = String(coin || "").toUpperCase();
  size = Number(size);
  if (!(size >= 10 && size <= 5000)) throw new Error("Size must be between $10 and $5,000.");
  const [m, f, state] = await Promise.all([mids(), feed(), account(owner)]);
  coin = Object.keys(m).find((k) => k.toUpperCase() === coin) || coin; // keep Hyperliquid's casing, e.g. kPEPE
  if (state.trades.filter((t) => t.status === "open").length >= 10) throw new Error("Close a trade first: 10 open trades is the limit.");
  if (state.exposure + size > BUDGET) throw new Error(`Not enough virtual balance: $${r2(BUDGET - state.exposure)} free.`);
  const price = Number(m[coin]);
  if (!(price > 0)) throw new Error(coin + " has no live Hyperliquid price.");
  let body;
  if (kind === "carry") {
    if (!venues) { const c = candidates(f).find((x) => x.coin === coin); if (!c) throw new Error(coin + " is not listed on two venues."); venues = [c.short, c.long]; apr = c.spread; }
    body = { t: "open", o: owner, id: randomBytes(4).toString("hex"), k: "carry", c: coin, n: size, p: price, vn: venues, a: r2(apr ?? pairApr(f, coin, ...venues) ?? 0), src, why };
  } else {
    if (!["long", "short"].includes(side)) throw new Error("Side must be long or short.");
    body = { t: "open", o: owner, id: randomBytes(4).toString("hex"), k: "perp", c: coin, s: side, n: size, p: price, a: r2(hlApr(f, coin)), src, why };
  }
  const receipt = await record(body);
  return { trade: { id: body.id, kind: body.k, coin, side: body.s, size, entry: price, venues: body.vn, entryApr: body.a, src, openedAt: Date.now(), status: "open" }, receipt };
}

async function closeTrade(owner, { id, reason = "manual" }, src, state) {
  state ||= await account(owner);
  const t = state.trades.find((x) => x.id === id && x.status === "open");
  if (!t) throw new Error("Trade not found or already closed (new trades take ~5 s to appear on Hedera).");
  const exitPrice = t.mark || t.entry;
  const p = pnlOf({ ...t, status: "closed", exit: exitPrice, closedAt: Date.now() }, { mark: exitPrice, apr: t.apr });
  const receipt = await record({ t: "close", o: owner, id, p: exitPrice, pnl: p.total, r: reason, src });
  return { id, coin: t.coin, pnl: p.total, exit: exitPrice, reason, receipt };
}

export async function tick(owner, src = "agent", state) {
  state ||= await account(owner);
  const [m, f] = await Promise.all([mids(), feed()]);
  const open = state.trades.filter((t) => t.status === "open");
  const plan = planTick(state.cfg, open, f, m);
  const done = [];
  for (const a of plan.slice(0, 3)) {
    try {
      done.push(a.type === "close" ? { type: "close", ...(await closeTrade(owner, a, "agent", state)) }
        : { type: "open", ...(await openTrade(owner, { ...a, size: state.cfg.size }, "agent")) });
    } catch (e) { done.push({ type: a.type, coin: a.coin, error: e.message }); }
  }
  return { ran: done.length, actions: done };
}

export async function perform(owner, action, args = {}, src = "web") {
  if (action === "state") return account(owner);
  if (action === "open") return openTrade(owner, { coin: args.coin, side: args.side, size: args.size, kind: args.kind }, src);
  if (action === "close") return closeTrade(owner, { id: args.id, reason: src === "mcp" ? "ai-agent" : "manual" }, src);
  if (action === "close-all") {
    const state = await account(owner);
    const out = [];
    for (const t of state.trades.filter((x) => x.status === "open").slice(0, 5)) out.push(await closeTrade(owner, { id: t.id, reason: "close-all" }, src, state).catch((e) => ({ id: t.id, error: e.message })));
    return { closed: out };
  }
  if (action === "config") {
    const cfg = { running: Boolean(args.running), strategy: args.strategy === "carry" ? "carry" : "harvest",
      size: Math.min(5000, Math.max(50, Number(args.size) || DEFAULT_CFG.size)), maxOpen: Math.min(8, Math.max(1, Number(args.maxOpen) || 3)),
      minApr: Math.min(200, Math.max(1, Number(args.minApr) || 15)), tp: Math.min(50, Math.max(0.2, Number(args.tp) || 3)), sl: Math.min(50, Math.max(0.2, Number(args.sl) || 2)) };
    const receipt = await record({ t: "cfg", o: owner, cfg, src });
    const first = cfg.running ? await tick(owner, "agent", { ...(await account(owner)), cfg }).catch((e) => ({ error: e.message })) : null;
    return { cfg, receipt, firstTick: first };
  }
  if (action === "tick") return tick(owner, src);
  throw new Error("Unknown action.");
}

// Cron: let every running agent act even when nobody has the page open.
export async function tickRunning(limit = 4) {
  const topic = await tradeTopic();
  const entries = await readAll(topic);
  const owners = [...new Set(entries.map((e) => e.body?.o).filter(Boolean))];
  const out = [];
  for (const owner of owners) {
    const book = fold(entries, owner);
    if (!book.cfg.running) continue;
    if (out.length >= limit) break;
    out.push({ owner, ...(await tick(owner, "agent").catch((e) => ({ error: e.message }))) });
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const bearer = (req.headers.authorization || "").replace(/^Bearer /, "");
    const keyOwner = ownerFromKey(req.query?.key || bearer);
    const owner = keyOwner || (await sessionOwner(req).catch(() => null));
    if (!owner) return res.status(401).json({ error: "Sign in to open your Terminal." });
    if (req.method === "GET") {
      const state = await account(owner);
      return res.json({ ...state, mcpUrl: keyOwner ? null : "https://" + req.headers.host + "/api/mcp?key=" + mcpKeyFor(owner) });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Use GET or POST." });
    if (!keyOwner && req.headers.origin !== "https://" + req.headers.host) return res.status(403).json({ error: "Cross-site request refused." });
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    return res.json(await perform(owner, body.action, body, keyOwner ? "mcp" : "web"));
  } catch (error) {
    return res.status(400).json({ error: String(error.message || error).slice(0, 200) });
  }
}
