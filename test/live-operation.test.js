import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { packets } from '../examples/make-capture.js';
import { captureSession } from '../src/capture-replay.js';
import { captureHeader, markets, normalize } from '../src/market-data.js';
import { sessionPolicy } from '../src/session-policy.js';
import { buildReport } from '../src/agent-session.js';
import { auditSession } from '../src/live-audit.js';

test('live receipts arrive before capture end and an independent disk replay catches altered evidence', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'perpwake-live-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sample = packets();
  const grid = Object.entries(markets).flatMap(([id, spec]) => {
    const [a, b, by] = structuredClone(sample.slice(0, 3));
    a.msg.id = id;
    b.msg.stream = spec.symbol.toLowerCase() + '@bookTicker';
    b.msg.data.s = spec.symbol;
    by.msg.topic = 'orderbook.1.' + spec.symbol;
    by.msg.data.s = spec.symbol;
    return [a, b, by];
  });
  const rows = [captureHeader, ...grid, ...sample.slice(3)];
  const evidence = { hedera: { status: 'unavailable', reason: 'READ_FAILED' }, ens: { status: 'unconfigured' },
    uniswap: Object.fromEntries(Object.keys(markets).map(m => [m, { status: 'unavailable', reason: 'READ_FAILED' }])) };
  const gate = sessionPolicy(evidence, rows[1].recv - 1);
  const journal = [];
  const live = captureSession({ gate, onReceipt: r => journal.push(JSON.stringify(r) + '\n') });
  const bytes = rows.map(row => JSON.stringify(row) + '\n').join('');
  for (const [i, packet] of rows.entries()) {
    live.accept(packet, i ? normalize(packet) : undefined);
    if (i === rows.length - 2) assert.ok(journal.length > 10);
  }
  const liveReplay = live.finish(createHash('sha256').update(bytes).digest('hex'));
  const envelope = await buildReport(liveReplay, { evidence, clock: () => rows.at(-1).recv });
  const path = name => join(dir, name);
  const write = (name, data) => writeFile(path(name), data);
  await Promise.all([write('capture.ndjson', bytes), write('preflight.json', JSON.stringify({ evidence, gate })),
    write('journal.ndjson', journal.join(''))]);
  const audit = await auditSession(dir, envelope);
  assert.equal(audit.sponsored['NVDA-USD'].entryFills, 0);
  assert.equal(audit.control.markets['NVDA-USD'].entryFills, 1);
  assert.ok(audit.quality['NVDA-USD'].allThreeFreshTicks > 0);
  assert.equal(audit.quality['DOGE-USD'].validPackets.Bybit, 1);
  assert.equal(audit.packets, rows.length - 1);
  await write('journal.ndjson', journal.slice(0, -1).join(''));
  await assert.rejects(auditSession(dir, envelope), /LIVE_JOURNAL_MISMATCH/);
  await write('journal.ndjson', journal.join(''));
  const raw = await readFile(path('capture.ndjson'), 'utf8');
  await write('capture.ndjson', raw.replace('"recv":99', '"recv":98'));
  await assert.rejects(auditSession(dir, envelope), /REPLAY_MISMATCH/);
  await write('capture.ndjson', raw);
  await write('preflight.json', JSON.stringify({ evidence, gate: { ...gate, observedAtMs: gate.observedAtMs - 1 } }));
  await assert.rejects(auditSession(dir, envelope), /PREFLIGHT_MISMATCH/);
});
