import { Client, ContractExecuteTransaction, PrivateKey, TopicMessageSubmitTransaction, Transaction } from '@hiero-ledger/sdk';
import { bytesToHex, decodeFunctionData, numberToHex } from 'viem';
import { createPrivateKey } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accountIdPattern, budget, readHedera, swapPath, treasuryDecision } from './sponsors/hedera.js';
import { prepareAnchor } from './sponsors/hcs.js';
import { prepareRefill, refillAbi } from './sponsors/refill.js';
import { sha256 } from './report-digest.js';
import { decideRefill } from './treasury-agent.js';
import { discover } from './sponsors/ens.js';
import { observe } from './sponsors/evm.js';
import { claimIntent, mirrorJson, ownerState, publishedAnchor, reconcileOwner, releaseExpired } from './owner-ledger.js';

// Node decrypts PKCS#8 locally. Only Ed25519 and secp256k1 are valid single-key Hedera signers.
export function decryptOwnerKey(pem, passphrase) {
  if (!pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----')) throw new Error('ENCRYPTED_PKCS8_REQUIRED');
  const key = createPrivateKey({key:pem,format:'pem',passphrase});
  const jwk = key.export({format:'jwk'});
  const raw = Buffer.from(jwk.d,'base64url');
  try {
    if (jwk.kty==='OKP' && jwk.crv==='Ed25519') return PrivateKey.fromBytesED25519(Uint8Array.from(raw));
    if (jwk.kty==='EC' && jwk.crv==='secp256k1') return PrivateKey.fromBytesECDSA(Uint8Array.from(raw));
    throw new Error('UNSUPPORTED_ACCOUNT_KEY');
  } finally { raw.fill(0); }
}

async function ask(prompt, secret=false) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error('INTERACTIVE_OWNER_TERMINAL_REQUIRED');
  const sink = secret ? new Writable({write(_chunk,_encoding,done){done();}}) : process.stderr;
  const rl = createInterface({input:process.stdin,output:sink,terminal:true,historySize:0});
  try {
    if (secret) process.stderr.write(prompt);
    return await rl.question(secret?'':prompt);
  } finally { rl.close(); if (secret) process.stderr.write('\n'); }
}

async function unlock(payer) {
  const file = process.env.PERPWAKE_TESTNET_PEM_FILE;
  if (!file) throw new Error('LOCAL_ENCRYPTED_SIGNER_REQUIRED');
  const account = await mirrorJson('/accounts/'+payer);
  if (account?.account!==payer || account.deleted || !['ED25519','ECDSA_SECP256K1'].includes(account.key?._type)) throw new Error('SINGLE_KEY_TESTNET_ACCOUNT_REQUIRED');
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  let pem;
  try {
    const stat=await handle.stat();
    if (!stat.isFile() || stat.size>32768 || (process.getuid && (stat.uid!==process.getuid() || (stat.mode&0o077)!==0))) throw new Error('SIGNER_FILE_OWNER_ONLY_REQUIRED');
    pem=await handle.readFile('utf8');
  } finally { await handle.close(); }
  const key=decryptOwnerKey(pem,await ask('Local encrypted testnet key passphrase: ',true));
  if (key.publicKey.toStringRaw().toLowerCase()!==account.key.key?.toLowerCase()) throw new Error('SIGNER_DOES_NOT_MATCH_TESTNET_PAYER');
  return key;
}

export async function operatorStatus(payer, ensName) {
  const [network, identity] = await Promise.all([
    observe(()=>readHedera(payer)), observe(()=>discover(ensName)),
  ]);
  return {network:'hedera-testnet', account:payer??null, reserve:treasuryDecision(network,Date.now()),
    poolRead:network.status, balances:network.treasury?.status==='ok' ? network.treasury : undefined,
    ens:identity.discovery??identity.reason, endpoint:identity.endpoint,
    modelConfiguration:((process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) || (process.env.PERPWAKE_MODEL_BASE_URL && process.env.PERPWAKE_MODEL))?'CONFIGURED':'MISSING',
    localSignerConfiguration:process.env.PERPWAKE_TESTNET_PEM_FILE?'CONFIGURED':'MISSING'};
}

