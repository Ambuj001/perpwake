import {coinBases} from "./arb-markets.js";
// Public top-of-book feeds only. These identifiers are explicit instrument mappings.
export const legacyMarkets = Object.freeze({
  'NVDA-USD': { symbol: 'NVDAUSDT', takerFeeBps: 2.25, minQty: 0.01, sizeStep: 0.01 },
  'ETH-USD': { symbol: 'ETHUSDT', takerFeeBps: 4.5, minQty: 0.001, sizeStep: 0.001 },
});
// The December 4 registry uses coarse paper lots and explicit inventory caps for low-price assets.
export const markets = Object.freeze({
  ...legacyMarkets,
  'BTC-USD': { symbol: 'BTCUSDT', takerFeeBps: 4.5, minQty: 0.0001, sizeStep: 0.0001 },
  'SOL-USD': { symbol: 'SOLUSDT', takerFeeBps: 4.5, minQty: 0.01, sizeStep: 0.01, maxPositionQty: 10 },
  'XRP-USD': { symbol: 'XRPUSDT', takerFeeBps: 4.5, minQty: 1, sizeStep: 1, maxPositionQty: 1000 },
  'DOGE-USD': { symbol: 'DOGEUSDT', takerFeeBps: 4.5, minQty: 1, sizeStep: 1, maxPositionQty: 10000 },
});
export const captureHeader = { schema: 'perpwake.capture/2', markets: Object.keys(markets) };
export const venues = ['Arcus', 'Binance', 'Bybit'];
export const terminalSymbols = Object.freeze({
  ...Object.fromEntries(Object.entries(markets).map(([market, config]) => [market, config.symbol])),
  'AMD-USD':'AMDUSDT', 'ANT-USD':'ANTUSDT', 'NEAR-USD':'NEARUSDT',
  'RKLB-USD':'RKLBUSDT', 'SKHY-USD':'SKHYUSDT',
});
export const bybitSymbol = market => market === "AMD-USD" ? "AMDSTOCKUSDT" : scannerSymbols[market];
export const scannerSymbols=Object.freeze({...Object.fromEntries(coinBases.map(b=>[b+"-USD",b+"USDT"])),...terminalSymbols});
const bySymbol = new Map([...Object.entries(markets).map(([market, spec]) => [spec.symbol, market]),
  ...Object.entries(scannerSymbols).map(([market,symbol])=>[symbol,market])]);

function decimal(value) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
}

export function normalize({ v: venue, recv: receivedAtMs, msg }, {terminal = false, listedArcusMarket = null} = {}) {
  if (!venues.includes(venue) || !msg || !Number.isSafeInteger(receivedAtMs) || receivedAtMs < 0) {
    throw new Error('Invalid recorder envelope');
  }
  let market, eventUs, sequence, bid, ask, bidSize, askSize;
  if (venue === 'Arcus') {
    if (msg.type === 'connected') return { control: 'connected', venue };
    if (msg.channel !== 'bbo' || !['subscribed', 'channel_data'].includes(msg.type)) {
      throw new Error('Unexpected Arcus message');
    }
    market = msg.id;
    const c = msg.contents;
    eventUs = c?.timestamp;
    sequence = c?.lastSequenceId;
    [bid, bidSize] = [c?.bestBid?.price, c?.bestBid?.size];
    [ask, askSize] = [c?.bestAsk?.price, c?.bestAsk?.size];
  } else if (venue === 'Binance') {
    const c = msg.data;
    if (c?.e !== 'bookTicker' || msg.stream !== c.s?.toLowerCase() + '@bookTicker') {
      throw new Error('Unexpected Binance stream');
    }
    market = bySymbol.get(c.s);
    eventUs = Number.isSafeInteger(c.T) ? c.T * 1000 : NaN;
    sequence = c.u;
    [bid, bidSize, ask, askSize] = [c.b, c.B, c.a, c.A];
  } else {
    if (msg.op === 'subscribe' && msg.success === true) return { control: 'subscribed', venue };
    const c = msg.data;
    if (msg.type !== 'snapshot' || msg.topic !== 'orderbook.1.' + c?.s) {
      throw new Error('Expected a Bybit level-one snapshot');
    }
    market = terminal && c.s === 'AMDSTOCKUSDT' ? 'AMD-USD' : bySymbol.get(c.s);
    if (terminal && market === 'AMD-USD' && c.s !== bybitSymbol(market)) throw new Error('Unexpected AMD contract');
    eventUs = Number.isSafeInteger(msg.cts) ? msg.cts * 1000 : NaN;
    sequence = c.u;
    [bid, bidSize] = c.b?.[0] ?? [];
    [ask, askSize] = c.a?.[0] ?? [];
  }
  if (!Object.hasOwn(markets, market) && !(terminal && (Object.hasOwn(scannerSymbols, market) || (venue === 'Arcus' && market && market === listedArcusMarket)))) throw new Error('Unmapped instrument');
  if (!Number.isSafeInteger(sequence) || sequence < 0 || !Number.isSafeInteger(eventUs) || eventUs < 0) {
    throw new Error('Invalid venue time or update ID');
  }
  [bid, bidSize, ask, askSize] = [bid, bidSize, ask, askSize].map(decimal);
  const valid = [bid, ask, bidSize, askSize].every(value => Number.isFinite(value) && value > 0) && bid <= ask;
  return { market, venue, receivedAtMs, eventUs, sequence, bid, ask, bidSize, askSize, valid };
}

export function fresh(quote, atMs, config) {
  return quote?.valid === true && quote.receivedAtMs <= atMs &&
    atMs - quote.receivedAtMs <= config.maxQuoteAgeMs && quote.eventUs <= atMs * 1000 &&
    atMs * 1000 - quote.eventUs <= config.maxEventAgeMs * 1000;
}
