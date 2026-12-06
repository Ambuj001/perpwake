import test from "node:test";
import assert from "node:assert/strict";
import { fold, pnlOf, planTick, mcpKeyFor, ownerFromKey, summarize, sizeFor, GRAB } from "../src/routes/agent-trade.js";

const owner = "0x" + "ab".repeat(20);
const msg = (sequence, body) => ({ sequence, time: sequence + ".1", txId: "0.0.1-" + sequence, txUrl: "u" + sequence, body: { v: 1, o: owner, ts: sequence * 1000, ...body } });

test("folds Hedera messages into one user's book", () => {
  const entries = [msg(1, { t: "open", id: "a", k: "perp", c: "ETH", s: "long", n: 1000, p: 3000, a: 10, src: "web" }),
    msg(2, { t: "open", id: "b", k: "perp", c: "BTC", s: "short", n: 500, p: 50000, a: 12, src: "mcp" }),
    msg(3, { t: "close", id: "a", p: 3030, pnl: 9.1, r: "manual", src: "web" }),
    msg(4, { t: "cfg", cfg: { running: true, strategy: "carry", size: 800 }, src: "web" }),
    { ...msg(5, { t: "open", id: "x", k: "perp", c: "SOL", s: "long", n: 1, p: 1 }), body: { v: 1, o: "0xother", t: "open", id: "x" } }];
  const book = fold(entries, owner);
  assert.deepEqual(book.trades.map((t) => [t.id, t.status]), [["a", "closed"], ["b", "open"]]);
  assert.equal(book.trades[0].closeTx.txUrl, "u3");
  assert.equal(book.cfg.running, true);
  assert.equal(book.cfg.size, 800);
  assert.equal(book.events[0].type, "cfg");
});

test("live PnL: price move, funding and fees for perps; funding spread for hedged pairs", () => {
  const now = 3600_000;
  const long = pnlOf({ kind: "perp", side: "long", size: 1000, entry: 100, openedAt: 0, status: "open" }, { mark: 101, apr: 0, nowMs: now });
  assert.equal(long.price, 10);
  assert.equal(long.fees, 0.45);
  const short = pnlOf({ kind: "perp", side: "short", size: 1000, entry: 100, openedAt: 0, status: "open" }, { mark: 100, apr: 87.6, nowMs: now });
  assert.equal(short.funding, 0.1, "one hour of 87.6%/yr paid to shorts");
  const pair = pnlOf({ kind: "carry", venues: ["hl", "lt"], size: 2000, entryApr: 43.8, openedAt: 0, status: "open" }, { apr: 43.8, nowMs: now });
  assert.equal(pair.funding, 0.1);
  assert.equal(pair.price, 0);
});

test("agent plan: opens the best funding trade, respects slots and closes on stop-loss", () => {
  const f = { rows: [{ venue: "hl", coin: "ETH", apr: 40, oiUsd: 5e8 }, { venue: "hl", coin: "SOL", apr: -30, oiUsd: 5e8 }, { venue: "hl", coin: "BTC", apr: 5, oiUsd: 5e9 }], reference: {} };
  const m = { ETH: "3000", SOL: "150", BTC: "50000" };
  const cfg = { running: true, strategy: "harvest", size: 1000, maxOpen: 3, minApr: 15, tp: 3, sl: 2 };
  const plan = planTick(cfg, [], f, m);
  assert.deepEqual(plan.map((a) => [a.coin, a.side]), [["ETH", "short"], ["SOL", "long"]]);
  const losing = [{ id: "z", kind: "perp", coin: "ETH", side: "long", size: 1000, entry: 3100, openedAt: Date.now(), status: "open", src: "web" }];
  assert.deepEqual(planTick(cfg, losing, f, m).find((a) => a.type === "close"), { type: "close", id: "z", reason: "stop-loss" });
  assert.deepEqual(planTick({ ...cfg, running: false }, losing, f, m), []);
});

test("personal MCP keys are bound to one wallet", () => {
  process.env.PERPWAKE_MCP_SECRET = "test-secret";
  const key = mcpKeyFor(owner);
  assert.equal(ownerFromKey(key), owner);
  assert.equal(ownerFromKey(key.slice(0, -1) + (key.at(-1) === "a" ? "b" : "a")), null);
  assert.equal(ownerFromKey("nope"), null);
});

test("skips a duplicate or over-limit agent open from two runs at once", () => {
  const entries = [msg(1, { t: "cfg", cfg: { running: true, maxOpen: 2, size: 1000 }, src: "web" }),
    msg(2, { t: "open", id: "p1", k: "perp", c: "kPEPE", s: "long", n: 1000, p: 0.0035, a: -100, src: "agent" }),
    msg(3, { t: "open", id: "p2", k: "perp", c: "kPEPE", s: "long", n: 1000, p: 0.0035, a: -100, src: "agent" }),
    msg(4, { t: "open", id: "x1", k: "perp", c: "XMR", s: "short", n: 1000, p: 295, a: 50, src: "agent" }),
    msg(5, { t: "open", id: "e1", k: "perp", c: "ENA", s: "short", n: 1000, p: 1, a: 40, src: "agent" }),
    msg(6, { t: "open", id: "m1", k: "perp", c: "ETH", s: "short", n: 300, p: 1400, a: 2, src: "mcp" })];
  const book = fold(entries, owner);
  assert.deepEqual(book.trades.map((t) => t.id), ["p1", "x1", "m1"]);
  const skips = book.events.filter((e) => e.type === "skip").map((e) => [e.id, e.reason]);
  assert.deepEqual(skips.reverse(), [["p2", "duplicate"], ["e1", "limit"]]);
});

