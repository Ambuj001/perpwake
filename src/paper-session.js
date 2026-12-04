import { createHash } from 'node:crypto';
import { decide } from './decision.js';
import { fresh, markets, venues } from './market-data.js';

// All prices, fees and stake sizes below are research assumptions for the archived session.
export const settings = Object.freeze({
  gridMs: 100, latencyMs: 100, holdingMs: 2000, maxQuoteAgeMs: 200, maxEventAgeMs: 500,
  basisIntervalMs: 1000, minBasisSamples: 10, maxBasisAgeMs: 30000, minNetEdgeBps: 1,
  uncertaintyBps: 2, maxOrderUsd: 250, minOrderUsd: 5, maxPositionQty: 1,
});

function median(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}
const midpoint = q => (q.bid + q.ask) / 2;
const increment = (map, key) => { map[key] = (map[key] ?? 0) + 1; };

export class PaperSession {
  constructor(market, config, record, gate, onTickQuality) {
    this.onTickQuality = onTickQuality;
    this.gate = gate;
    this.market = market;
    this.config = config;
    this.policy = { ...config, ...markets[market] };
    this.record = record;
    this.books = {};
    this.basis = [];
    this.pending = null;
    this.position = null;
    this.blocked = false;
    this.stats = {
      quotes: { Arcus: 0, Binance: 0, Bybit: 0 }, duplicates: 0, invalidBooks: 0,
      ticks: 0, reasons: {}, unavailableTicks: { Arcus: 0, Binance: 0, Bybit: 0 }, proposed: 0, missedEntries: 0, entryFills: 0, partialEntries: 0,
      exitFills: 0, closedTrips: 0, unpricedExits: 0, partialExits: 0,
      grossClosedUsd: 0, feesPaidUsd: 0, entryNotionalUsd: 0,
    };
  }

  update(quote) {
    const previous = this.books[quote.venue];
    if (previous && quote.sequence < previous.sequence) throw new Error('Sequence regressed; split the session');
    if (previous && quote.sequence === previous.sequence) {
      if (['bid', 'ask', 'bidSize', 'askSize'].some(k => !Object.is(previous[k], quote[k]))) {
        throw new Error('Conflicting book at duplicate update ID');
      }
      this.stats.duplicates++;
      return;
    }
    this.stats.quotes[quote.venue]++;
    if (!quote.valid) this.stats.invalidBooks++;
    this.books[quote.venue] = quote;
  }

  fillEntry(atMs, book) {
    const p = this.pending;
    this.pending = null;
    const buy = p.side === 'BUY';
    const price = buy ? book?.ask : book?.bid;
    if (!fresh(book, atMs, this.config) || (buy ? price > p.limitPrice : price < p.limitPrice)) {
      this.stats.missedEntries++;
      return { type: 'ENTRY_MISSED', side: p.side };
    }
    const { sizeStep, takerFeeBps } = this.policy;
    const size = buy ? book.askSize : book.bidSize;
    const lots = Math.min(p.lots, Math.floor(size / sizeStep + 1e-10));
    if (lots < 1) {
      this.stats.missedEntries++;
      return { type: 'ENTRY_MISSED', side: p.side };
    }
    const qty = lots * sizeStep;
    this.position = { side: p.side, lots, entry: price, exitAt: atMs + this.config.holdingMs + this.config.latencyMs };
    this.stats.entryFills++;
    if (lots < p.lots) this.stats.partialEntries++;
    this.stats.entryNotionalUsd += qty * price;
    this.stats.feesPaidUsd += qty * price * takerFeeBps / 10000;
    return { type: 'ENTRY_FILL', side: p.side, price, qty };
  }

