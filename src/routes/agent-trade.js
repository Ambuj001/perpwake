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
const DEFAULT_CFG = { running: false, strategy: "carry", size: 1000, maxOpen: 4, minApr: 15, tp: 1.5, sl: 1, maxLoss: 150 };
const YEAR_H = 24 * 365;
const VENUE_NAME = { hl: "Hyperliquid", lt: "Lighter", pc: "Pacifica", vr: "Variational" };
// Two-Sided Funding ("carry"): same size short + long on two exchanges, price moves cancel, the funding gap is the profit.
// One-Sided Funding ("harvest"): one Hyperliquid position on the side that receives funding; carries price risk.
const STRATEGY = (v) => (["carry", "two-sided"].includes(v) ? "carry" : ["harvest", "one-sided"].includes(v) ? "harvest" : DEFAULT_CFG.strategy);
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
// A session runs from "Start agent" to "Stop" for one strategy. It is complete once it is
// stopped and every trade the agent opened in it is closed; then a receipt is recorded on Hedera.
export function fold(entries, owner) {
  const trades = new Map();
  let cfg = { ...DEFAULT_CFG };
  const events = [], sessions = [];
  let cur = null;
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
    if (b.t === "rcpt") {
      const s = sessions.find((x) => x.sid === b.sid);
      if (!s || s.receipt) continue; // first receipt per session wins
      s.receipt = { ...tx, stats: b.st };
      events.push({ ...tx, type: "rcpt", id: "s" + b.sid, src: "system", strategy: s.strategy, pnl: b.st?.pnl, ts: b.ts });
      continue;
    }
    if (b.t === "open") {
      trades.set(b.id, { id: b.id, kind: b.k, coin: b.c, side: b.s, size: b.n, entry: b.p, venues: b.vn, entryApr: b.a, src: b.src, why: b.why, openedAt: b.ts, openTx: tx, status: "open" });
      if (b.src === "agent") { const s = cur || sessions[sessions.length - 1]; if (s) { s.tradeIds.push(b.id); trades.get(b.id).sid = s.sid; } }
    } else if (b.t === "close" && trades.has(b.id)) Object.assign(trades.get(b.id), { status: "closed", exit: b.p, pnl: b.pnl, closedAt: b.ts, closeTx: tx, reason: b.r, closedBy: b.src });
    else if (b.t === "cfg") {
      const next = { ...DEFAULT_CFG, ...b.cfg };
      const end = (why) => Object.assign(cur, { to: b.ts, stopTx: tx, stoppedBy: b.src, stopWhy: why });
      if (next.running && (!cur || cur.strategy !== next.strategy)) {
        if (cur) end("switched");
        cur = { sid: e.sequence, strategy: next.strategy, cfg: next, from: b.ts, startTx: tx, startedBy: b.src, tradeIds: [] };
        sessions.push(cur);
      } else if (next.running) cur.cfg = next;
      else if (cur) { end(b.why || "stopped"); cur = null; }
      cfg = next;
    }
    const tr = trades.get(b.id);
    events.push({ ...tx, type: b.t, id: b.id, src: b.src, coin: b.c || tr?.coin, side: b.s || tr?.side, kind: b.k || tr?.kind, pnl: b.pnl, reason: b.r || b.why, running: b.cfg?.running, strategy: b.cfg?.strategy, ts: b.ts });
  }
  return { trades: [...trades.values()], cfg, events: events.reverse(), sessions };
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
// One side's fee (charged again on close).
const sideFee = (t) => t.kind === "carry" ? t.size * ((FEE[t.venues?.[0] || "hl"] + FEE[t.venues?.[1] || "lt"]) / 100) : t.size * (FEE.hl / 100);
// What closing now would really book, as % of trade size (after the exit fee too).
export const netPct = (t, p) => ((p.total - sideFee(t)) / t.size) * 100;

