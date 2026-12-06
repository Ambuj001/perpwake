import test from 'node:test';
import assert from 'node:assert/strict';
import {carryReading, gapReading, meterAction} from '../harness/watch-meter.js';

test('missing market data yields no estimated carry or shadow entry', () => {
  const reading = carryReading({});
  assert.equal(reading.decision, 'WAIT');
  assert.equal(reading.entries, 0);
  assert.equal(reading.quoteTime, null);
  assert.deepEqual(reading.estimates, []);
});

test('a historical peak is never rendered as a fresh executable gap', () => {
  const peak = {time: 1, net: 7};
  const reading = gapReading({rows:[], summary:() => ({
    positions:[], entries:0, best:{paired:peak}, frames:{paired:1}, venues:[],
  })});
  assert.equal(reading.decision, 'WAIT');
  assert.equal(reading.best, null);
  assert.equal(reading.quoteTime, null);
  assert.equal(reading.peak, peak);
});

test('status cannot start jobs or accept arbitrary owner paths and strategies', () => {
  const owner = '0x' + 'a'.repeat(40);
  for (const strategy of ['gaps','gaps-eth','gaps-sol','gaps-zec','carry']) {
    assert.deepEqual(meterAction('status', owner, strategy), {strategy, running:false, records:0, latest:null});
  }
  assert.throws(() => meterAction('status', '../', 'carry'));
  assert.throws(() => meterAction('start', owner, 'orders'));
  assert.throws(() => meterAction('order', owner, 'gaps'));
});
