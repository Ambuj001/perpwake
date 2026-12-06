import { executableMarket } from "./mainnet-orders.js";

export const testnetVenues = Object.freeze(["hyperliquid", "paradex"]);
export const testnetBases = Object.freeze(["BTC", "ETH"]);
const names = { hyperliquid: "Hyperliquid", paradex: "Paradex" };
const clients = new Map();

async function publicTestnet(id) {
  if (!clients.has(id)) {
    const client = import("ccxt").then(async ({ default: ccxt }) => {
      const exchange = new ccxt[id]({ enableRateLimit: true, timeout: 5000 });
      exchange.setSandboxMode(true);
      await exchange.loadMarkets();
      return exchange;
    });
    clients.set(id, client);
    client.catch(() => clients.delete(id));
  }
  return clients.get(id);
}

export function testnetInstrumentFeed(base) {
  const books = new Map(), fees = new Map();
  let stopped = false, timer;
  const feed = {
    books,
    // These are test-dollar accounting denominations. No mainnet FX is ingested.
    get fx() {
      const time = Date.now();
      return Object.fromEntries(["USD/USDT", "USDC/USDT"].map(pair =>
        [pair, { bid: 1, ask: 1, bidSize: 1, askSize: 1, time, received: time }],
      ));
    },
    setFee(name, fee) {
      fees.set(name, fee);
      const book = books.get(name);
      if (book) book.fee = fee;
    },
  };
  async function poll() {
    await Promise.allSettled(testnetVenues.map(async id => {
      const name = names[id];
      try {
        const client = await publicTestnet(id);
        const market = executableMarket(client, base);
        if (!market) return;
        const book = await client.fetchOrderBook(market.symbol);
        const [bid, bidSize] = book.bids[0] ?? [];
        const [ask, askSize] = book.asks[0] ?? [];
        const received = Date.now();
        if (stopped) return;
        if (![bid, ask, bidSize, askSize, book.timestamp].every(n => Number.isFinite(n) && n > 0) ||
            book.timestamp > received || ask < bid) {
          books.delete(name);
          return;
        }
        books.set(name, {
          venue: name, kind: "dex", base, currency: market.quote,
          bid, ask, bidSize, askSize, time: book.timestamp, received, fee: fees.get(name) ?? 6,
        });
      } catch {
        books.delete(name);
      }
    }));
    if (!stopped) timer = setTimeout(poll, 800);
  }
  if (!testnetBases.includes(base)) throw Error("Unsupported Relay testnet market.");
  void poll();
  return { feed, close() { stopped = true; clearTimeout(timer); } };
}
