import { formatUnits } from 'viem';
import { readUniswap, uniswapMarketIds } from './sponsors/uniswap.js';

export const IMPACT_LIMIT_BPS = 10;
export const MAX_AGE_MS = 120_000;
const hold = (reason) => ({ verdict: 'HOLD', reason });

export function parseRiskRequest(market, amount) {
  if (typeof market !== 'string' || !uniswapMarketIds.includes(market) ||
      typeof amount !== 'string' || !/^(?:0|[1-9]\d{0,6})(?:\.\d{1,18})?$/.test(amount) ||
      !/[1-9]/.test(amount) || Number(amount) > 1_000_000) return null;
  return { market, amount };
}

export function assessQuote(q, now = Date.now()) {
  if (q?.status !== 'ok') return hold(q?.reason === 'INVALID_SIZE' ? 'INVALID_SIZE' : 'QUOTE_UNAVAILABLE');
  const age = now - q.block?.timeMs;
  if (!Number.isFinite(age) || age < 0 || age >= MAX_AGE_MS) return hold('STALE_QUOTE');
  try {
    if (q.sizes?.length !== 2) return hold('INVALID_QUOTE');
    const [reference, request] = q.sizes;
    const [smallIn, smallOut, largeIn, largeOut] =
      [reference.inAtomic, reference.outAtomic, request.inAtomic, request.outAtomic].map(BigInt);
    if (smallIn <= 0n || smallOut <= 0n || largeIn <= smallIn || largeOut <= 0n) return hold('INVALID_QUOTE');
    const expected = smallOut * largeIn;
    const observed = largeOut * smallIn;
    const loss = expected > observed ? expected - observed : 0n;
    const impactBps = Number((loss * 10_000n + expected - 1n) / expected);
    const over = impactBps > IMPACT_LIMIT_BPS;
    const format = (x) => ({
      size: formatUnits(BigInt(x.inAtomic), q.base.decimals),
      proceeds: formatUnits(BigInt(x.outAtomic), q.quote.decimals),
    });
    return {
      verdict: over ? 'REDUCE_SIZE' : 'ALLOW',
      reason: over ? 'PRICE_IMPACT_ABOVE_LIMIT' : 'WITHIN_PRICE_IMPACT_LIMIT',
      impactBps, limitBps: IMPACT_LIMIT_BPS, block: q.block,
      checkedAtMs: now, expiresAtMs: q.block.timeMs + MAX_AGE_MS,
      pool: q.pool, base: q.base.symbol, quote: q.quote.symbol,
      reference: format(reference), request: format(request),
    };
  } catch {
    return hold('INVALID_QUOTE');
  }
}

export async function checkRisk({ market, amount }, { read = readUniswap, clock = Date.now } = {}) {
  try {
    const quotes = await read([market], { exactSize: amount });
    return assessQuote(quotes[market], clock());
  } catch {
    return hold('QUOTE_UNAVAILABLE');
  }
}
