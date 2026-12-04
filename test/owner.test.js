import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountId, Hbar, TopicMessageSubmitTransaction, TransactionId } from '@hiero-ledger/sdk';
import { decryptOwnerKey, confirmFreshRefill, reviewDraft } from '../src/owner.js';
import { claimIntent, ownerState, publishedAnchor, reconcileOwner, releaseExpired } from '../src/owner-ledger.js';
import { commitment } from '../src/agent-session.js';

const payer='0.0.123',topic='0.0.456';
function anchor() {
  const report={schema:'perpwake.agent-session/1',unitTest:true}, envelope={report,commitment:commitment(report)};
  const tx=new TopicMessageSubmitTransaction().setTopicId(topic).setMessage(JSON.stringify(envelope.commitment))
    .setTransactionId(TransactionId.generate(AccountId.fromString(payer))).setNodeAccountIds([AccountId.fromString('0.0.3')])
    .setMaxTransactionFee(Hbar.fromTinybars('10000000')).setTransactionValidDuration(60).freeze();
  return {type:'anchor',envelope, draft:{status:'UNSIGNED',network:'testnet',payer,topic,transactionId:tx.transactionId.toString(),
    bytesBase64:Buffer.from(tx.toBytes()).toString('base64')}};
}

test('encrypted owner keys sign the exact native transaction and expiry blocks a stale review',async()=>{
  const operation=anchor();
  const {tx,expiresAtMs}=reviewDraft(operation,payer);
  const pass='generated for this test only';
  for(const kind of ['ed25519','ec']){
    const {privateKey}=generateKeyPairSync(kind,kind==='ec'?{namedCurve:'secp256k1'}:{});
    const pem=privateKey.export({format:'pem',type:'pkcs8',passphrase:pass,cipher:'aes-256-cbc'});
    const key=decryptOwnerKey(pem,pass);
    const clone=reviewDraft(operation,payer).tx;
    const signed=await clone.sign(key);
    assert.ok(key.publicKey.verifyTransaction(signed));
    assert.ok(key.publicKey.verify(Uint8Array.of(1,2,3),key.sign(Uint8Array.of(1,2,3))));
    assert.equal((await signed.getTransactionHash()).length,48);
    assert.throws(()=>decryptOwnerKey(pem,'wrong'));
  }
  assert.equal(tx.topicId.toString(),topic);
  assert.throws(()=>reviewDraft(operation,payer,expiresAtMs),/FRESH_DRAFT/);
  assert.throws(()=>reviewDraft({...operation,draft:{...operation.draft,topic:'0.0.457'}},payer),/ANCHOR_UNAVAILABLE/);
});

