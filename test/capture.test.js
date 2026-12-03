import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { packets } from '../examples/make-capture.js';
import { replayCapture } from '../src/capture-replay.js';
import { fresh, normalize } from '../src/market-data.js';
import { settings } from '../src/paper-session.js';

function run(rows, onReceipt) {
  return replayCapture(Readable.from(rows.map(r => JSON.stringify(r) + '\n')), { kind: 'synthetic', onReceipt });
}
const data = packets();
const market = 'NVDA-USD';
const entryTick = 10500;
const at = (rows, venue, tick) => rows.find(r => r.v === venue && r.recv === tick - 1);

test('separates venue clocks, maps symbols and rejects mismatched topics and missing timestamps', () => {
  assert.deepEqual(data.slice(0, 3).map(normalize).map(q => [q.market, q.eventUs, q.receivedAtMs]), Array(3).fill([market, 99000, 99]));
  const [, binance, bybit] = structuredClone(data);
  binance.msg.stream = 'ethusdt@bookTicker';
  assert.throws(() => normalize(binance), /stream/);
  delete bybit.msg.cts;
  assert.throws(() => normalize(bybit), /venue time/);
});

test('handles malformed and one-sided books, transport delay and venue clock skew', () => {
  const [arcus] = structuredClone(data);
  arcus.msg.contents.bestBid = null;
  assert.equal(normalize(arcus).valid, false);
  const q = normalize(data[0]);
  assert.equal(fresh(q, 99, settings), true);
  assert.equal(fresh({ ...q, eventUs: 100000 }, 99, settings), false);
  assert.equal(fresh({ ...q, receivedAtMs: 999 }, 999, settings), false);
  assert.equal(fresh(q, 999, settings), false);
});

test('charges both sides, conserves inventory and reproduces the decision journal', async () => {
  const rows = [];
  const report = await run(data, r => rows.push(r));
  const s = report.results[market];
  assert.equal(s.closedTrips, 1);
  assert.equal(s.entryFills, 1);
  assert.equal(s.openQty, 0);
  assert.ok(Math.abs(s.netFlatUsd - (102 - 100.01 - (102 + 100.01) * 2.25 / 10000)) < 1e-10);
  const intent = rows.find(r => r.result?.action === 'OPEN');
  assert.equal(intent.atMs, entryTick);
  assert.ok(intent.result.basis.measuredAtMs < intent.atMs);
  assert.equal(rows.find(r => r.result?.type === 'ENTRY_FILL').atMs, entryTick + settings.latencyMs);
  assert.equal((await run(data)).journalSha256, report.journalSha256);
  assert.equal(report.results['ETH-USD'].proposed, 0);
});

test('tied packets are unavailable to the timer, and an adverse IOC misses', async () => {
  const rows = structuredClone(data);
  for (const r of rows.filter(r => r.recv === entryTick - 1)) r.recv = entryTick;
  for (const r of rows.filter(r => r.v === 'Arcus' && r.recv >= 10699)) r.msg.contents.bestAsk.price = '102.01';
  const events = [];
  const { results } = await run(rows, r => events.push(r));
  assert.equal(events.find(r => r.result?.action === 'OPEN').atMs, entryTick + 100);
  assert.equal(results[market].entryFills, 0);
  assert.equal(results[market].missedEntries, 1);
});

test('missing Bybit confirmation prevents entry, and missing exit leaves exposure visible', async () => {
  assert.equal((await run(data.filter(r => r.v !== 'Bybit'))).results[market].proposed, 0);
  const noExit = data.filter(r => r.v !== 'Arcus' || r.recv < entryTick + 500);
  const s = (await run(noExit)).results[market];
  assert.equal(s.unpricedExits, 1);
  assert.equal(s.openQty, 1);
  assert.equal(s.netFlatUsd, null);
  assert.equal(s.closedTrips, 0);
  assert.ok(s.feesPaidUsd > 0);
});

test('partial entry and partial exit book only observed quantities', async () => {
  const rows = structuredClone(data);
  at(rows, 'Arcus', 10600).msg.contents.bestAsk.size = '0.60';
  at(rows, 'Arcus', 12700).msg.contents.bestBid.size = '0.20';
  const s = (await run(rows)).results[market];
  assert.equal(s.partialEntries, 1);
  assert.equal(s.partialExits, 1);
  assert.equal(s.openQty, 0.4);
  assert.equal(s.netFlatUsd, null);
  assert.ok(Math.abs(s.grossClosedUsd - 0.2 * (102 - 100.01)) < 1e-10);
});

test('enforces receive and sequence order, tolerates ID jumps and rejects conflicting duplicates', async () => {
  const [a, b, y, next] = data;
  await assert.rejects(run([next, b]), /clock reversed/);
  await assert.rejects(run([b, { ...y, recv: y.recv + 70000 }]), /interrupted/);
  const updated = structuredClone(next);
  updated.msg.contents.lastSequenceId = 500;
  const s = (await run([a, b, y, updated, updated])).results[market];
  assert.equal(s.duplicates, 1);
  const conflict = structuredClone(updated);
  conflict.msg.contents.bestAsk.price = '110';
  await assert.rejects(run([updated, conflict]), /Conflicting/);
  await assert.rejects(run([updated, next]), /Sequence regressed/);
});

test('session boundary and invalid input end the run', async () => {
  const control = { v: 'Arcus', recv: 90, msg: { type: 'connected' } };
  await assert.rejects(run([control, control]), /Repeated connection/);
  await assert.rejects(run([control]), /no market quotes/);
  await assert.rejects(run([{ ...data[0], v: 'unknown' }]), /Invalid recorder/);
});

test('capture end preserves pending entry and never fabricates an exit', async () => {
  const rows = data.filter(r => r.recv <= entryTick + 10);
  rows.push({ ...rows.at(-1), recv: entryTick + 10 });
  const s = (await run(rows)).results[market];
  assert.equal(s.pendingAtEnd, true);
  assert.equal(s.entryFills, 0);
});

test('a short that rises before the exit records the loss and both taker fees', async () => {
  const rows = structuredClone(data);
  for (const row of rows) {
    if (row.recv < entryTick - 1 || row.recv >= 10800 - 1) continue;
    if (row.v === 'Binance') Object.assign(row.msg.data, { b: '98', a: '98.01' });
    if (row.v === 'Bybit') Object.assign(row.msg.data, { b: [['98', '7']], a: [['98.01', '7']] });
  }
  const events = [];
  const s = (await run(rows, r => events.push(r))).results[market];
  assert.equal(events.find(r => r.result?.type === 'ENTRY_FILL').result.side, 'SELL');
  assert.equal(s.closedTrips, 1);
  assert.ok(Math.abs(s.netFlatUsd - (100 - 102.01 - (100 + 102.01) * 2.25 / 10000)) < 1e-10);
});

test('a one-sided replacement invalidates a previously usable Arcus quote', async () => {
  const rows = structuredClone(data);
  for (const row of rows.filter(r => r.v === 'Arcus' && r.recv >= entryTick - 1)) row.msg.contents.bestAsk = null;
  const s = (await run(rows)).results[market];
  assert.ok(s.invalidBooks > 0);
  assert.ok(s.unavailableTicks.Arcus > 0);
  assert.equal(s.proposed, 0);
});
