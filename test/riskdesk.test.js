import test from 'node:test';
import assert from 'node:assert/strict';
import { assessQuote, checkRisk, parseRiskRequest } from '../src/riskdesk.js';
import { uniswapQuoteSizes } from '../src/sponsors/uniswap.js';
import api from '../api/riskdesk.js';
import { quoteRemainingMs } from '../reader/riskdesk.js';

const now = 1_800_000_000_000;
const quote = (outAtomic) => ({
  status: 'ok', block: { timeMs: now - 1000, chainId: 1, number: '42' },
  base: { symbol: 'WETH', decimals: 18 }, quote: { symbol: 'USDC', decimals: 6 },
  pool: 'fixture-pool', sizes: [
    { inAtomic: '100000000000000000', outAtomic: '300000000' },
    { inAtomic: '1000000000000000000', outAtomic },
  ],
});

test('RiskDesk accepts allowlisted markets and bounded decimal amounts only', () => {
  assert.deepEqual(parseRiskRequest('ETH-USD', '0.25'), { market:'ETH-USD', amount:'0.25' });
  for (const value of ['0', '-1', '1e-3', '1000000.01', ['1'], ' 1', '1.1234567890123456789'])
    assert.equal(parseRiskRequest('ETH-USD', value), null);
  assert.equal(parseRiskRequest('HBAR-USD','1'), null);
  assert.equal(parseRiskRequest('__proto__','1'), null);
});
test('legacy sample sizes stay unchanged; custom sizes avoid rounding the requested amount', () => {
  assert.deepEqual(uniswapQuoteSizes('0.1', 6), [100000n, 1000000n]);
  assert.deepEqual(uniswapQuoteSizes('0.1', 6, '0.123456'), [12345n, 123456n]);
  assert.throws(() => uniswapQuoteSizes('0.1', 6, '0.1234567'), /INVALID_SIZE/);
  assert.throws(() => uniswapQuoteSizes('0.1', 6, '0.000001'), /INVALID_SIZE/);
});
test('RiskDesk only allows at or below impact limit; includes human-readable quote evidence', () => {
  const pass = assessQuote(quote('2997000000'), now);
  assert.equal(pass.verdict, 'ALLOW');
  assert.equal(pass.impactBps, 10);
  assert.deepEqual(pass.request, { size:'1', proceeds:'2997' });
  const reduce = assessQuote(quote('2996999999'), now);
  assert.equal(reduce.verdict, 'REDUCE_SIZE');
  assert.equal(reduce.impactBps, 11);
});
test('missing, invalid, stale and future evidence fail closed', () => {
  assert.equal(assessQuote(undefined, now).verdict, 'HOLD');
  assert.equal(assessQuote(quote('0'), now).reason, 'INVALID_QUOTE');
  assert.equal(assessQuote(quote('2997000000'), now + 120001).reason, 'STALE_QUOTE');
  assert.equal(assessQuote(quote('2997000000'), now - 2000).reason, 'STALE_QUOTE');
});
test('quote expires at the server boundary and delayed responses cannot extend it', () => {
  const fixture = quote('2997000000');
  const expires = fixture.block.timeMs + 120_000;
  const last = assessQuote(fixture, expires - 1);
  assert.equal(last.checkedAtMs, expires - 1);
  assert.equal(last.expiresAtMs, expires);
  assert.equal(quoteRemainingMs(last, 0), 1);
  assert.equal(quoteRemainingMs(last, 1), 0);
  assert.equal(quoteRemainingMs(last, 100), 0);
  assert.equal(quoteRemainingMs({ expiresAtMs: expires }, 0), 0);
  assert.equal(assessQuote(fixture, expires).reason, 'STALE_QUOTE');
});
test('RiskDesk uses requested market and size and fails closed on RPC errors', async () => {
  const input = { market:'ETH-USD', amount:'1' };
  const result = await checkRisk(input, { clock: () => now, async read(markets, options) {
    assert.deepEqual(markets, ['ETH-USD']);
    assert.deepEqual(options, { exactSize:'1' });
    return { 'ETH-USD': quote('2997000000') };
  } });
  assert.equal(result.verdict, 'ALLOW');
  assert.equal((await checkRisk(input, { async read() { throw new Error('failure'); } })).verdict, 'HOLD');
});
test('API rejects writes and unsupported markets without fetching a quote', async () => {
  const res = { headers: {}, setHeader(k,v) { this.headers[k] = v; }, status(n) { this.code=n; return this; },
    json(body) { this.body=body; }, end() {} };
  await api({method:'POST'}, res);
  assert.equal(res.code, 405);
  assert.equal(res.headers.Allow, 'GET');
  await api({method:'GET', query:{ market:'HBAR-USD', amount:'1' }}, res);
  assert.equal(res.code, 400);
  assert.equal(res.body.verdict, 'HOLD');
});