test('one concurrent intent wins, network uncertainty blocks another, and a matching receipt clears it',async t=>{
  const root=await mkdtemp(join(tmpdir(),'perpwake-owner-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const op=anchor(), first=await ownerState(root,payer);
  const id=TransactionId.fromString(op.draft.transactionId), ts='1796356262.178439105',signed=Buffer.alloc(48,18);
  const intent={type:'anchor',payer,topic,transactionId:op.draft.transactionId,signedSha384:signed.toString('hex'),envelope:op.envelope,expiresAtMs:0};
  const claims=await Promise.allSettled([claimIntent(first,intent),claimIntent(first,intent)]);
  assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);
  const pending=await ownerState(root,payer);
  await assert.rejects(claimIntent(pending,intent),/UNRESOLVED/);
  assert.equal((await reconcileOwner(pending,{read:async()=>null})).state,'AWAITING_CONSENSUS_EVIDENCE');
  const row={transaction_id:payer+'-'+id.validStart.seconds.toString()+'-'+id.validStart.nanos.toString().padStart(9,'0'),nonce:0,scheduled:false,
    parent_consensus_timestamp:null,consensus_timestamp:ts,transaction_hash:signed.toString('base64'),charged_tx_fee:6000,result:'SUCCESS',
    name:'CONSENSUSSUBMITMESSAGE',entity_id:topic};
  const msg={topic_id:topic,payer_account_id:payer,sequence_number:9,consensus_timestamp:ts,
    message:Buffer.from(JSON.stringify(op.envelope.commitment)).toString('base64')};
  const read=async path=>path.startsWith('/topics/')?{messages:[msg]}:{transactions:[row]};
  await assert.rejects(releaseExpired(pending,intent.transactionId,{read}),/RECONCILE_EXISTING/);
  row.transaction_hash=Buffer.alloc(48).toString('base64');
  await assert.rejects(reconcileOwner(pending,{read}),/SIGNATURE_HASH/);
  row.transaction_hash=signed.toString('base64');
  const done=await reconcileOwner(pending,{read});
  assert.equal(done.receipt.sha256,op.envelope.commitment.sha256);
  assert.equal(done.state,'SETTLED');
  const next=await ownerState(root,payer);assert.equal(next.next,2);assert.equal(next.pending,null);
  assert.deepEqual(await reconcileOwner(next),done);
  assert.deepEqual(await publishedAnchor(next.directory,topic,op.envelope.commitment.sha256),done);
  assert.equal(await publishedAnchor(next.directory,topic,'other'),null);
});

test('expired intents require two absent lookups and a sufficiently advanced mirror timestamp',async t=>{
  const root=await mkdtemp(join(tmpdir(),'perpwake-recovery-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const intent={payer,transactionId:payer+'@1700000000.000000001',expiresAtMs:1700000060000};
  await claimIntent(await ownerState(root,payer),intent);
  const pending=await ownerState(root,payer);
  await assert.rejects(releaseExpired(pending,'wrong'),/PENDING_ID/);
  const read=head=>async path=>path.includes('limit=1')?{transactions:[{consensus_timestamp:head}]}:null;
  await assert.rejects(releaseExpired(pending,intent.transactionId,{read:read('1700000061.000000000')}),/WATERMARK/);
  const result=await releaseExpired(pending,intent.transactionId,{read:read('1700000200.000000000')});
  assert.equal(result.state,'OWNER_RELEASED_EXPIRED_ID');
  assert.equal((await ownerState(root,payer)).pending,null);
});

test('owner rejects a deteriorated independently refreshed refill before signing',()=>{
  const orig={status:'UNSIGNED',payer,contractId:'0.0.1414040',recipient:'owner',inputAtomic:'10',gasLimit:1000,
    block:{number:'100'},decision:{action:'PROPOSE_SWAP_AND_UNWRAP',minWrappedTinybar:'30'}};
  assert.doesNotThrow(()=>confirmFreshRefill(orig,{...orig,gasLimit:900,decision:{...orig.decision,minWrappedTinybar:'31'}}));
  for(const changed of [{status:'HOLD'},{inputAtomic:'11'},{gasLimit:1100},{contractId:'0.0.1'},
    {decision:{...orig.decision,minWrappedTinybar:'29'}}]) assert.throws(()=>confirmFreshRefill(orig,{...orig,...changed}),/CHANGED/);
});

test('historical HTS reads use the account alias and compare the mirror native hash with the pinned relay hash', async()=>{
  const {blockBalanceChange}=await import('../src/sponsors/balance-change.js');
  const relay='0x'+'11'.repeat(32), parent='0x'+'22'.repeat(32), native=relay+'33'.repeat(16);
  const alias='0x'+'aa'.repeat(20), long='0x'+'0'.repeat(38)+'7b';
  const receipt={transactionId:'0.0.123-1700000000-000000001',blockNumber:4,blockHash:native,caller:long};
  const getAccount=async()=>({account:payer,evm_address:alias});
  const client={getChainId:async()=>296,getBlock:async({blockNumber})=>blockNumber===4n?{number:4n,hash:relay,parentHash:parent}:{number:3n,hash:parent},
    getBalance:async({address,blockNumber})=>{assert.equal(address,alias);return (100n+blockNumber)*10000000000n;},
    readContract:async({args,blockNumber})=>{assert.equal(args[0],alias);return blockNumber;}};
  const result=await blockBalanceChange(receipt,client,getAccount);
  assert.deepEqual(result.changes.nativeTinybar,{before:'103',after:'104',change:'1'});
  assert.equal(result.relayHash,relay);
  await assert.rejects(blockBalanceChange({...receipt,caller:'0x'+'ab'.repeat(20)},client,getAccount),/PAYER_MISMATCH/);
  await assert.rejects(blockBalanceChange({...receipt,blockHash:parent},client,getAccount),/MIRROR_RPC_BLOCK_MISMATCH/);
});
