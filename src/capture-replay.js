import { createHash } from 'node:crypto';
import { canonical } from './report-digest.js';
import { createReadStream, writeSync } from 'node:fs';
import { link, open, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { captureHeader, legacyMarkets, markets, normalize, venues } from './market-data.js';
import { PaperSession, sessionDigest, settings } from './paper-session.js';

export async function replayCapture(stream, { kind = 'recorded', onReceipt, gate } = {}) {
  if (!['recorded', 'synthetic'].includes(kind)) throw new Error('Invalid data kind');
  const input = createHash('sha256');
  const digest = sessionDigest();
  let header;
  function record(value) { digest.add(value); onReceipt?.(value); }
  let sessions = [];
  const lookup = new Map();
  const controls = new Set();
  let firstMs, lastMs, nextTick, rows = 0, lineNumber = 0;
  async function* bytes() {
    for await (const chunk of stream) {
      input.update(chunk);
      yield chunk;
    }
  }
  const reader = createInterface({ input: Readable.from(bytes()), crlfDelay: Infinity });
  try {
    for await (const line of reader) {
      lineNumber++;
      try {
        const packet = JSON.parse(line);
        if (lineNumber === 1) {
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
          sessions = Object.keys(registry).map(m => new PaperSession(m, settings, record, gate));
          for (const session of sessions) lookup.set(session.market, session);
          if (declared) continue;
        }
        rows++;
        const quote = normalize(packet);
        const { recv } = packet;
        if (lastMs !== undefined && (recv < lastMs || recv - lastMs > 60000)) {
          throw new Error('Receipt clock reversed or capture interrupted; split the session');
        }
        if (firstMs === undefined) {
          firstMs = recv;
          nextTick = Math.ceil(recv / settings.gridMs) * settings.gridMs;
        }
        // Equal-millisecond packets cannot establish order relative to a timer firing in that millisecond.
        while (nextTick <= recv) {
          for (const s of sessions) s.tick(nextTick);
          nextTick += settings.gridMs;
        }
        lastMs = recv;
        if (quote.control) {
          if (controls.has(quote.venue) || (quote.control === 'connected' && sessions.some(s => s.books.Arcus))) {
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
        }
      } catch (error) {
        throw new Error('Packet at line ' + lineNumber + ': ' + error.message, { cause: error });
      }
    }
  } finally { reader.close(); }
  if (rows === 0 || !sessions.some(s => venues.some(v => s.stats.quotes[v]))) throw new Error('Capture contains no market quotes');
  return { ...header, rows, firstMs, lastMs, inputSha256: input.digest('hex'), journalSha256: digest.finish(),
    results: Object.fromEntries(sessions.map(s => [s.market, s.report()])) };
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
