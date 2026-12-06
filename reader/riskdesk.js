const reasons = {
  WITHIN_PRICE_IMPACT_LIMIT: 'This sample passed the price-impact check only.',
  PRICE_IMPACT_ABOVE_LIMIT: 'Requote at a smaller size. The reference is not an execution approval.',
  QUOTE_UNAVAILABLE: 'No matching Uniswap quote is available.',
  STALE_QUOTE: 'The quote is stale or its timestamp is invalid.',
  INVALID_QUOTE: 'The quote could not be validated.',
  INVALID_SIZE: 'Use an amount supported by this token’s precision.',
  INVALID_INPUT: 'Enter a supported market and an amount from above zero to one million.',
};
const labels = { ALLOW: 'ALLOW (quote check only)', REDUCE_SIZE: 'REDUCE SIZE', HOLD: 'HOLD' };

export function mountRiskDesk(target, fetcher = fetch) {
  // Only static markup is interpolated. Quote data is written as text.
  target.innerHTML = `<section class="panel"><h2>RiskDesk</h2>
    <p>Compare an indicative Uniswap spot sell quote against a roughly 10× smaller reference from the same pool and block. No wallet, signing or order placement.</p>
    <form>
      <label>Market <select name="market">
        <option value="ETH-USD">ETH / WETH</option><option value="BTC-USD">BTC / WBTC</option>
        <option value="SOL-USD">Binance-Peg SOL</option><option value="XRP-USD">Binance-Peg XRP</option>
        <option value="DOGE-USD">Binance-Peg DOGE</option><option value="NVDA-USD">Robinhood NVDA token</option>
      </select></label>
      <label>Sell size (base tokens) <input name="amount" inputmode="decimal" value="1" required maxlength="26"></label>
      <button type="submit">Check quote</button>
    </form>
    <p role="status" aria-live="polite">Enter a size to check liquidity.</p>
    <dl hidden></dl>
    <p>Spot price impact only. Does not include gas, funding, or perp depth, and does not guarantee an execution price.</p>
  </section>`;
  const form = target.querySelector('form');
  const status = target.querySelector('[role="status"]');
  const details = target.querySelector('dl');
  let pending;
  form.addEventListener('input', () => {
    pending?.abort();
    details.replaceChildren();
    details.hidden = true;
    status.textContent = 'Check the quote for the new inputs.';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    status.textContent = 'Checking live quotes…';
    details.replaceChildren();
    details.hidden = true;
    const params = new URLSearchParams(new FormData(form));
    try {
      const response = await fetcher('/api/riskdesk?' + params, {
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(28_000)]),
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      const label = Object.hasOwn(labels, data.verdict) ? labels[data.verdict] : labels.HOLD;
      const reason = Object.hasOwn(reasons, data.reason) ? reasons[data.reason] : reasons.QUOTE_UNAVAILABLE;
      status.textContent = label + ': ' + reason;
      if (!response.ok || !data.request || !data.reference || !data.block) return;
      const sample = (q) => q.size + ' ' + data.base + ' → ' + q.proceeds + ' ' + data.quote;
      for (const [key, value] of [
        ['Requested', sample(data.request)], ['Smaller reference', sample(data.reference)],
        ['Additional impact', data.impactBps + ' bp (limit ' + data.limitBps + ' bp)'],
        ['Quote block', data.block.number + ' (chain ' + data.block.chainId + ')'],
        ['Pool', data.pool],
      ]) {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = key;
        dd.textContent = value;
        details.append(dt, dd);
      }
      details.hidden = false;
    } catch {
      if (!controller.signal.aborted) status.textContent = 'HOLD: Live quote unavailable. Try again.';
    }
  });
  return () => pending?.abort();
}
