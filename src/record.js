// A disconnect terminates the session. Raw captures are published only after all feeds are observed.
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, linkSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { captureHeader, markets, normalize } from './market-data.js';

const arcus = Object.keys(markets);
const symbols = Object.values(markets).map(m => m.symbol);
const feeds = [
  ['Arcus', 'wss://api.arcus.xyz/v1/ws', arcus.map(id => ({ type: 'subscribe', channel: 'bbo', id }))],
  ['Binance', 'wss://fstream.binance.com/public/stream?streams=' + symbols.map(s => s.toLowerCase() + '@bookTicker').join('/'), []],
  ['Bybit', 'wss://stream.bybit.com/v5/public/linear', [{ op: 'subscribe', args: symbols.map(s => 'orderbook.1.' + s) }]],
];

export async function recordPublic(target, seconds, { onPacket, signal } = {}) {
  if (!target || !Number.isInteger(seconds) || seconds < 5 || seconds > 86400) throw new Error('Expected a new filename and duration of 5..86400 seconds');
  signal?.throwIfAborted();
  const partial = target + '.' + process.pid + '.partial';
  const fd = openSync(partial, 'wx', 0o600);
  const input = createHash('sha256');
  const sockets = [];
  const seen = new Set();
  const required = feeds.flatMap(([venue]) => arcus.map(s => venue + '/' + s));
  let done = false, lastMs = 0, timer, abort;
  function append(packet) {
    const bytes = Buffer.from(JSON.stringify(packet) + '\n');
    for (let offset = 0; offset < bytes.length;) offset += writeSync(fd, bytes, offset, bytes.length - offset);
    input.update(bytes);
  }
  try {
    append(captureHeader);
    onPacket?.(captureHeader);
    await new Promise((resolve, reject) => {
      function stop(error) {
        if (done) return;
        done = true;
        if (error) reject(error);
        else resolve();
      }
      abort = () => stop(new Error('Capture interrupted'));
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => stop(), seconds * 1000);
      for (const [v, url, subscriptions] of feeds) {
        const socket = new WebSocket(url);
        sockets.push(socket);
        socket.addEventListener('open', () => {
          if (!done) for (const sub of subscriptions) socket.send(JSON.stringify(sub));
        });
        socket.addEventListener('message', e => {
          if (done) return;
          try {
            const recv = Date.now();
            if (recv < lastMs) throw new Error('Recorder clock regressed');
            lastMs = recv;
            const msg = JSON.parse(e.data);
            if (msg.type === 'error' || msg.success === false) throw new Error('Subscription rejected by ' + v);
            const packet = { v, recv, msg };
            append(packet);
            const quote = normalize(packet);
            if (quote.valid) seen.add(v + '/' + quote.market);
            onPacket?.(packet, quote);
          } catch (error) { stop(error); }
        });
        socket.addEventListener('error', () => stop(new Error(v + ' socket error')));
        socket.addEventListener('close', () => stop(new Error(v + ' disconnected')));
      }
    });
    const missing = required.filter(key => !seen.has(key));
    if (missing.length) throw new Error('Missing market feeds: ' + missing.join(', '));
    fsyncSync(fd);
  } finally {
    done = true;
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
    for (const socket of sockets) socket.close();
    closeSync(fd);
  }
  linkSync(partial, target);
  unlinkSync(partial);
  return input.digest('hex');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    const [target, duration] = process.argv.slice(2);
    if (process.argv.length !== 4) throw new Error('Usage: node src/record.js <new-capture.ndjson> <seconds>');
    await recordPublic(target, Number(duration), { signal: controller.signal });
    console.log('Recorded ' + duration + ' seconds to ' + target);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}
