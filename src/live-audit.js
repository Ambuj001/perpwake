import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildReport, commitment } from './agent-session.js';
import { replayCapture } from './capture-replay.js';
import { markets, venues } from './market-data.js';
import { sha256 } from './report-digest.js';
import { sessionPolicy } from './session-policy.js';

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function totals(replay) {
  return Object.fromEntries(Object.entries(replay.results).map(([market, s]) => [market, {
    ticks: s.ticks, quotes: s.quotes, unavailableTicks: s.unavailableTicks, reasons: s.reasons,
    proposed: s.proposed, entryFills: s.entryFills, closedTrips: s.closedTrips, openQty: s.openQty,
    pendingAtEnd: s.pendingAtEnd, feesPaidUsd: s.feesPaidUsd, netFlatUsd: s.netFlatUsd,
  }]));
}

export async function auditSession(dir, envelope) {
  const { evidence, gate } = JSON.parse(await readFile(join(dir, 'preflight.json'), 'utf8'));
  const { report } = envelope;
  if (report?.schema !== 'perpwake.agent-session/1' || report.replay.kind !== 'recorded' ||
      sha256(envelope.commitment) !== sha256(commitment(report))) throw new Error('REPORT_DIGEST_MISMATCH');
  const computed = sessionPolicy(evidence, gate.observedAtMs);
  if (!Number.isSafeInteger(gate.observedAtMs) || sha256(gate) !== sha256(computed) ||
      sha256(gate) !== sha256(report.appliedPolicy)) throw new Error('PREFLIGHT_MISMATCH');
  const raw = join(dir, 'capture.ndjson');
  const replay = await replayCapture(createReadStream(raw), { gate });
  if (replay.schema !== 'perpwake.session/2') throw new Error('UNEXPECTED_MARKET_COVERAGE');
  if (gate.observedAtMs > replay.firstMs || !Number.isSafeInteger(report.generatedAtMs) ||
      report.generatedAtMs < replay.lastMs) throw new Error('SESSION_TIME_MISMATCH');
  const rebuilt = await buildReport(replay, { evidence, clock: () => report.generatedAtMs });
  if (rebuilt.commitment.sha256 !== envelope.commitment.sha256) throw new Error('REPLAY_MISMATCH');
  if (await hashFile(join(dir, 'journal.ndjson')) !== replay.journalSha256) throw new Error('LIVE_JOURNAL_MISMATCH');

  const quality = Object.fromEntries(Object.keys(markets).map(m => [m, {
    allThreeFreshTicks: 0, validPackets: Object.fromEntries(venues.map(v => [v, 0])),
  }]));
  const control = await replayCapture(createReadStream(raw), {
    onQuote(q) { if (q.valid) quality[q.market].validPackets[q.venue]++; },
    onTickQuality(market, allFresh) { if (allFresh) quality[market].allThreeFreshTicks++; },
  });
  if (Object.values(quality).some(m => Object.values(m.validPackets).includes(0))) throw new Error('UNEXPECTED_MARKET_COVERAGE');
  if (control.inputSha256 !== replay.inputSha256) throw new Error('CONTROL_INPUT_MISMATCH');
  return {
    schema: 'perpwake.live-audit/1', status: 'JOURNAL_REPRODUCED', execution: 'PAPER',
    firstMs: replay.firstMs, lastMs: replay.lastMs, packets: replay.rows, preflightAtMs: gate.observedAtMs,
    reportSha256: envelope.commitment.sha256, inputSha256: replay.inputSha256, liveJournalSha256: replay.journalSha256,
    quality, sponsored: totals(replay), control: { journalSha256: control.journalSha256, markets: totals(control) },
  };
}

export async function verifySavedAudit(dir, envelope) {
  const saved = JSON.parse(await readFile(join(dir, 'audit.json'), 'utf8'));
  const checked = await auditSession(dir, envelope);
  if (sha256(saved) !== sha256(checked)) throw new Error('SAVED_AUDIT_MISMATCH');
  return checked;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [dir] = process.argv.slice(2);
    if (process.argv.length !== 3) throw new Error('Usage: npm run agent:audit -- <session-directory>');
    const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'));
    const checked = await verifySavedAudit(dir, report);
    console.log(JSON.stringify(checked, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
