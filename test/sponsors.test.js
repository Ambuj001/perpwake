import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { Transaction } from '@hiero-ledger/sdk';
import { packets } from '../examples/make-capture.js';
import { replayCapture } from '../src/capture-replay.js';
import { buildReport, commitment, verifyMessage } from '../src/agent-session.js';
import { sessionPolicy } from '../src/session-policy.js';
import { treasuryDecision, budget } from '../src/sponsors/hedera.js';
import { depthCheck } from '../src/sponsors/uniswap.js';
import { discover } from '../src/sponsors/ens.js';
import { unsignedAnchor } from '../src/sponsors/hcs.js';

const time = 10000, payer = '0.0.123', topic = '0.0.456', block = { number: '1', timeMs: time, chainId: 296 };
const funded = { status: 'ok', block, pool: 'test-pool', treasury: { status: 'ok', accountId: payer,
  nativeTinybar: '200000000', wrappedTinybar: '0', sauceAtomic: '120000000' } };
const ready = { status: 'ok', block: { ...block, chainId: 1 }, assessment: 'WITHIN_10_BPS' };
const evidence = { hedera: funded, uniswap: { 'NVDA-USD': ready, 'ETH-USD': ready }, ens: { status: 'ok', discovery: 'NAME_REQUIRED' } };
const change = props => ({ ...funded, treasury: { ...funded.treasury, ...props } });
function replay(gate) {return replayCapture(Readable.from(packets().map(p => JSON.stringify(p) + '\n')), { kind: 'synthetic', gate });}

test('missing, stale or underfunded Hedera observations block entries and anchor review', () => {
  assert.equal(treasuryDecision({ status: 'unavailable', reason: 'READ_FAILED' },time).action,'HOLD');
  for (const at of [time - 1, time + budget.maxAgeMs + 1]) assert.equal(treasuryDecision(funded, at).reason, 'STALE_HEDERA_BLOCK');
  assert.equal(treasuryDecision(change({ nativeTinybar: '0' }),time).reason,'INSUFFICIENT_GAS_RESERVE');
  assert.equal(treasuryDecision(funded,time).publishBudgetReady,true);
});

test('prefers held wrapped HBAR then caps token sales, output and fee headroom', () => {
  const low = { nativeTinybar: '50000000' };
  const unwrap = treasuryDecision(change({ ...low, wrappedTinybar:'160000000' }),time);
  assert.equal(unwrap.action,'PROPOSE_UNWRAP');
  assert.equal(unwrap.unwrapAmountTinybar,'160000000');
  const sized = (sauceAtomic, wrappedTinybar) => treasuryDecision(change({ ...low, sizeQuote: { sauceAtomic, wrappedTinybar } }),time);
  assert.equal(sized('120000001','200000000').reason,'INPUT_EXCEEDS_BUDGET');
  assert.equal(sized('100000000','1000000').reason,'INSUFFICIENT_NET_REFILL');
  assert.equal(sized('100000000','200000000').minWrappedTinybar,'198000000');
  assert.equal(sized('100000000','200000000').publishBudgetReady,false);
});

test('quotes test the degradation in average price, rounding conservatively', () => {
  assert.equal(depthCheck(1000n,10000n).impactBps,0);
  assert.equal(depthCheck(1000n,9989n).assessment,'DEPTH_WARNING');
  assert.equal(depthCheck(1000n,9990n).assessment,'WITHIN_10_BPS');
  assert.throws(() => depthCheck(0n,1n),/EMPTY_QUOTE/);
});

