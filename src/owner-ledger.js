import { randomUUID } from 'node:crypto';
import { open, link, unlink, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TransactionId } from '@hiero-ledger/sdk';
import { inspectReceipt } from './sponsors/receipt.js';
import { blockBalanceChange } from './sponsors/balance-change.js';
import { observe } from './sponsors/evm.js';
import { verifyMessage } from './agent-session.js';
import { accountIdPattern, mirror } from './sponsors/hedera.js';

// A numbered intent is durable before sending. A slot can be claimed once across local processes.
export async function publishOnce(path, value) {
  const tmp = path + '.' + randomUUID() + '.partial';
  const handle = await open(tmp, 'wx', 0o600);
  try {
    try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
    finally { await handle.close(); }
    await link(tmp, path);
    const parent = await open(join(path, '..'), 'r');
    try { await parent.sync(); } finally { await parent.close(); }
  } finally { await unlink(tmp).catch(() => {}); }
}

export async function ownerState(root, payer) {
  if (!accountIdPattern.test(payer)) throw new Error('PUBLIC_TESTNET_ACCOUNT_REQUIRED');
  const directory = join(root, payer);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const names = await readdir(directory);
  const slots = names.filter(n => /^\d{10}\.intent\.json$/.test(n)).sort();
  const last = slots.at(-1);
  if (!last) return { directory, next: 1, pending: null };
  const number = Number(last.slice(0, 10)), receiptPath = join(directory, last.replace('.intent.', '.result.'));
  const intent = JSON.parse(await readFile(join(directory,last), 'utf8'));
  let result;
  try { result = JSON.parse(await readFile(receiptPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return { directory, next: number + 1, pending: result ? null : intent, result, receiptPath };
}

export async function publishedAnchor(directory, topic, digest) {
  const files=(await readdir(directory)).filter(name=>/^\d{10}\.result\.json$/.test(name)).sort().reverse();
  for (const file of files) {
    const result=JSON.parse(await readFile(join(directory,file),'utf8'));
    const proof=result.receipt;
    if (result.state==='SETTLED' && proof?.status==='VERIFIED_TESTNET' && proof.topic===topic && proof.sha256===digest) {
      return result;
    }
  }
  return null;
}

export async function claimIntent(state, intent) {
  if (state.pending) throw new Error('UNRESOLVED_PRIOR_TRANSACTION');
  if (!Number.isSafeInteger(state.next) || state.next > 9999999999) throw new Error('INTENT_LIMIT_REACHED');
  const path = join(state.directory, String(state.next).padStart(10,'0') + '.intent.json');
  await publishOnce(path, intent);
}

export async function mirrorJson(path) {
  const res = await fetch(mirror + path, { signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('MIRROR_UNAVAILABLE');
  return res.json();
}

export async function lookupIntent(intent, { read = mirrorJson, verifyRefill = inspectReceipt, balances = blockBalanceChange } = {}) {
  const { payer, transactionId } = intent;
  const id = TransactionId.fromString(transactionId);
  if (id.accountId.toString() !== payer || !accountIdPattern.test(payer)) throw new Error('PAYER_MISMATCH');
  const time = id.validStart;
  const mirrorId = payer+'-'+time.seconds.toString()+'-'+time.nanos.toString().padStart(9,'0');
  const page = await read('/transactions/'+mirrorId+'?nonce=0&scheduled=false');
  if (page && (!Array.isArray(page.transactions) || page.links?.next)) throw new Error('AMBIGUOUS_MIRROR_RECORD');
  const matches = (page?.transactions ?? []).filter(r => r.transaction_id===mirrorId && r.nonce===0 &&
    r.scheduled===false && r.parent_consensus_timestamp===null && r.result!=='DUPLICATE_TRANSACTION');
  if (!matches.length) return { state: 'AWAITING_CONSENSUS_EVIDENCE', transactionId };
  if (matches.length!==1) throw new Error('AMBIGUOUS_MIRROR_RECORD');
  const record = matches[0];
  if (!Number.isSafeInteger(record.charged_tx_fee) || record.charged_tx_fee < 0 ||
      !/^\d+\.\d{9}$/.test(record.consensus_timestamp) || typeof record.result !== 'string' ||
      !record.result || typeof record.transaction_hash!=='string' ||
      Buffer.from(record.transaction_hash,'base64').toString('hex')!==intent.signedSha384) throw new Error('MIRROR_SIGNATURE_HASH_MISMATCH');
  const actual = { transactionId, consensusTimestamp: record.consensus_timestamp, result: record.result, chargedFeeTinybar:String(record.charged_tx_fee) };
  if (record.result !== 'SUCCESS') return { state:'CONSENSUS_FAILURE', ...actual };
  if (intent.type==='refill') {
    const receipt = await verifyRefill(record.consensus_timestamp,{ decision:intent.decision, payer });
    const blockBalances=await observe(()=>balances(receipt));
    return { state:'SETTLED', ...actual, receipt, blockBalances };
  }
  if (intent.type!=='anchor' || record.name!=='CONSENSUSSUBMITMESSAGE' || record.entity_id!==intent.topic) throw new Error('UNEXPECTED_TOPIC_SUBMISSION');
  const messages = await read('/topics/'+intent.topic+'/messages?timestamp='+record.consensus_timestamp+'&limit=2');
  if (!messages?.messages?.length) return { state:'AWAITING_CONSENSUS_EVIDENCE', transactionId };
  if (messages.messages.length!==1 || messages.messages[0].consensus_timestamp!==record.consensus_timestamp) throw new Error('AMBIGUOUS_TOPIC_MESSAGE');
  const message=messages.messages[0];
  const receipt=verifyMessage(intent.envelope,message,{topic:intent.topic,payer,sequence:message.sequence_number});
  return { state:'SETTLED', ...actual, receipt };
}

export async function reconcileOwner(state, options = {}) {
  if (!state.pending) return state.result ?? { state:'NO_PENDING_TRANSACTION' };
  const outcome=await lookupIntent(state.pending,options);
  if (outcome.state==='AWAITING_CONSENSUS_EVIDENCE') return outcome;
  try { await publishOnce(state.receiptPath,outcome); }
  catch (error) {
    if (error.code!=='EEXIST') throw error;
    return JSON.parse(await readFile(state.receiptPath,'utf8'));
  }
  return outcome;
}

// Releasing an ambiguous slot requires the owner to name it, and two missing-ID lookups around a mirror watermark.
export async function releaseExpired(state, expectedId, { read = mirrorJson } = {}) {
  const intent = state.pending;
  if (!intent || intent.transactionId !== expectedId || !Number.isSafeInteger(intent.expiresAtMs)) throw new Error('PENDING_ID_REQUIRED');
  const id = TransactionId.fromString(expectedId);
  const valid = id.validStart;
  const path = '/transactions/'+id.accountId.toString()+'-'+valid.seconds.toString()+'-'+valid.nanos.toString().padStart(9,'0')+'?nonce=0&scheduled=false';
  const missing = record => record === null || (Array.isArray(record?.transactions) && record.transactions.length===0 && !record.links?.next);
  if (!missing(await read(path))) throw new Error('RECONCILE_EXISTING_RECORD');
  const head = await read('/transactions?limit=1&order=desc');
  const watermark = head?.transactions?.[0]?.consensus_timestamp;
  if (!/^\d+\.\d{9}$/.test(watermark ?? '') || Number(watermark.split('.')[0])*1000 < intent.expiresAtMs+120000) throw new Error('WAIT_FOR_MIRROR_WATERMARK');
  if (!missing(await read(path))) throw new Error('RECONCILE_EXISTING_RECORD');
  const result={ state:'OWNER_RELEASED_EXPIRED_ID', transactionId:expectedId, watermark };
  await publishOnce(state.receiptPath,result);
  return result;
}