// ---------- sessions & receipts ----------
export function summarize(s, byId, nowMs = Date.now()) {
  const list = s.tradeIds.map((id) => byId.get(id)).filter(Boolean);
  const closed = list.filter((t) => t.status === "closed"), open = list.filter((t) => t.status === "open");
  let price = 0, funding = 0, fees = 0, realized = 0, unrealized = 0, wins = 0, volume = 0, hold = 0;
  for (const t of closed) {
    const fee = sideFee(t) * 2, pnl = t.pnl ?? 0;
    const pr = t.kind === "carry" ? 0 : ((t.side === "long" ? 1 : -1) * (t.exit - t.entry) / t.entry) * t.size;
    price += pr; fees += fee; funding += pnl - pr + fee; realized += pnl; if (pnl > 0) wins++;
    volume += t.size * 2 * (t.kind === "carry" ? 2 : 1); hold += (t.closedAt || nowMs) - t.openedAt;
  }
  for (const t of open) { unrealized += t.live?.total ?? 0; volume += t.size * (t.kind === "carry" ? 2 : 1); }
  const status = s.to == null ? "running" : open.length ? "closing" : "complete";
  const endAt = status === "complete" ? Math.max(s.to, ...closed.map((t) => t.closedAt || 0)) : null;
  const ranked = [...closed].sort((a, b) => (b.pnl ?? 0) - (a.pnl ?? 0));
  const pick = (t) => t && { coin: t.coin, side: t.side, kind: t.kind, pnl: r2(t.pnl ?? 0) };
  const total = realized + unrealized;
  return { sid: s.sid, strategy: s.strategy, cfg: s.cfg, status, from: s.from, to: s.to ?? null, endAt,
    durationMin: Math.round(((endAt ?? s.to ?? nowMs) - s.from) / 600) / 100, trades: list.length, open: open.length, closed: closed.length,
    wins, losses: closed.length - wins, winRate: closed.length ? Math.round((wins / closed.length) * 1000) / 10 : null,
    realized: r2(realized), unrealized: r2(unrealized), total: r2(total), returnPct: Math.round((total / BUDGET) * 10000) / 100,
    price: r2(price), funding: r2(funding), fees: r2(fees), volume: r2(volume), avgHoldMin: closed.length ? Math.round(hold / closed.length / 600) / 100 : null,
    best: pick(ranked[0]), worst: pick(ranked[ranked.length - 1]), startTx: s.startTx, stopTx: s.stopTx || null, startedBy: s.startedBy, stoppedBy: s.stoppedBy || null, stopWhy: s.stopWhy || null,
    receipt: s.receipt || null,
    tradeList: list.map((t) => ({ id: t.id, coin: t.coin, side: t.side, kind: t.kind, size: t.size, entry: t.entry, exit: t.exit ?? t.mark ?? null, status: t.status,
      pnl: r2(t.status === "closed" ? t.pnl ?? 0 : t.live?.total ?? 0), reason: t.reason || null, openedAt: t.openedAt, closedAt: t.closedAt || null, openTx: t.openTx?.txUrl || null, closeTx: t.closeTx?.txUrl || null })) };
}
const receiptBody = (owner, s) => ({ t: "rcpt", o: owner, sid: s.sid, s: s.strategy, src: "system",
  st: { n: s.trades, w: s.wins, l: s.losses, wr: s.winRate, pnl: s.total, ret: s.returnPct, fu: s.funding, pr: s.price, fe: s.fees, vol: s.volume, a: s.from, z: s.endAt },
  ids: s.tradeList.map((t) => t.id).slice(0, 24) });
const issued = new Set();
// Records a receipt for each finished session that has none yet (once per warm function).
export async function issueReceipts(owner, summaries) {
  if (!signerFromEnv()) return 0;
  let n = 0;
  for (const s of summaries.filter((x) => x.status === "complete" && !x.receipt).slice(0, 2)) {
    const key = owner + ":" + s.sid;
    if (issued.has(key)) continue;
    issued.add(key);
    try { const r = await record(receiptBody(owner, s)); s.receipt = { pending: true, sequence: r.sequence, txUrl: r.hashscanUrl, txId: r.transactionId }; n++; }
    catch { issued.delete(key); }
  }
  return n;
}