test('the sponsor decision changes actual paper fills and does not strand open positions when it expires', async () => {
  const gate = sessionPolicy(evidence,time);
  const pass = await replay(gate);
  assert.equal(pass.results['NVDA-USD'].closedTrips,1);
  const ref = { ...ready, assessment: 'DEPTH_WARNING' };
  const deny = sessionPolicy({ ...evidence, uniswap:{ ...evidence.uniswap, 'NVDA-USD':ref } },time);
  assert.equal((await replay(deny)).results['NVDA-USD'].entryFills,0);
  assert.equal(deny.markets['ETH-USD'].allow,true);
  const unpaid = sessionPolicy({ ...evidence, hedera: { status:'unavailable',reason:'READ_FAILED' } },time);
  assert.equal((await replay(unpaid)).results['NVDA-USD'].entryFills,0);
  gate.markets['NVDA-USD'].validUntilMs=10700;
  const expired = await replay(gate);
  assert.equal(expired.results['NVDA-USD'].closedTrips,1);
  assert.ok(expired.results['NVDA-USD'].reasons.SUPERVISOR_EXPIRED>0);
  assert.ok(expired.results['NVDA-USD'].reasons.SUPERVISOR_NOT_OBSERVED>0);
});

test('ENS discovers the published HTTPS pointer and rejects unsafe record values', async () => {
  const client = { getChainId: async()=>11155111, getBlock:async()=>({number:20n,timestamp:10n,hash:'0x12'}), getCode:async()=>'0xbeef',
    getEnsText:async({key,blockNumber})=>{assert.equal(blockNumber,20n);return key==='agent-context'?'research':'https://example.org/report';} };
  assert.equal((await discover(undefined,client)).discovery,'NAME_REQUIRED');
  assert.equal((await discover('TEST.eth',client)).name,'test.eth');
  assert.equal((await discover('test.eth',{...client,getEnsText:async()=>null})).discovery,'ENDPOINT_UNSET');
  await assert.rejects(discover('test.eth',{...client,getEnsText:async()=>'http://example.org'}),/INVALID_REPORT_ENDPOINT/);
});

test('HCS verification binds the exact report, topic, payer, sequence and receipt data', async () => {
  const envelope = await buildReport(await replay(),{evidence,clock:()=>time});
  assert.equal(envelope.report.anchor.publicationDecision,'HOLD');
  const message = { topic_id:topic, payer_account_id:payer, sequence_number:1, consensus_timestamp:'10.000000123',
    message:Buffer.from(JSON.stringify(envelope.commitment)).toString('base64') };
  const lookup = {topic,payer,sequence:1};
  assert.equal(verifyMessage(envelope,message,lookup).status,'VERIFIED_TESTNET');
  for(const patch of [{payer_account_id:'0.0.111'},{sequence_number:2},{chunk_info:{total:2}},{topic_id:'0.0.111'},{message:''}]) {
    assert.throws(()=>verifyMessage(envelope,{...message,...patch},lookup));
  }
  assert.throws(()=>verifyMessage({...envelope,report:{...envelope.report,generatedAtMs:12}},message,lookup),/DIGEST_MISMATCH/);
});

test('SDK draft has the exact tiny report payload and capped transaction fee; no signer is required', async () => {
  const captured = await replay(sessionPolicy(evidence,time));
  const envelope = await buildReport({...captured,kind:'recorded'},{evidence,clock:()=>time});
  const opts = {topic,payer,observation:funded,now:time};
  const draft=unsignedAnchor(envelope,opts);
  const tx=Transaction.fromBytes(Buffer.from(draft.bytesBase64,'base64'));
  assert.equal(tx.topicId.toString(),topic);
  assert.equal(Buffer.from(tx.message).toString(),JSON.stringify(envelope.commitment));
  assert.equal(tx.maxTransactionFee.toTinybars().toString(),String(budget.maxFee));
  assert.equal(tx.transactionId.accountId.toString(),payer);
  assert.equal(draft.status,'UNSIGNED');
  assert.throws(()=>unsignedAnchor(envelope,{...opts,payer:'0.0.24'}),/POLICY/);
  assert.throws(()=>unsignedAnchor(envelope,{...opts,now:time+200000}),/POLICY/);
  assert.deepEqual(commitment({b:2,a:1}),commitment({a:1,b:2}));
});
