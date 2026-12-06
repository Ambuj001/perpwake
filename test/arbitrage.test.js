import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  arbDefaults,
  createLedger,
  rankRoutes,
  conversion,
} from "../src/arbitrage.js";
import { prepareExecution } from "../harness/arb-execution.js";

function quote(venue, bid, kind = "dex", time = Date.now(), extra = {}) {
  return {
    base: "BTC",
    currency: "USDT",
    venue,
    bid,
    ask: bid + 0.01,
    bidSize: 10,
    askSize: 10,
    kind,
    time,
    received: time,
    fee: 6,
    motion: kind === "dex" ? 0 : 5,
    ...extra,
  };
}
test("paired spreads count four fills and references never become an order venue", () => {
  const now = Date.now(),
    books = [
      quote("A", 100, "dex", now),
      quote("B", 101, "dex", now),
      quote("Reference", 102, "reference", now),
    ];
  const rows = rankRoutes(books, {}, now);
  assert.equal(rows.find((r) => r.mode === "paired").fees, 24);
  assert.equal(rows.find((r) => r.mode === "lead").fees, 12);
  assert.ok(rows.every((r) => r.venue !== "Reference"));
  books[1].time -= 3000;
  books[2].currency = "USD";
  assert.equal(rankRoutes(books, {}, now).length, 0);
});
test("different settlements require fresh executable FX in both directions", () => {
  const now = Date.now(),
    fx = {
      "USDC/USDT": quote("FX", 0.98, "reference", now),
      "USDT/USD": quote("FX", 0.99, "reference", now),
    };
  const rate = conversion("USDC", "USD", fx, now, arbDefaults);
  assert.equal(rate.bid, 0.98 * 0.99);
  assert.equal(rate.ask, 0.99);
  assert.equal(conversion("USDC", "USD", fx, now + 3000, arbDefaults), null);
});
test("one-sided entries need a moving leader, persistent prices and bounded capital", () => {
  const initial = Date.now(),
    ledger = createLedger({ allocation: 75, size: 50, cool: 1 });
  function update(ms, lead, motion) {
    const t = initial + ms;
    ledger.advance(
      [
        quote("DEX", 100, "dex", t),
        quote("CEX", lead, "reference", t, { motion }),
      ],
      {},
      t,
      "lead",
    );
  }
  update(0, 102, 0);
  update(1000, 102, 0);
  assert.equal(ledger.summary().entries, 0);
  update(1200, 102, 3);
  update(1700, 102, 3);
  assert.equal(ledger.summary().entries, 0);
  update(1900, 102, 3);
  update(3000, 102, 3);
  const summary = ledger.summary();
  assert.equal(summary.entries, 2);
  assert.ok(summary.positions[0].qty * summary.positions[0].unitBudget <= 75);
  update(3100, 100, -1);
  assert.equal(ledger.summary().closes, 1);
  assert.ok(ledger.summary().cash < 75);
});
async function executor(t, uncertain = false, staggeredRecovery = false) {
  const root = await mkdtemp(join(tmpdir(), "perpwake-order-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [],
    positions = new Map(),
    now = Date.now();
  const plan = { ...arbDefaults, cool: 0.001 };
  const books = new Map([
    ["Aster", quote("Aster", 100, "dex", now)],
    ["Hyperliquid", quote("Hyperliquid", 102, "dex", now)],
  ]);
  async function connect(id) {
    const market = {
      symbol: "BTC/USDT:USDT",
      active: true,
      swap: true,
      linear: true,
      base: "BTC",
      quote: "USDT",
      settle: "USDT",
      contractSize: 1,
    };
    const client = {
      has: { fetchOrder: true, fetchTradingFee: true },
      features: {
        swap: { linear: { createOrder: { timeInForce: { IOC: true } } } },
      },
      loadMarkets: async () => {},
      markets: { btc: market },
      fetchTradingFee: async () => ({ taker: 0.0006 }),
      fetchBalance: async () => ({ free: { USDT: 250 }, total: { USDT: 250 } }),
      fetchPositions: async () => {
        const q = positions.get(id) || 0;
        return q
          ? [
              {
                symbol: market.symbol,
                contracts: Math.abs(q),
                side: q > 0 ? "long" : "short",
              },
            ]
          : [];
      },
      fetchOpenOrders: async () => [],
      amountToPrecision: (_, q) => Math.floor(q * 1e6) / 1e6,
      priceToPrecision: (_, p) => p,
      createOrder: async (sym, type, side, q, px, params) => {
        calls.push({ id, side, q, params });
        if (uncertain && id === "hyperliquid") throw Error("lost ack");
        const firstRecovery = staggeredRecovery && params.reduceOnly && calls.length <= 4;
        const filled = firstRecovery ? (id === "aster" ? q / 2 : 0) :
          !params.reduceOnly && id === "hyperliquid" ? q / 2 : q;
        positions.set(
          id,
          (positions.get(id) || 0) + (side === "buy" ? filled : -filled),
        );
        return {
          id: String(calls.length),
          status: "closed",
          filled,
          average: px,
        };
      },
    };
    return { client, allowArbitrage: true, sandbox: false };
  }
  const session = await prepareExecution(
    "unit-test",
    ["aster", "hyperliquid"],
    "BTC",
    plan,
    { root, connect },
  );
  const rows = rankRoutes([...books.values()], {}, now);
  const feed = { books, fx: {} };
  await session.tick(rows, feed, plan, (r) => r.venue === "Aster", false);
  return { session, calls, root, rows, feed, plan, connect };
}
test("unequal paired IOC fills unwind the actual residuals reduce-only", async (t) => {
  const { session, calls, rows, feed, plan, root } = await executor(t);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.params.timeInForce === "IOC"));
  await session.tick(rows, feed, plan, () => false, false);
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(2).every((c) => c.params.reduceOnly));
  assert.equal(session.uncertain, false);
  assert.equal(session.ended, true);
  assert.ok(!(await readdir(root)).some((n) => n.endsWith(".lock")));
});
test("unknown acknowledgement holds both venue locks and blocks duplicate submission after restart", async (t) => {
  const { session, root, calls, rows, feed, plan, connect } = await executor(t, true);
  assert.equal(session.uncertain, true);
  assert.equal(session.ended, true);
  await session.tick(rows, feed, plan, () => true, false);
  await assert.rejects(
    prepareExecution("unit-test", ["aster", "hyperliquid"], "BTC", plan, { root, connect }),
    /Venue reserved/,
  );
  assert.equal(calls.length, 2);
  assert.equal(
    (await readdir(root)).filter((n) => n.endsWith(".lock")).length,
    2,
  );
});