export function reviewDraft(operation, payer, now=Date.now()) {
  const { draft, type } = operation;
  if (!accountIdPattern.test(payer) || draft.network!=='testnet' || draft.payer!==payer || draft.status!=='UNSIGNED') throw new Error('INVALID_TESTNET_DRAFT');
  const tx=Transaction.fromBytes(Buffer.from(draft.bytesBase64,'base64'));
  const id=tx.transactionId;
  if (id?.accountId.toString()!==payer || id.toString()!==draft.transactionId ||
      tx.nodeAccountIds?.length!==1 || tx.nodeAccountIds[0].toString()!=='0.0.3' || tx.transactionValidDuration!==60 ||
      BigInt(tx.maxTransactionFee.toTinybars().toString())!==budget.maxFee) throw new Error('TRANSACTION_TERMS_CHANGED');
  const start=Number(id.validStart.seconds.toString())*1000+Math.floor(Number(id.validStart.nanos.toString())/1000000);
  const expiresAtMs=start+60000;
  if (now<start || now+3000>=expiresAtMs) throw new Error('FRESH_DRAFT_REQUIRED');
  if (type==='refill') {
    if (!(tx instanceof ContractExecuteTransaction) || !['0.0.5286055','0.0.1414040'].includes(tx.contractId.toString()) ||
        tx.contractId.toString()!==draft.contractId || tx.payableAmount.toTinybars().toString()!=='0' ||
        tx.gas.toNumber()!==draft.gasLimit || now+3000>=draft.decision.expiryMs ||
        operation.decision.status!=='READY_FOR_OWNER_REVIEW' || operation.decision.trace.choice?.action!=='REFILL' ||
        operation.decision.trace.candidateSha256!==sha256({network:'testnet',bytesBase64:draft.bytesBase64})) throw new Error('REFILL_UNAVAILABLE');
    const decoded = decodeFunctionData({abi:refillAbi,data:bytesToHex(tx.functionParameters)});
    if (draft.contractId==='0.0.5286055') {
      if (draft.decision.action!=='PROPOSE_UNWRAP' || decoded.functionName!=='unwrapWhbar' ||
          decoded.args[0]<=0n || decoded.args[0]>budget.target+budget.maxFee ||
          String(decoded.args[0])!==draft.inputAtomic || draft.inputAtomic!==draft.decision.unwrapAmountTinybar) throw new Error('UNEXPECTED_UNWRAP');
    } else {
      if (draft.decision.action!=='PROPOSE_SWAP_AND_UNWRAP' || decoded.functionName!=='multicall' || decoded.args[0].length!==2) throw new Error('UNEXPECTED_SWAP');
      const [swap,unwrap]=decoded.args[0].map(data=>decodeFunctionData({abi:refillAbi,data}));
      const args=swap.args[0];
      if (swap.functionName!=='exactInput' || args.path!==swapPath || args.recipient.toLowerCase()!==numberToHex(1414040,{size:20}) ||
          String(args.amountIn)!==draft.inputAtomic || draft.inputAtomic!==draft.decision.inputAtomic ||
          args.amountIn<=0n || args.amountIn>budget.maxSauce || args.amountOutMinimum<=0n ||
          String(args.amountOutMinimum)!==draft.decision.minWrappedTinybar || Number(args.deadline)!==Math.floor(draft.decision.expiryMs/1000) ||
          unwrap.functionName!=='unwrapWHBAR' || unwrap.args[0]!==args.amountOutMinimum ||
          unwrap.args[1].toLowerCase()!==draft.recipient.toLowerCase()) throw new Error('UNEXPECTED_SWAP');
    }
  } else if (type!=='anchor' || !(tx instanceof TopicMessageSubmitTransaction) || tx.topicId.toString()!==draft.topic ||
      Buffer.from(tx.message).toString()!==JSON.stringify(operation.envelope.commitment)) throw new Error('ANCHOR_UNAVAILABLE');
  return {tx,expiresAtMs};
}

export function confirmFreshRefill(original, fresh) {
  const prior = original.decision, next = fresh.decision;
  if (fresh.status!=='UNSIGNED' || fresh.payer!==original.payer || fresh.contractId!==original.contractId ||
      fresh.recipient!==original.recipient || next?.action!==prior.action || fresh.inputAtomic!==original.inputAtomic ||
      fresh.gasLimit>original.gasLimit || Number(fresh.block.number)<Number(original.block.number) ||
      (next.action==='PROPOSE_SWAP_AND_UNWRAP' && BigInt(next.minWrappedTinybar)<BigInt(prior.minWrappedTinybar))) {
    throw new Error('TREASURY_CHANGED_RESTART_REVIEW');
  }
}

