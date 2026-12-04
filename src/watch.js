import { closeSync, fsyncSync, openSync, writeSync } from 'node:fs';
import { link, mkdir, mkdtemp, open, rename, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildReport, observations } from './agent-session.js';
import { captureSession } from './capture-replay.js';
import { auditSession } from './live-audit.js';
import { markets } from './market-data.js';
import { recordPublic } from './record.js';
import { sessionPolicy } from './session-policy.js';

async function publishJson(path, value) {
  const partial = path + '.partial';
  const handle = await open(partial, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(value, null, 2) + '\n');
    await handle.sync();
  } finally { await handle.close(); }
  await link(partial, path);
  await unlink(partial);
}

async function watchCycle(dir, seconds, signal) {
  const file = name => join(dir, name);
  const evidence = await observations(Object.keys(markets), { accountId: process.env.HEDERA_ACCOUNT_ID, ensName: process.env.ENS_NAME });
  const gate = sessionPolicy(evidence, Date.now());
  await publishJson(file('preflight.json'), { evidence, gate });
  const fd = openSync(file('journal.ndjson.partial'), 'wx', 0o600);
  let replay;
  try {
    const session = captureSession({ gate, onReceipt(receipt) {
      const line = Buffer.from(JSON.stringify(receipt) + '\n');
      for (let offset = 0; offset < line.length;) offset += writeSync(fd, line, offset, line.length - offset);
    } });
    const inputHash = await recordPublic(file('capture.ndjson'), seconds, { signal, onPacket: session.accept });
    replay = session.finish(inputHash);
    fsyncSync(fd);
  } finally { closeSync(fd); }
  await rename(file('journal.ndjson.partial'), file('journal.ndjson'));
  const envelope = await buildReport(replay, { evidence });
  const audit = await auditSession(dir, envelope);
  await publishJson(file('report.json'), envelope);
  await publishJson(file('audit.json'), audit);
  console.log('Verified', audit.packets, 'packets.', 'Treasury:', envelope.report.treasury.action, dir);
  // A new bounded session starts flat. Never roll an outstanding sponsored order or position into a flat book.
  if (Object.values(audit.sponsored).some(m => m.openQty !== 0 || m.pendingAtEnd)) throw new Error('Open paper risk at session end. Evidence saved in ' + dir);
}

const controller = new AbortController();
const abort = () => controller.abort();
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
try {
  const [output, duration, cycles] = process.argv.slice(2);
  const seconds = Number(duration), count = Number(cycles);
  if (!output || process.argv.length !== 5 || !Number.isInteger(seconds) || seconds < 5 || seconds > 90 ||
      !Number.isInteger(count) || count < 1 || count > 100) throw new Error('Usage: watch.js <output-directory> <seconds: 5..90> <cycles: 1..100>');
  await mkdir(output, { recursive: true });
  for (let i = 0; i < count; i++) {
    controller.signal.throwIfAborted();
    const dir = await mkdtemp(join(resolve(output), 'perpwake-'));
    console.log('Opening session', dir);
    await watchCycle(dir, seconds, controller.signal);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', abort);
  process.off('SIGTERM', abort);
}
