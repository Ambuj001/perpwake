import {AccountId, Hbar, PublicKey, TokenAssociateTransaction, TokenId, TopicCreateTransaction, TransactionId} from '@hiero-ledger/sdk';
import {accountIdPattern, mirror} from '../src/sponsors/hedera.js';

const account = process.env.HEDERA_AGENT_ACCOUNT_ID || '0.0.11717182';
if (!accountIdPattern.test(account)) throw Error('Invalid Hedera account ID');
const tokens = ['0.0.1183558','0.0.15058'];
async function lookup(path) {
  const response = await fetch(mirror + path, {signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw Error('Testnet mirror HTTP ' + response.status);
  return response.json();
}
function unsigned(tx) {
  tx.setTransactionId(TransactionId.generate(AccountId.fromString(account)))
    .setNodeAccountIds([AccountId.fromString('0.0.3')]).setTransactionValidDuration(120)
    .setMaxTransactionFee(new Hbar(1)).freeze();
  return {txId:tx.transactionId.toString(), maxFeeHBAR:1, bytesBase64:Buffer.from(tx.toBytes()).toString('base64')};
}

const [owner, ...relations] = await Promise.all([lookup('/accounts/'+account),
  ...tokens.map(id=>lookup('/accounts/'+account+'/tokens?token.id='+id))]);
if (owner.deleted || owner.account !== account) throw Error('Account unavailable');
const associations = tokens.map((token,i) => {
  const row = relations[i].tokens.find(x => x.token_id === token);
  return {token, associated:Boolean(row), balanceAtomic:row ? String(row.balance) : null};
});
const missing = associations.filter(row => !row.associated);
const result = {network:'hedera-testnet',account,balanceTinybar:String(owner.balance.balance),associations,topic:null,proposals:[]};
if (missing.length) {
  const tx = new TokenAssociateTransaction().setAccountId(account).setTokenIds(missing.map(row=>TokenId.fromString(row.token)));
  result.proposals.push({type:'ASSOCIATE',tokens:missing.map(row=>row.token),...unsigned(tx)});
}
const topic = process.env.HEDERA_DECISION_TOPIC_ID;
if (topic) {
  if (!accountIdPattern.test(topic)) throw Error('Invalid topic ID');
  const detail = await lookup('/topics/'+topic);
  if (detail.deleted || detail.topic_id !== topic || detail.submit_key?.key !== owner.key?.key ||
      !Array.isArray(detail.custom_fees?.fixed_fees) || detail.custom_fees.fixed_fees.length) throw Error('Topic verification failed');
  result.topic = topic;
} else {
  const key = owner.key?._type === 'ECDSA_SECP256K1' ? PublicKey.fromStringECDSA(owner.key.key) :
    owner.key?._type === 'ED25519' ? PublicKey.fromStringED25519(owner.key.key) : null;
  if (!key) throw Error('Single-key account required');
  const tx = new TopicCreateTransaction().setTopicMemo('PerpWake testnet decisions').setSubmitKey(key);
  result.proposals.push({type:'CREATE_DECISION_TOPIC',...unsigned(tx)});
}
console.log(JSON.stringify(result,null,2));