async function ownerCommand(args) {
  const [cmd,...rest]=args, payer=process.env.HEDERA_ACCOUNT_ID;
  if (cmd==='status' && !rest.length) return operatorStatus(payer,process.env.ENS_NAME);
  const arity={refill:0,anchor:2,reconcile:0,'release-expired':1};
  if (!Object.hasOwn(arity,cmd) || rest.length!==arity[cmd]) throw new Error('Usage: agent:owner status | refill | anchor <report.json> <topic-id> | reconcile | release-expired <pending-id>');
  const root=resolve(process.env.PERPWAKE_OWNER_STATE_DIR??fileURLToPath(new URL('../captures/owner',import.meta.url)));
  const state=await ownerState(root,payer);
  if (cmd==='reconcile') return reconcileOwner(state);
  if (cmd==='release-expired') return releaseExpired(state,rest[0]);
  if (state.pending) return {state:'RECONCILE_BEFORE_NEW_ACTION',transactionId:state.pending.transactionId};
  let operation;
  // All signable bytes are freshly produced by local policy and never accepted as an arbitrary input file.
  if (cmd==='refill') {
    const decision=await decideRefill(payer);
    if (decision.status!=='READY_FOR_OWNER_REVIEW') return decision;
    operation={type:'refill',decision,draft:decision.draft};
  } else {
    operation={type:'anchor',...await prepareAnchor(rest[0],rest[1],payer)};
    const published=await publishedAnchor(state.directory,rest[1],operation.envelope.commitment.sha256);
    if (published) return {state:'ALREADY_PUBLISHED',transactionId:published.transactionId,receipt:published.receipt};
  }
  const {draft}=operation;
  reviewDraft(operation,payer);
  const terms=cmd==='anchor'?{topic:draft.topic,commitment:operation.envelope.commitment}:
    {contract:draft.contractId,recipient:draft.recipient,operation:draft.decision,estimatedGasTinybar:draft.estimatedGasTinybar,modelReason:operation.decision.trace.choice.reason};
  process.stderr.write(JSON.stringify({network:'testnet',payer,transactionId:draft.transactionId,maxFeeTinybar:String(budget.maxFee),...terms},null,2)+'\n');
  if (await ask('Type SUBMIT to authorize this exact testnet transaction: ')!=='SUBMIT') return {state:'CANCELLED'};
  const key=await unlock(payer);
  if (cmd==='anchor' && operation.submitKey && key.publicKey.toStringRaw().toLowerCase()!==operation.submitKey.key?.toLowerCase()) {
    throw new Error('SIGNER_CANNOT_AUTHORIZE_TOPIC');
  }
  if (cmd==='refill') confirmFreshRefill(draft, await prepareRefill(payer));
  else {
    const fresh=await prepareAnchor(rest[0],rest[1],payer);
    if (fresh.envelope.commitment.sha256!==operation.envelope.commitment.sha256) throw new Error('REPORT_CHANGED_RESTART_REVIEW');
  }
  const {tx,expiresAtMs}=reviewDraft(operation,payer);
  const signed=await tx.sign(key);
  if (!key.publicKey.verifyTransaction(signed)) throw new Error('SIGNATURE_VERIFICATION_FAILED');
  const signedSha384=Buffer.from(await signed.getTransactionHash()).toString('hex');
  const intent={type:cmd,payer,transactionId:draft.transactionId,signedSha384,expiresAtMs,
    ...(cmd==='refill'?{decision:operation.decision}:{topic:draft.topic,envelope:operation.envelope})};
  const client=Client.forTestnet().setMaxAttempts(1).setRequestTimeout(15000);
  try {
    reviewDraft(operation,payer);
    await claimIntent(state,intent);
    try { await signed.execute(client); }
    catch { return {state:'SUBMISSION_UNCONFIRMED',transactionId:draft.transactionId,next:'agent:owner reconcile'}; }
  } finally { client.close(); }
  const updated=await ownerState(root,payer);
  return reconcileOwner(updated);
}

if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  try { console.log(JSON.stringify(await ownerCommand(process.argv.slice(2)),null,2)); }
  catch (error) {
    console.error(/^[A-Z_]+$/.test(error.message)||error.message.startsWith('Usage:')?error.message:
      error.code==='EEXIST'?'CONCURRENT_INTENT_ALREADY_RECORDED':'Owner operation stopped. Reconcile any recorded intent before retrying.');
    process.exitCode=1;
  }
}
