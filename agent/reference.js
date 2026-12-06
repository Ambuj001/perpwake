// ETH and HBAR are different underlyings. Never use a successful ETH quote as evidence for an HBAR trade.
export function wethReference(inputs, now = Date.now()) {
  const q = inputs.uniswap?.data?.['ETH-USD'];
  if (q?.status !== 'ok' || q.base?.symbol !== 'WETH' || q.quote?.symbol !== 'USDC' ||
      !Array.isArray(q.sizes) || q.sizes.length !== 2) return {action:'SKIP', reason:'MISSING_WETH_QUOTE'};
  const samples = q.sizes.map(x => ({weth:Number(x.inAtomic) / 10 ** q.base.decimals,
    usdc:Number(x.outAtomic) / 10 ** q.quote.decimals}));
  if (!samples.every(s => s.weth > 0 && s.usdc > 0 && Number.isFinite(s.usdc / s.weth))) return {action:'SKIP',reason:'INVALID_QUOTE'};
  const midQuote = inputs.binance?.data?.find(x => x.symbol === 'ETHUSDT');
  const bid = Number(midQuote?.bidPrice), ask = Number(midQuote?.askPrice);
  const binanceMidUsdt = bid > 0 && ask >= bid ? (ask + bid) / 2 : null;
  const [small,large] = samples;
  const decayBps = (1 - (large.usdc / large.weth) / (small.usdc / small.weth)) * 10000;
  const age = now - q.block.timeMs;
  const reason = !(age >= 0 && age <= 30000) ? 'STALE_UNISWAP' :
    decayBps > 15 ? 'EXCESS_SIZE_IMPACT' : 'MATCHED_HEDERA_WETH_QUOTE_REQUIRED';
  return {action:'SKIP',reason,block:q.block.number,samples,decayBps,binanceMidUsdt};
}
