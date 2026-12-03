// One bounded public session. A disconnect ends the capture instead of silently joining two books.
import { closeSync, fsyncSync, linkSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { captureHeader, markets, normalize } from './market-data.js';

const [target, secondsText] = process.argv.slice(2);
const seconds = Number(secondsText);
if (process.argv.length !== 4 || !target || !Number.isInteger(seconds) || seconds < 5 || seconds > 86400) {
  console.error('Usage: node src/record.js <new-capture.ndjson> <seconds: 5..86400>');
  process.exit(1);
}
const arcus = Object.keys(markets);
const symbols = Object.values(markets).map(m => m.symbol);
const feeds = [
  ['Arcus', 'wss://api.arcus.xyz/v1/ws', arcus.map(id => ({ type: 'subscribe', channel: 'bbo', id }))],
  ['Binance', 'wss://fstream.binance.com/public/stream?streams=' + symbols.map(s => s.toLowerCase() + '@bookTicker').join('/'), []],
  ['Bybit', 'wss://stream.bybit.com/v5/public/linear', [{ op: 'subscribe', args: symbols.map(s => 'orderbook.1.' + s) }]],
];

const partial = target + '.' + process.pid + '.partial';
const fd = openSync(partial, 'wx', 0o600);
writeSync(fd, JSON.stringify(captureHeader) + '\n');
const sockets = [];
const seen = new Set();
const required = new Set(feeds.flatMap(([venue]) => arcus.map(s => venue + '/' + s)));
let done = false;
let lastMs = 0;
function finish(reason) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  for (const socket of sockets) socket.close();
  try {
    fsyncSync(fd);
    closeSync(fd);
    if (reason) throw new Error(reason);
    if ([...required].some(s => !seen.has(s))) throw new Error('Missing market feeds: ' + [...required].filter(s => !seen.has(s)).join(', '));
    linkSync(partial, target);
    unlinkSync(partial);
    console.log('Recorded ' + seconds + ' seconds to ' + target);
  } catch (error) {
    console.error(error.message + '. Incomplete or unpublished file: ' + partial);
    process.exitCode = 1;
  }
}
const timer = setTimeout(() => finish(), seconds * 1000);
for (const [v, url, subscriptions] of feeds) {
  const socket = new WebSocket(url);
  sockets.push(socket);
  socket.addEventListener('open', () => subscriptions.forEach(s => socket.send(JSON.stringify(s))));
  socket.addEventListener('message', e => {
    if (done) return;
    try {
      const recv = Date.now();
      if (recv < lastMs) throw new Error('Recorder clock regressed');
      lastMs = recv;
      const msg = JSON.parse(e.data);
      if (msg.type === 'error' || msg.success === false) throw new Error('Subscription rejected by ' + v);
      writeSync(fd, JSON.stringify({ v, recv, msg }) + '\n');
      const quote = normalize({ v, recv, msg });
      if (quote.valid) seen.add(v + '/' + quote.market);
    } catch (error) { finish(error.message); }
  });
  socket.addEventListener('error', () => finish(v + ' socket error'));
  socket.addEventListener('close', () => finish(v + ' disconnected'));
}
process.once('SIGINT', () => finish('Capture interrupted'));
process.once('SIGTERM', () => finish('Capture interrupted'));