test("keeps the first close when a trade is closed twice", () => {
  const book = fold([msg(1, { t: "open", id: "a", k: "perp", c: "ETH", s: "long", n: 1000, p: 3000, a: 10, src: "web" }),
    msg(2, { t: "close", id: "a", p: 3030, pnl: 9.1, r: "take-profit", src: "agent" }),
    msg(3, { t: "close", id: "a", p: 3010, pnl: 2.5, r: "manual", src: "web" })], owner);
  assert.equal(book.trades[0].pnl, 9.1);
  assert.equal(book.events.filter((e) => e.type === "close").length, 1);
});

test("sessions run Start→Stop, finish when their trades close, and take the first receipt", () => {
  const entries = [msg(1, { t: "open", id: "m1", k: "perp", c: "ETH", s: "short", n: 300, p: 1400, a: 2, src: "mcp" }),
    msg(2, { t: "cfg", cfg: { running: true, strategy: "harvest", size: 1000 }, src: "web" }),
    msg(3, { t: "open", id: "a1", k: "perp", c: "XMR", s: "short", n: 1000, p: 300, a: 50, src: "agent" }),
    msg(4, { t: "open", id: "a2", k: "perp", c: "kPEPE", s: "long", n: 1000, p: 0.0035, a: -100, src: "agent" }),
    msg(5, { t: "close", id: "a1", p: 297, pnl: 9.1, r: "grab-profit", src: "agent" }),
    msg(6, { t: "cfg", cfg: { running: false, strategy: "harvest" }, src: "web", why: "stopped" }),
    msg(7, { t: "close", id: "a2", p: 0.00349, pnl: -3.76, r: "stopped", src: "web" }),
    msg(8, { t: "cfg", cfg: { running: true, strategy: "carry" }, src: "mcp" }),
    msg(9, { t: "rcpt", sid: 2, s: "harvest", st: { pnl: 5.34 }, src: "system" }),
    msg(10, { t: "rcpt", sid: 2, s: "harvest", st: { pnl: 99 }, src: "system" })];
  const book = fold(entries, owner);
  assert.equal(book.sessions.length, 2);
  const byId = new Map(book.trades.map((t) => [t.id, t]));
  const [first, second] = book.sessions.map((s) => summarize(s, byId, 20000));
  assert.equal(first.status, "complete");
  assert.deepEqual(first.tradeList.map((t) => t.id), ["a1", "a2"], "manual and AI trades are not part of the agent's session");
  assert.equal(first.total, 5.34);
  assert.equal(first.wins, 1);
  assert.equal(first.winRate, 50);
  assert.equal(first.best.coin, "XMR");
  assert.equal(first.fees, 1.8);
  assert.equal(first.receipt.stats.pnl, 5.34, "first receipt wins");
  assert.equal(first.endAt, 7000);
  assert.equal(second.status, "running");
  assert.equal(second.strategy, "carry");
  assert.equal(book.events.filter((e) => e.type === "rcpt").length, 1);
});

test("profit grab: trails a winning agent trade, protects it from going red, sizes by signal", () => {
  const f = { rows: [{ venue: "hl", coin: "ETH", apr: 60, oiUsd: 5e8 }], reference: {} };
  const cfg = { running: true, strategy: "harvest", size: 1000, maxOpen: 4, minApr: 15, tp: 1.5, sl: 1 };
  const t = { id: "aaaaaaaa", kind: "perp", coin: "ETH", side: "short", size: 1000, entry: 1000, openedAt: Date.now(), status: "open", src: "agent" };
  // Up 0.5% at the peak, now 0.25% after fees: gave back half → grab it.
  const plan = planTick(cfg, [t], f, { ETH: "996.6" }, Date.now(), { peaks: { aaaaaaaa: 0.5 } });
  assert.equal(plan.find((a) => a.type === "close")?.reason, "grab-profit");
  // Still near its best → keep riding.
  assert.equal(planTick(cfg, [t], f, { ETH: "994.2" }, Date.now(), { peaks: { aaaaaaaa: 0.5 } }).some((a) => a.type === "close"), false);
  // Was up, now below zero → protect capital.
  assert.equal(planTick(cfg, [t], f, { ETH: "1000.5" }, Date.now(), { peaks: { aaaaaaaa: GRAB.arm + 0.1 } }).find((a) => a.type === "close")?.reason, "protect");
  // Manual trades are not trailed, only stopped out.
  assert.equal(planTick(cfg, [{ ...t, src: "web" }], f, { ETH: "996.6" }, Date.now(), { peaks: { aaaaaaaa: 0.5 } }).some((a) => a.type === "close"), false);
  assert.equal(sizeFor(cfg, 60), 2000);
  assert.equal(sizeFor(cfg, 15), 500);
  assert.equal(sizeFor(cfg, 60, -20), 1000, "half size while the session is losing");
});
