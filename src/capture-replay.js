import { createHash } from 'node:crypto';
import { canonical } from './report-digest.js';
import { createReadStream, writeSync } from 'node:fs';
import { link, open, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { captureHeader, legacyMarkets, markets, normalize, venues } from './market-data.js';
import { PaperSession, sessionDigest, settings } from './paper-session.js';

// A live packet and its archived copy go through the same event-clock state machine.
export function captureSession({ kind = 'recorded', onReceipt, gate, onQuote, onTickQuality } = {}) {
  if (!['recorded', 'synthetic'].includes(kind)) throw new Error('Invalid data kind');
  const digest = sessionDigest();
  const lookup = new Map();
  const controls = new Set();
  let header, firstMs, lastMs, nextTick, rows = 0;
  function record(value) { digest.add(value); onReceipt?.(value); }

  function accept(packet, normalizedQuote) {
    if (!header) {
      const declared = packet?.schema !== undefined;
      if (declared && (packet.schema !== captureHeader.schema ||
          JSON.stringify(packet.markets) !== JSON.stringify(captureHeader.markets))) {
        throw new Error('Unsupported capture header or instrument list');
      }
      const registry = declared ? markets : legacyMarkets;
      header = { schema: declared ? 'perpwake.session/2' : 'perpwake.session/1',
        kind, settings, markets: registry, venueOrder: venues };
      if (gate) header.gate = canonical(gate);
      record(header);
      for (const market of Object.keys(registry)) lookup.set(market, new PaperSession(market, settings, record, gate, onTickQuality));
      if (declared) return;
    }
    const quote = normalizedQuote ?? normalize(packet);
    const { recv } = packet;
    if (lastMs !== undefined && (recv < lastMs || recv - lastMs > 60000)) {
      throw new Error('Receipt clock reversed or capture interrupted; split the session');
    }
    if (firstMs === undefined) {
      firstMs = recv;
      nextTick = Math.ceil(recv / settings.gridMs) * settings.gridMs;
    }
    // Process each due tick before applying the packet that advanced the clock.
    while (nextTick <= recv) {
      for (const session of lookup.values()) session.tick(nextTick);
      nextTick += settings.gridMs;
    }
    rows++;
    lastMs = recv;
    if (quote.control) {
      if (controls.has(quote.venue) || (quote.control === 'connected' && [...lookup.values()].some(s => s.books.Arcus))) {
        throw new Error('Repeated connection boundary; split the session');
      }
      controls.add(quote.venue);
    } else {
      const session = lookup.get(quote.market);
      if (!session) throw new Error('Market outside declared capture profile');
      if (packet.msg.type === 'subscribed' && session.books[quote.venue]) {
        throw new Error('Repeated Arcus snapshot; split the session');
      }
      session.update(quote);
      onQuote?.(quote);
    }
  }

  function finish(inputSha256) {
    const sessions = [...lookup.values()];
    if (rows === 0 || !sessions.some(s => venues.some(v => s.stats.quotes[v]))) throw new Error('Capture contains no market quotes');
    return { ...header, rows, firstMs, lastMs, inputSha256, journalSha256: digest.finish(),
      results: Object.fromEntries(sessions.map(s => [s.market, s.report()])) };
  }
  return { accept, finish };
}

export async function replayCapture(stream, options = {}) {
  const session = captureSession(options);
  const input = createHash('sha256');
  async function* bytes() {
    for await (const chunk of stream) {
      input.update(chunk);
      yield chunk;
    }
  }
  const reader = createInterface({ input: Readable.from(bytes()), crlfDelay: Infinity });
  let lineNumber = 0;
  try {
    for await (const line of reader) {
      lineNumber++;
      try { session.accept(JSON.parse(line)); }
      catch (error) { throw new Error('Packet at line ' + lineNumber + ': ' + error.message, { cause: error }); }
    }
  } finally { reader.close(); }
  return session.finish(input.digest('hex'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let handle, temp;
  try {
    const args = process.argv.slice(2);
    const synthetic = args[0] === '--synthetic';
    if (synthetic) args.shift();
    if (args.length < 1 || args.length > 2) throw new Error('Usage: node src/capture-replay.js [--synthetic] <capture.ndjson> [new-journal.ndjson]');
    const [source, output] = args;
    if (output) {
      temp = output + '.' + process.pid + '.partial';
      handle = await open(temp, 'wx', 0o600);
    }
    const summary = await replayCapture(source === '-' ? process.stdin : createReadStream(source), { kind: synthetic ? 'synthetic' : 'recorded',
      onReceipt: handle ? value => writeSync(handle.fd, JSON.stringify(value) + '\n') : undefined });
    if (handle) {
      await handle.sync();
      await handle.close();
      await link(temp, output);
    }
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
      await unlink(temp).catch(() => {});
    }
  }
}