// ---------- the user's agent (pure planning) ----------
// Profit grab: once a trade is up GRAB.arm % (after both fees) it is trailed; it is closed if it gives
// back GRAB.giveBack of its best level or drops to GRAB.floor %, so a winner is never let go red.
export const GRAB = { arm: 0.2, giveBack: 0.4, floor: 0.05 };
const peaks = new Map();
export function notePeak(id, pct) {
  if (!Number.isFinite(pct)) return peaks.get(id) ?? null;
  const v = Math.max(peaks.get(id) ?? -Infinity, pct);
  peaks.set(id, v);
  if (peaks.size > 5000) peaks.delete(peaks.keys().next().value);
  return v;
}
// Trade size follows signal strength (0.5×–2× of the setting) and halves while the session is losing.
export function sizeFor(cfg, apr, sessionPnl = 0) {
  let s = cfg.size * Math.min(2, Math.max(0.5, Math.abs(apr) / (2 * cfg.minApr)));
  if (sessionPnl < 0) s *= 0.5;
  return Math.min(5000, Math.max(50, Math.round(s / 50) * 50));
}
export function planTick(cfg, open, f, m, nowMs = Date.now(), { peaks: seen = {}, sessionPnl = 0 } = {}) {
  const actions = [];
  for (const t of open) {
    const mark = Number(m[t.coin]);
    const apr = t.kind === "carry" ? pairApr(f, t.coin, ...(t.venues || [])) : hlApr(f, t.coin);
    const net = netPct(t, pnlOf(t, { mark, apr, nowMs }));
    const peak = Math.max(net, Number(seen[t.id]) || -Infinity, peaks.get(t.id) ?? -Infinity);
    const mine = t.src === "agent";
    let reason = null;
    if (net >= cfg.tp) reason = "take-profit";
    else if (net <= -cfg.sl) reason = "stop-loss";
    else if (mine && peak >= GRAB.arm && net <= Math.max(peak * (1 - GRAB.giveBack), GRAB.floor)) reason = net > 0 ? "grab-profit" : "protect";
    else if (t.kind === "carry" && apr !== null && apr < POLICY.exitApr) reason = "spread-faded";
    else if (t.kind === "perp" && mine && ((t.side === "short" && apr < cfg.minApr / 3) || (t.side === "long" && apr > -cfg.minApr / 3))) reason = "funding-faded";
    if (reason) actions.push({ type: "close", id: t.id, reason });
  }
  if (!cfg.running) return [];
  const remaining = open.filter((t) => !actions.some((a) => a.id === t.id));
  const held = new Set(remaining.map((t) => t.coin));
  let free = BUDGET - remaining.reduce((s, t) => s + t.size, 0);
  let room = Math.min(Math.max(0, cfg.maxOpen - remaining.length), 3);
  const add = (a) => { if (room <= 0) return; const size = Math.min(sizeFor(cfg, a.apr, sessionPnl), Math.floor(free / 50) * 50); if (size < 50) return; free -= size; room--; actions.push({ ...a, size }); };
  if (cfg.strategy === "carry") {
    for (const c of candidates(f, { ...POLICY, minEntryApr: cfg.minApr }).filter((c) => !c.reasons.length && !held.has(c.coin)))
      add({ type: "open", kind: "carry", coin: c.coin, venues: [c.short, c.long], apr: c.spread, why: `short ${VENUE_NAME[c.short]} ${c.shortApr}% · long ${VENUE_NAME[c.long]} ${c.longApr}% · gap ${c.spread}%/yr` });
  } else {
    const rows = f.rows.filter((r) => r.venue === "hl" && r.oiUsd >= POLICY.minOiUsd && Math.abs(r.apr) >= cfg.minApr && Math.abs(r.apr) <= POLICY.maxAbsApr && Number(m[r.coin]) > 0 && !held.has(r.coin))
      .sort((a, b) => Math.abs(b.apr) - Math.abs(a.apr));
    for (const r of rows) add({ type: "open", kind: "perp", coin: r.coin, side: r.apr > 0 ? "short" : "long", apr: r.apr, why: `funding ${r2(r.apr)}%/yr pays ${r.apr > 0 ? "shorts" : "longs"}` });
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
    if (t.status === "closed") realized += t.pnl ?? t.live.total;
    else { unrealized += t.live.total; t.net = r2(netPct(t, t.live)); t.peak = r2(notePeak(t.id, t.net)); }
  }
  const byId = new Map(book.trades.map((t) => [t.id, t]));
  const sessions = book.sessions.map((s) => summarize(s, byId)).reverse();
  const live = sessions.find((s) => s.status === "running");
  const open = book.trades.filter((t) => t.status === "open");
  // Ideas ignore free slots (so a full book still shows what is next); held coins stay excluded.
  const previewFor = (strategy) => planTick({ ...book.cfg, strategy, running: true, maxOpen: open.length + 3 }, open, f, m, Date.now(), { sessionPnl: live?.total || 0 }).filter((a) => a.type === "open").slice(0, 3);
  const ideasBy = { carry: previewFor("carry"), harvest: previewFor("harvest") };
  const preview = ideasBy[book.cfg.strategy] || [];
  return { owner, network: "hedera-testnet", topic, topicUrl: topic ? "https://hashscan.io/testnet/topic/" + topic : null,
    budget: BUDGET, equity: r2(BUDGET + realized + unrealized), realized: r2(realized), unrealized: r2(unrealized),
    exposure: r2(open.reduce((s, t) => s + t.size, 0)), cfg: book.cfg, trades: book.trades.reverse(), events: book.events.slice(0, 60), sessions, grab: GRAB,
    ideas: preview, ideasBy, slotsFull: open.length >= book.cfg.maxOpen, coins: COINS.filter((c) => Number(m[c]) > 0), fees: FEE, journaling: Boolean(signerFromEnv()) };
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

// Stops the agent and closes the trades it opened; the session then gets its receipt.
async function stopAgent(owner, state, src, why, cfg = state.cfg) {
  cfg = { ...cfg, running: false };
  const receipt = await record({ t: "cfg", o: owner, cfg, src, why });
  const closed = [];
  for (const t of state.trades.filter((x) => x.status === "open" && x.src === "agent").slice(0, 8))
    closed.push(await closeTrade(owner, { id: t.id, reason: why }, src, state).catch((e) => ({ id: t.id, coin: t.coin, error: e.message })));
  return { cfg, receipt, closed };
}

export async function tick(owner, src = "agent", state, seen = {}) {
  state ||= await account(owner);
  const live = state.sessions?.find((s) => s.status === "running");
  // Capital protection: a session that loses more than the limit stops itself.
  if (state.cfg.running && live && live.total <= -state.cfg.maxLoss) {
    const r = await stopAgent(owner, state, "agent", "loss-limit");
    return { ran: 1 + r.closed.length, stopped: "loss-limit", actions: r.closed.map((c) => ({ type: "close", ...c, receipt: undefined })) };
  }
  const [m, f] = await Promise.all([mids(), feed()]);
  const open = state.trades.filter((t) => t.status === "open");
  const plan = planTick(state.cfg, open, f, m, Date.now(), { peaks: seen, sessionPnl: live?.total || 0 });
  const done = [];
  for (const a of plan.slice(0, 6)) {
    try {
      done.push(a.type === "close" ? { type: "close", ...(await closeTrade(owner, a, "agent", state)) }
        : { type: "open", ...(await openTrade(owner, { ...a, size: a.size || state.cfg.size }, "agent")) });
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
    const cfg = { running: Boolean(args.running), strategy: STRATEGY(args.strategy),
      size: Math.min(5000, Math.max(50, Number(args.size) || DEFAULT_CFG.size)), maxOpen: Math.min(8, Math.max(1, Number(args.maxOpen) || 3)),
      minApr: Math.min(200, Math.max(1, Number(args.minApr) || 15)), tp: Math.min(50, Math.max(0.2, Number(args.tp) || DEFAULT_CFG.tp)), sl: Math.min(50, Math.max(0.2, Number(args.sl) || DEFAULT_CFG.sl)),
      maxLoss: Math.min(5000, Math.max(10, Number(args.maxLoss) || DEFAULT_CFG.maxLoss)) };
    if (!cfg.running && args.closeTrades) return { ...(await stopAgent(owner, await account(owner), src, "stopped", cfg)), firstTick: null };
    const receipt = await record({ t: "cfg", o: owner, cfg, src });
    const first = cfg.running ? await tick(owner, "agent", { ...(await account(owner)), cfg }).catch((e) => ({ error: e.message })) : null;
    return { cfg, receipt, firstTick: first };
  }
  if (action === "tick") {
    const seen = {};
    for (const [id, v] of Object.entries(args.peaks || {}).slice(0, 20)) if (/^[0-9a-f]{8}$/.test(id) && Number.isFinite(Number(v))) seen[id] = Math.max(-100, Math.min(100, Number(v)));
    return tick(owner, src, undefined, seen);
  }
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
    const byId = new Map(book.trades.map((t) => [t.id, t]));
    const receipts = await issueReceipts(owner, book.sessions.map((s) => summarize(s, byId))).catch(() => 0);
    if (receipts) out.push({ owner, receipts });
    if (!book.cfg.running || out.length >= limit) continue;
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
      await issueReceipts(owner, state.sessions).catch(() => 0);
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