test("unequal fill keeps the stop latched even when a partial recovery rebalances both legs", async (t) => {
  const { session, calls, rows, feed, plan } = await executor(t, false, true);
  const allow = (r) => r.venue === "Aster";
  await session.tick(rows, feed, plan, allow, false);
  assert.equal(session.ended, false);
  assert.equal(calls.length, 4);
  await session.tick(rows, feed, plan, allow, false);
  assert.equal(calls.length, 6);
  assert.ok(calls.slice(2).every((c) => c.params.reduceOnly));
  assert.equal(session.ended, true);
  assert.equal(session.uncertain, false);
  await session.tick(rows, feed, plan, allow, false);
  assert.equal(calls.length, 6);
});

test("an unrelated market cannot confirm a one-sided signal",()=>{
  const t=Date.now(),ledger=createLedger({condition:"Both reference venues"});
  for(const ms of [0,700,1400]){
    const at=t+ms;
    const btc=[quote("DEX",100,"dex",at),quote("Binance",102,"reference",at)];
    const eth=[quote("DEX",100,"dex",at,{base:"ETH"}),quote("Bybit",102,"reference",at,{base:"ETH"})];
    ledger.advance([...btc,...eth],{},at,"lead");
  }
  assert.equal(ledger.summary().entries,0);
});
test("all simultaneously qualifying instruments share the same two-leg allocation",()=>{
  const start=Date.now(),ledger=createLedger({size:45,allocation:100});
  for(const ms of [0,800]){
    const t=start+ms,books=["BTC","ETH","SOL"].flatMap(base=>[quote("A",100,"dex",t,{base}),quote("B",102,"dex",t,{base})]);
    ledger.advance(books,{},t,"paired");
  }
  const {positions}=ledger.summary();assert.ok(positions.length>=1);
  assert.ok(positions.reduce((sum,p)=>sum+p.unitBudget*p.qty,0)<=100.000001);
});
