import { sha256 } from './report-digest.js';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { replayCapture } from './capture-replay.js';
import { accountIdPattern, mirror, readHedera, treasuryDecision } from './sponsors/hedera.js';
import { readUniswap } from './sponsors/uniswap.js';
import { discover } from './sponsors/ens.js';
import { sessionPolicy } from './session-policy.js';
import { observe } from './sponsors/evm.js';

export function commitment(report) {
  return { schema: 'perpwake.hcs/1', sha256: sha256(report) };
}

export async function observations(marketIds, { accountId, ensName, hedera = readHedera, uniswap = readUniswap, ens = discover } = {}) {
  const [network, liquidity, identity] = await Promise.all([
    observe(() => hedera(accountId)), uniswap(marketIds), observe(() => ens(ensName)),
  ]);
  return { hedera: network, uniswap: liquidity, ens: identity };
}

export async function buildReport(replay, options = {}) {
  const marketIds = Object.keys(replay.results);
  const evidence = options.evidence ?? await observations(marketIds, options);
  const { hedera: network, uniswap: liquidity, ens: identity } = evidence;
  const generatedAtMs = (options.clock ?? Date.now)();
  const treasury = treasuryDecision(network, generatedAtMs);
  const markets = Object.fromEntries(marketIds.map(market => {
    const { proposed, entryFills, closedTrips, openQty, netFlatUsd, feesPaidUsd, reasons } = replay.results[market];
    const ref = liquidity[market];
    const age = ref.status === 'ok' ? generatedAtMs - ref.block.timeMs : null;
    const liquidityAssessment = age !== null && (age < 0 || age > 120000) ? 'STALE_REFERENCE'
      : ref.status === 'ok' ? ref.assessment : ref.reason;
    return [market, { paper: { proposed, entryFills, closedTrips, openQty, netFlatUsd, feesPaidUsd, reasons }, liquidityAssessment }];
  }));
  const report = { schema: 'perpwake.agent-session/1', generatedAtMs,
    replay: { schema: replay.schema, kind: replay.kind, firstMs: replay.firstMs, lastMs: replay.lastMs,
      rows: replay.rows, inputSha256: replay.inputSha256, journalSha256: replay.journalSha256 },
    appliedPolicy: replay.gate ?? null, markets, hedera: network, treasury, uniswap: liquidity, ens: identity,
    anchor: { status: 'LOCAL_ONLY', publicationDecision: !options.retrospective && treasury.publishBudgetReady && replay.kind === 'recorded'
      ? 'READY_FOR_OPERATOR_REVIEW' : 'HOLD' } };
  if (options.retrospective) report.mode = 'RETROSPECTIVE';
  return { report, commitment: commitment(report) };
}

// Mirror Node verifies one unchunked digest from an independently expected payer and topic.
export function verifyMessage(envelope, message, { topic, sequence, payer }) {
  const expected = commitment(envelope.report);
  if (envelope.report?.schema !== 'perpwake.agent-session/1' ||
      envelope.commitment?.schema !== expected.schema || envelope.commitment?.sha256 !== expected.sha256) throw new Error('REPORT_DIGEST_MISMATCH');
  if (!accountIdPattern.test(topic) || !accountIdPattern.test(payer) || !Number.isSafeInteger(sequence) || sequence < 1 ||
      message.topic_id !== topic || message.sequence_number !== sequence || message.payer_account_id !== payer ||
      !/^\d+\.\d{9}$/.test(message.consensus_timestamp) || (message.chunk_info && message.chunk_info.total !== 1)) {
    throw new Error('UNEXPECTED_CONSENSUS_MESSAGE');
  }
  const actual = Buffer.from(message.message, 'base64').toString('utf8');
  if (actual !== JSON.stringify(expected)) throw new Error('ANCHOR_PAYLOAD_MISMATCH');
  return { status: 'VERIFIED_TESTNET', topic, sequence, payer, consensusTimestamp: message.consensus_timestamp, sha256: expected.sha256 };
}

export async function sessionFromFile(file, options = {}) {
  return buildReport(await replayCapture(createReadStream(file), { kind: options.kind ?? 'recorded', gate: options.gate }), options);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [cmd, ...args] = process.argv.slice(2);
    let result;
    if (cmd === 'run' && args.length === 1) {
      result = await sessionFromFile(args[0], { accountId: process.env.HEDERA_ACCOUNT_ID, ensName: process.env.ENS_NAME, retrospective: true });
    } else if (cmd === 'recheck' && args.length === 2) {
      const envelope = JSON.parse(await readFile(args[1], 'utf8'));
      const { report } = envelope;
      if (sha256(commitment(report)) !== sha256(envelope.commitment)) throw new Error('REPORT_DIGEST_MISMATCH');
      const evidence = { hedera: report.hedera, uniswap: report.uniswap, ens: report.ens };
      const gate = report.appliedPolicy;
      if (gate) {
        const computed = sessionPolicy(evidence, gate.observedAtMs);
        if (sha256(gate) !== sha256(computed)) throw new Error('POLICY_MISMATCH');
      }
      const replay = await replayCapture(createReadStream(args[0]), { kind: report.replay.kind, gate });
      const rebuilt = await buildReport(replay, { evidence, clock: () => report.generatedAtMs, retrospective: report.mode === 'RETROSPECTIVE' });
      if (rebuilt.commitment.sha256 !== envelope.commitment.sha256) throw new Error('REPLAY_MISMATCH');
      result = { status: 'REPRODUCED', inputSha256: replay.inputSha256, journalSha256: replay.journalSha256 };
    } else if (cmd === 'discover' && args.length === 1) {
      result = await discover(args[0]);
    } else if (cmd === 'verify' && args.length === 4) {
      const [file, topic, seq, payer] = args;
      if (!accountIdPattern.test(topic) || !accountIdPattern.test(payer) || !/^[1-9]\d*$/.test(seq) || !Number.isSafeInteger(Number(seq))) {
        throw new Error('Invalid testnet topic, sequence or payer');
      }
      const response = await fetch(mirror + '/topics/' + topic + '/messages/' + seq, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('CONSENSUS_MESSAGE_UNAVAILABLE');
      result = verifyMessage(JSON.parse(await readFile(file, 'utf8')), await response.json(), { topic, sequence: Number(seq), payer });
    } else {
      throw new Error('Usage: agent-session.js run <recorded-capture> | recheck <capture> <report.json> | discover <name.eth> | verify <report.json> <topic-id> <sequence> <expected-payer-id>');
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.shortMessage ? 'Network read failed' : error.message);
    process.exitCode = 1;
  }
}
