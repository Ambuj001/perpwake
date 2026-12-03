import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { decide } from '../src/decision.js';
import { replay } from '../src/replay.js';

const fixture = JSON.parse(await readFile(new URL('../examples/nvda.json', import.meta.url), 'utf8'));
const { policy, frames } = fixture;
const [opportunity, reduction, normalBasis] = frames;

test('replays open, reduce, and two distinct refusals deterministically', () => {
  const receipts = replay(fixture);
  assert.deepEqual(receipts, replay(fixture));
  assert.deepEqual(receipts.map(({ decision }) => [decision.action, decision.reason]), [
    ['OPEN', 'EDGE_ABOVE_COSTS'], ['REDUCE', 'EDGE_ABOVE_COSTS'],
    ['SKIP', 'EDGE_BELOW_COSTS'], ['SKIP', 'STALE_QUOTE'],
  ]);
  assert.equal(new Set(receipts.map(({ receiptHash }) => receiptHash)).size, receipts.length);
  assert.equal(receipts[0].decision.qty, opportunity.arcus.askSize);
});

test('normal basis can explain a visible raw price difference', () => {
  assert.ok(normalBasis.reference.bid > normalBasis.arcus.ask);
  assert.equal(decide(normalBasis, policy).reason, 'EDGE_BELOW_COSTS');
});

test('a reduce-only order cannot cross through the current position', () => {
  const result = decide(reduction, policy);
  assert.equal(result.reduceOnly, true);
  assert.equal(result.side, 'BUY');
  assert.ok(result.qty <= Math.abs(reduction.positionQty));
});

test('a candidate that increases a capped position is refused', () => {
  const result = decide({ ...opportunity, positionQty: policy.maxPositionQty }, policy);
  assert.equal(result.reason, 'SIZE_BELOW_MINIMUM');
});

test('order size respects the price and notional cap', () => {
  const maxOrderUsd = 175;
  const result = decide(opportunity, { ...policy, maxOrderUsd });
  assert.equal(result.action, 'OPEN');
  assert.ok(result.qty * result.limitPrice <= maxOrderUsd);
  assert.equal(result.qty, 1.16);
});

test('rejects a reference quote received after the decision', () => {
  const frame = { ...opportunity, reference: { ...opportunity.reference, receivedAtMs: opportunity.atMs + 1 } };
  assert.equal(decide(frame, policy).reason, 'FUTURE_QUOTE');
});

test('refuses when the secondary reference disagrees', () => {
  const frame = { ...opportunity, confirmation: { ...opportunity.confirmation, bid: 150.6, ask: 150.61 } };
  assert.equal(decide(frame, policy).reason, 'REFERENCE_DISAGREEMENT');
});

test('rejects a replay whose frames run backwards in time', () => {
  assert.throws(() => replay({ ...fixture, frames: [reduction, opportunity] }), /time order/);
});

test('a venue minimum quantity can independently rule out an otherwise affordable order', () => {
  assert.equal(decide(opportunity, { ...policy, minQty: 3 }).reason, 'SIZE_BELOW_MINIMUM');
});
