import test from "node:test";
import assert from "node:assert/strict";
import { parseHyperliquid, parseLighter, parsePacifica, parseVariational, parseBinanceReference } from "../src/carry/feeds.js";
import { candidates, runCycle, POLICY, pairCostPct } from "../src/carry/engine.js";
import { parseVerdict } from "../src/carry/review.js";
import { compact } from "../src/routes/agent-cycle.js";

const feed = (rows) => ({ rows, reference: {}, health: {} });
const row = (venue, coin, apr, extra = {}) => ({ venue, coin, apr, ...extra });
const liquid = { oiUsd: 50_000_000 };

test("normalises every venue to a yearly percentage", () => {
  const hl = parseHyperliquid([{ universe: [{ name: "BTC" }, { name: "OLD", isDelisted: true }] }, [{ funding: "0.0000125", markPx: "45000", openInterest: "100", dayNtlVlm: "1" }, { funding: "1", markPx: "1" }]]);
  assert.equal(hl.length, 1);
  assert.equal(hl[0].apr.toFixed(2), "10.95");
  assert.equal(hl[0].oiUsd, 4_500_000);
  const lt = parseLighter({ funding_rates: [{ exchange: "lighter", symbol: "BTC", rate: 0.0001 }, { exchange: "binance", symbol: "BTC", rate: 1 }] });
  assert.deepEqual(lt.map((r) => [r.coin, r.apr.toFixed(2)]), [["BTC", "10.95"]]);
  assert.equal(parsePacifica({ data: [{ symbol: "ETH", next_funding: "0.00001", mark: "3000", open_interest: "10" }] })[0].apr.toFixed(3), "8.760");
  assert.equal(parseVariational({ listings: [{ ticker: "BTC", funding_rate: "0.045", mark_price: "1" }] })[0].apr, 4.5);
  assert.equal(parseBinanceReference([["BTC", [["BinPerp", { fundingRate: "0.0001", fundingIntervalHours: 8 }]]]]).BTC.toFixed(2), "10.95");
});

test("pairs the highest and lowest tradeable funding and gates on spread, cost and liquidity", () => {
  const list = candidates(feed([row("hl", "ETH", 30, liquid), row("lt", "ETH", 5), row("vr", "ETH", -50), row("hl", "DOGE", 40, { oiUsd: 10 }), row("pc", "DOGE", 0), row("hl", "BTC", 11, liquid), row("lt", "BTC", 10)]));
  const eth = list.find((c) => c.coin === "ETH");
  assert.equal(eth.short, "hl"); assert.equal(eth.long, "lt"); assert.equal(eth.spread, 25);
  assert.deepEqual(eth.reasons, []);
  assert.ok(list.find((c) => c.coin === "DOGE").reasons.includes("THIN_MARKET"));
  assert.ok(list.find((c) => c.coin === "BTC").reasons.some((r) => r.startsWith("SPREAD_BELOW")));
  assert.equal(pairCostPct("hl", "lt"), 0.045 * 2 + 0.08);
});

test("opens, accrues funding between cycles and closes when the spread fades", async () => {
  const t0 = Date.UTC(2026, 11, 6, 12);
  const first = await runCycle({ feed: feed([row("hl", "ETH", 30, liquid), row("lt", "ETH", 5)]), now: t0 });
  assert.deepEqual(first.state.act[0].slice(0, 2), ["ENTER", "ETH"]);
  assert.ok(first.state.pos[0][6] < 0, "entry costs are charged up front");
  const second = await runCycle({ feed: feed([row("hl", "ETH", 28, liquid), row("lt", "ETH", 5)]), state: first.state, now: t0 + 3600_000 });
  assert.equal(second.state.act[0][0], "HOLD");
  const earned = second.state.pos[0][6] - first.state.pos[0][6];
  assert.ok(Math.abs(earned - POLICY.slotUsd * 0.25 / (365 * 24)) < 0.01, "one hour of 25% on the slot");
  const third = await runCycle({ feed: feed([row("hl", "ETH", 6, liquid), row("lt", "ETH", 5)]), state: second.state, now: t0 + 7200_000 });
  assert.equal(third.state.act[0][0], "EXIT");
  assert.equal(third.state.pos.length, 0);
  assert.ok(third.state.eq < POLICY.budgetUsd, "two hours of carry do not cover fees yet");
});

test("the model can narrow but never widen the risk-gated list", async () => {
  const f = feed([row("hl", "ETH", 30, liquid), row("lt", "ETH", 5), row("hl", "SOL", 40, liquid), row("pc", "SOL", 1)]);
  const out = await runCycle({ feed: f, review: async () => ({ approve: ["SOL:hl:pc", "FAKE:hl:lt"], note: "m" }) });
  assert.deepEqual(out.state.pos.map((p) => p[0]), ["SOL"]);
  assert.throws(() => parseVerdict("no json", []));
  assert.deepEqual(parseVerdict('ok {"approve":["A","B"],"reason":"x"}', [{ id: "A" }]).approve, ["A"]);
  const failed = await runCycle({ feed: f, review: async () => { throw new Error("down"); } });
  assert.equal(failed.state.pos.length, 2);
  assert.match(failed.state.rv, /rules/);
});

test("journal messages stay under the HCS single-chunk limit", () => {
  const pos = Array.from({ length: 4 }, (_, i) => ["COIN" + i, "hl", "lt", 2000, 25.25, 1796560000, -1.2345, 24.5]);
  const act = Array.from({ length: 12 }, (_, i) => ["HOLD", "COIN" + i, "hl", "lt", 24.5]);
  const body = compact({ v: 1, n: 99, at: 1796560000, rz: 12.3456, eq: 10012.34, pos, act, top: [["A", "hl", "lt", 30, 0.4], ["B", "hl", "pc", 25, 0.3], ["C", "lt", "pc", 20, 0.2]], rv: "x".repeat(90), by: "cron", fp: "0".repeat(16) });
  assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 1024);
  assert.equal(body.pos.length, 4);
});

test("journal entries carry their Hedera transaction id and HashScan link", async () => {
  const { decode } = await import("../src/carry/journal.js");
  const entry = decode({ sequence_number: 3, consensus_timestamp: "1796563572.838867185", payer_account_id: "0.0.11717182",
    chunk_info: { initial_transaction_id: { account_id: "0.0.11717182", transaction_valid_start: "1796563566.824475319" } },
    message: Buffer.from(JSON.stringify({ v: 1 })).toString("base64") });
  assert.equal(entry.txId, "0.0.11717182-1796563566-824475319");
  assert.equal(entry.txUrl, "https://hashscan.io/testnet/transaction/1796563572.838867185");
});
