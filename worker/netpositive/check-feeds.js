// Run on the candidate host before starting a worker. Uses public market data.
import { openMarket } from "../../src/terminal-feed.js";

const markets = ["Arcus", "Binance", "Bybit"];
const latest = new Map();
const counts = Object.fromEntries(markets.map(name => [name, 0]));
let simultaneous = 0;
const close = openMarket("ANT-USD", quote => {
  const now = Date.now();
  latest.set(quote.venue, quote);
  if (quote.valid) counts[quote.venue]++;
  if (markets.every(name => {
    const q = latest.get(name);
    return q?.valid && now - q.receivedAtMs <= 500 &&
      now >= q.eventUs / 1000 && now - q.eventUs / 1000 <= 500;
  })) simultaneous++;
}, venue => latest.delete(venue));
setTimeout(() => {
  close();
  console.log(JSON.stringify({ market: "ANT-USD", seconds: 30, validQuotes: counts,
    simultaneousFreshUpdates: simultaneous }, null, 2));
  if (!simultaneous) process.exitCode = 1;
}, 30000);