  fillExit(atMs, book) {
    const p = this.position;
    const { sizeStep, takerFeeBps } = this.policy;
    const long = p.side === 'BUY';
    const available = fresh(book, atMs, this.config) ? (long ? book.bidSize : book.askSize) : 0;
    const lots = Math.min(p.lots, Math.floor(available / sizeStep + 1e-10));
    if (!lots) {
      this.blocked = true;
      this.stats.unpricedExits++;
      return { type: 'EXIT_UNPRICED', remainingQty: p.lots * sizeStep };
    }
    const price = long ? book.bid : book.ask;
    const qty = lots * sizeStep;
    this.stats.grossClosedUsd += (long ? 1 : -1) * qty * (price - p.entry);
    this.stats.feesPaidUsd += qty * price * takerFeeBps / 10000;
    this.stats.exitFills++;
    p.lots -= lots;
    if (p.lots === 0) {
      this.position = null;
      this.stats.closedTrips++;
    } else {
      this.blocked = true;
      this.stats.partialExits++;
    }
    return { type: 'EXIT_FILL', price, qty, remainingQty: p.lots * sizeStep };
  }

  tick(atMs) {
    const c = this.config;
    const { Arcus: arcus, Binance: reference, Bybit: confirmation } = this.books;
    const unavailable = venues.filter(v => !fresh(this.books[v], atMs, c));
    for (const venue of unavailable) this.stats.unavailableTicks[venue]++;
    const allFresh = unavailable.length === 0;
    this.onTickQuality?.(this.market, allFresh);
    this.basis = this.basis.filter(s => atMs - s.atMs <= c.maxBasisAgeMs);
    this.stats.ticks++;
    let result;
    if (this.blocked) result = { reason: 'UNRESOLVED_POSITION' };
    else if (this.pending && atMs >= this.pending.due) result = this.fillEntry(atMs, arcus);
    else if (this.position && atMs >= this.position.exitAt) result = this.fillExit(atMs, arcus);
    else if (this.position || this.pending) result = { reason: 'ORDER_OR_POSITION_ACTIVE' };
    else if (this.gate && atMs < this.gate.observedAtMs) result = { reason: 'SUPERVISOR_NOT_OBSERVED' };
    else if (this.gate && !this.gate.markets[this.market]?.allow) result = { reason: 'SUPERVISOR_HOLD',
      detail: this.gate.markets[this.market]?.reason ?? 'MARKET_UNCOVERED' };
    else if (this.gate && atMs >= this.gate.markets[this.market].validUntilMs) result = { reason: 'SUPERVISOR_EXPIRED' };
    else if (!allFresh) result = { reason: 'MISSING_OR_STALE_BOOK', unavailable };
    else if (this.basis.length < c.minBasisSamples) result = { reason: 'BASIS_WARMUP' };
    else {
      const basis = {
        offsetUsd: median(this.basis.map(s => s.primary)),
        confirmationOffsetUsd: median(this.basis.map(s => s.secondary)),
        measuredAtMs: this.basis.at(-1).atMs,
      };
      const decision = decide({ atMs, market: this.market, positionQty: 0, arcus, reference, confirmation, basis }, this.policy);
      result = { ...decision, basis };
      if (decision.action === 'OPEN') {
        const lots = Math.round(decision.qty / this.policy.sizeStep);
        this.pending = { due: atMs + c.latencyMs, side: decision.side, lots, limitPrice: decision.limitPrice };
        this.stats.proposed++;
      }
    }
    increment(this.stats.reasons, result.type ?? result.reason);
    this.record({ market: this.market, atMs, bookIds: venues.map(v => this.books[v]?.sequence ?? null), result });
    // Sample after evaluating this tick, so the current residual cannot train its own baseline.
    if (allFresh && (!this.basis.length || atMs - this.basis.at(-1).atMs >= c.basisIntervalMs)) {
      this.basis.push({ atMs, primary: midpoint(arcus) - midpoint(reference), secondary: midpoint(arcus) - midpoint(confirmation) });
    }
  }

  report() {
    const p = this.position;
    const s = this.stats;
    return { ...s, pendingAtEnd: Boolean(this.pending), openQty: p ? (p.side === 'BUY' ? 1 : -1) * p.lots * this.policy.sizeStep : 0,
      netFlatUsd: p ? null : s.grossClosedUsd - s.feesPaidUsd,
      netBpsOnEntryNotional: p || !s.entryNotionalUsd ? null : 10000 * (s.grossClosedUsd - s.feesPaidUsd) / s.entryNotionalUsd };
  }
}

export function sessionDigest() {
  const hash = createHash('sha256');
  return { add(value) { hash.update(JSON.stringify(value) + '\n'); }, finish() { return hash.digest('hex'); } };
}
