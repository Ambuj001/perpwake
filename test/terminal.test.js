import test from "node:test";
import assert from "node:assert/strict";
import { fold, pnlOf, planTick, mcpKeyFor, ownerFromKey } from "../src/routes/agent-trade.js";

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
