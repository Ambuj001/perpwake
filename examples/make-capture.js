import { pathToFileURL } from 'node:url';

// Deterministic, invented NVDA books exercising the complete public packet format.
export function packets() {
  const rows = [];
  for (let n = 1; n <= 145; n++) {
    const recv = n * 100 - 1;
    const entryShock = n >= 105 && n < 108;
    const caughtUp = n >= 108;
    const arc = caughtUp ? 102 : 100;
    const ref = entryShock || caughtUp ? 102 : 100;
    rows.push({ v: 'Arcus', recv, msg: { type: n === 1 ? 'subscribed' : 'channel_data',
      channel: 'bbo', id: 'NVDA-USD', contents: { lastSequenceId: n, timestamp: recv * 1000,
        bestBid: { price: String(arc), size: '2' }, bestAsk: { price: String(arc + 0.01), size: '2' } } } });
    rows.push({ v: 'Binance', recv, msg: { stream: 'nvdausdt@bookTicker', data: {
      e: 'bookTicker', s: 'NVDAUSDT', T: recv, u: n, b: String(ref), B: '9', a: String(ref + 0.01), A: '9' } } });
    rows.push({ v: 'Bybit', recv, msg: { topic: 'orderbook.1.NVDAUSDT', type: 'snapshot', cts: recv, data: {
      s: 'NVDAUSDT', u: n, b: [[String(ref), '7']], a: [[String(ref + 0.01), '7']] } } });
  }
  return rows;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  for (const row of packets()) console.log(JSON.stringify(row));
}
