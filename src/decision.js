const BASIS_POINTS = 10_000;
const POLICY_VERSION = '1';

function requireNumber(value, label, minimum = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new TypeError(`${label} must be a finite number >= ${minimum}`);
  }
}

export function validatePolicy(policy) {
  for (const key of [
    'maxQuoteAgeMs', 'maxBasisAgeMs', 'minNetEdgeBps', 'takerFeeBps',
    'uncertaintyBps', 'maxOrderUsd', 'maxPositionQty', 'minOrderUsd',
  ]) {
    requireNumber(policy[key], key);
  }
  requireNumber(policy.sizeStep, 'sizeStep', Number.EPSILON);
  if (policy.minQty !== undefined) requireNumber(policy.minQty, 'minQty');
  if (policy.takerFeeBps >= BASIS_POINTS) {
    throw new RangeError('takerFeeBps must be below 10000');
  }
}

function checkQuote(quote, atMs, maxAgeMs, needsSize = false) {
  if (!quote) return 'MISSING_QUOTE';
  const { receivedAtMs, bid, ask, bidSize, askSize } = quote;
  if (!Number.isSafeInteger(receivedAtMs) || !Number.isFinite(bid) ||
      !Number.isFinite(ask) || bid <= 0 || ask < bid) return 'INVALID_QUOTE';
  if (needsSize && (![bidSize, askSize].every(Number.isFinite) || bidSize < 0 || askSize < 0)) {
    return 'INVALID_DEPTH';
  }
  if (receivedAtMs > atMs) return 'FUTURE_QUOTE';
  if (atMs - receivedAtMs > maxAgeMs) return 'STALE_QUOTE';
  return null;
}

function computeOrder(side, frame, policy, fair) {
  const { arcus, positionQty } = frame;
  const buy = side === 'BUY';
  const direction = buy ? 1 : -1;
  const entry = buy ? arcus.ask : arcus.bid;
  const depth = buy ? arcus.askSize : arcus.bidSize;
  const reducing = direction * positionQty < 0;
  const inventoryCapacity = reducing ? Math.abs(positionQty) : policy.maxPositionQty - Math.abs(positionQty);
  const allowedQty = Math.min(depth, policy.maxOrderUsd / entry, inventoryCapacity);
  const qty = Math.max(0, Math.floor(allowedQty / policy.sizeStep) * policy.sizeStep);

  // A converged midpoint still leaves half the current spread to cross on exit.
  const exit = fair - direction * (arcus.ask - arcus.bid) / 2;
  if (!Number.isFinite(exit) || exit <= 0) return null;
  const feeBps = (1 + exit / entry) * policy.takerFeeBps;
  const edgeBps = direction * (exit - entry) / entry * BASIS_POINTS;
  return {
    action: reducing ? 'REDUCE' : 'OPEN', side, qty, limitPrice: entry,
    reduceOnly: reducing, modeledExit: exit, grossEdgeBps: edgeBps,
    feeBps, netEdgeBps: edgeBps - feeBps - policy.uncertaintyBps,
  };
}

export function decide(frame, policy) {
  validatePolicy(policy);
  const { atMs, positionQty, arcus, reference, confirmation, basis } = frame;
  if (!Number.isSafeInteger(atMs) || !Number.isFinite(positionQty) ||
      typeof frame.market !== 'string' || !frame.market.trim()) {
    throw new TypeError('A decision requires a market, integer time and finite current position');
  }
  const result = { policyVersion: POLICY_VERSION, market: frame.market, atMs, positionQty, mode: 'paper' };
  const skip = (reason, details = {}) => ({ ...result, action: 'SKIP', reason, ...details });
  for (const [source, quote] of Object.entries({ arcus, reference, confirmation })) {
    if (source === 'confirmation' && quote === undefined) continue;
    const issue = checkQuote(quote, atMs, policy.maxQuoteAgeMs, source === 'arcus');
    if (issue) return skip(issue, { source });
  }
  if (!Number.isFinite(basis?.offsetUsd) || !Number.isSafeInteger(basis?.measuredAtMs)) {
    return skip('MISSING_BASIS');
  }
  if (basis.measuredAtMs > atMs || atMs - basis.measuredAtMs > policy.maxBasisAgeMs) {
    return skip('INVALID_BASIS_TIME');
  }
  const midpoint = quote => quote.bid + (quote.ask - quote.bid) / 2;
  const fair = midpoint(reference) + basis.offsetUsd;
  if (!Number.isFinite(fair) || fair <= 0) return skip('INVALID_FAIR_PRICE');
  const orders = ['BUY', 'SELL'].map(side => computeOrder(side, frame, policy, fair)).filter(Boolean);
  if (!orders.length) return skip('INVALID_EXIT_PRICE');
  const candidates = orders.filter(order => order.netEdgeBps > policy.minNetEdgeBps);
  const bestNetEdgeBps = Math.max(...orders.map(order => order.netEdgeBps));
  if (!candidates.length) return skip('EDGE_BELOW_COSTS', { fair, bestNetEdgeBps });
  const supported = candidates.filter(order => {
    if (!confirmation) return true;
    if (!Number.isFinite(basis.confirmationOffsetUsd)) return false;
    const confirmedFair = midpoint(confirmation) + basis.confirmationOffsetUsd;
    return order.side === 'BUY' ? confirmedFair > order.limitPrice : confirmedFair < order.limitPrice;
  });
  if (!supported.length) return skip('REFERENCE_DISAGREEMENT', { fair, bestNetEdgeBps });
  const sized = supported.filter(order => order.qty > 0 && order.qty >= (policy.minQty ?? 0) && order.qty * order.limitPrice >= policy.minOrderUsd);
  if (!sized.length) return skip('SIZE_BELOW_MINIMUM', { fair, bestNetEdgeBps });
  const [order] = sized.sort((a, b) => b.netEdgeBps - a.netEdgeBps);
  return { ...result, ...order, fair, reason: 'EDGE_ABOVE_COSTS' };
}
