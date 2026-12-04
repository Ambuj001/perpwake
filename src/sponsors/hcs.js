import { AccountId, CustomFeeLimit, CustomFixedFee, Hbar, TopicId, TopicMessageSubmitTransaction, TransactionId } from '@hiero-ledger/sdk';
import { accountIdPattern, budget, mirror, readHedera, treasuryDecision } from './hedera.js';
import { commitment } from '../agent-session.js';
import { verifySavedAudit } from '../live-audit.js';
import { dirname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function unsignedAnchor(envelope, { topic, payer, observation, now = Date.now() }) {
  if (!accountIdPattern.test(topic) || !accountIdPattern.test(payer)) throw new Error('INVALID_TOPIC_OR_PAYER');
  const { report } = envelope;
  const digest = commitment(report);
  if (report?.schema !== 'perpwake.agent-session/1' || envelope.commitment?.sha256 !== digest.sha256 ||
      envelope.commitment?.schema !== digest.schema) throw new Error('REPORT_DIGEST_MISMATCH');
  if (!report.appliedPolicy || report.replay.kind !== 'recorded' || report.anchor.publicationDecision !== 'READY_FOR_OPERATOR_REVIEW' ||
      report.hedera.treasury?.accountId !== payer || observation.treasury?.accountId !== payer ||
      !treasuryDecision(observation, now).publishBudgetReady) throw new Error('PUBLICATION_NOT_AUTHORIZED_BY_POLICY');
  const payload = JSON.stringify(digest);
  const tx = new TopicMessageSubmitTransaction().setTopicId(TopicId.fromString(topic)).setMessage(payload).setMaxChunks(1)
    .setTransactionId(TransactionId.generate(AccountId.fromString(payer))).setNodeAccountIds([AccountId.fromString('0.0.3')])
    .setTransactionValidDuration(60).setMaxTransactionFee(Hbar.fromTinybars(budget.maxFee.toString()))
    .setCustomFeeLimits([new CustomFeeLimit({ accountId: payer, fees: [new CustomFixedFee().setAmount(0)] })]).freeze();
  return { status: 'UNSIGNED', network: 'testnet', payer, topic, maxFeeTinybar: String(budget.maxFee),
    payload, transactionId: tx.transactionId.toString(), bytesBase64: Buffer.from(tx.toBytes()).toString('base64') };
}

export async function prepareAnchor(file, topic, payer) {
  if (!accountIdPattern.test(topic) || !accountIdPattern.test(payer)) throw new Error('INVALID_TOPIC_OR_PAYER');
  const envelope = JSON.parse(await readFile(file, 'utf8'));
  await verifySavedAudit(dirname(file), envelope);
  const res = await fetch(mirror + '/topics/' + topic, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('TOPIC_UNAVAILABLE');
  const details = await res.json();
  if (details.topic_id !== topic || details.deleted || !Array.isArray(details.custom_fees?.fixed_fees) ||
      details.custom_fees.fixed_fees.length > 0) throw new Error('TOPIC_UNVERIFIED_OR_CHARGES_CUSTOM_FEES');
  const observation = { status: 'ok', ...await readHedera(payer) };
  return { envelope, submitKey: details.submit_key ?? null, draft: unsignedAnchor(envelope, { topic, payer, observation }) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [file, topic] = process.argv.slice(2);
    if (process.argv.length !== 4) throw new Error('Usage: HEDERA_ACCOUNT_ID=0.0.… agent:prepare-anchor <report.json> <testnet-topic-id>');
    const { draft } = await prepareAnchor(file, topic, process.env.HEDERA_ACCOUNT_ID);
    console.log(JSON.stringify(draft, null, 2));
  } catch (error) {
    console.error(error.shortMessage ? 'Network read failed' : error.message);
    process.exitCode = 1;
  }
}
