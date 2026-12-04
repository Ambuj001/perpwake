import { ContractExecuteTransaction, Transaction } from '@hiero-ledger/sdk';
import { bytesToHex, decodeFunctionData, decodeFunctionResult, numberToHex } from 'viem';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { accountIdPattern, mirror, swapPath, budget } from './hedera.js';
import { refillAbi } from './refill.js';
import { sha256 } from '../report-digest.js';

const contracts = new Set(['0.0.1414040', '0.0.5286055']);
const consensusTime = /^\d{1,12}\.\d{9}$/;
const sameAddress = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const decode = data => decodeFunctionData({ abi: refillAbi, data });

async function readJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('MIRROR_LOOKUP_FAILED');
  return response.json();
}

// The fee on a scheduled contract call may be debited from a different account than its EVM sender.
function nativeRecordTransfers(transfers) {
  if (!Array.isArray(transfers)) return null;
  if (!transfers.every(t=>accountIdPattern.test(t.account) && Number.isSafeInteger(t.amount))) return null;
  const net = new Map();
  for (const t of transfers) net.set(t.account,(net.get(t.account)??0n)+BigInt(t.amount));
  return Object.fromEntries([...net].map(([id,amount])=>[id,String(amount)]));
}

export async function inspectReceipt(timestamp, { decision, payer, read = readJson } = {}) {
  if (typeof timestamp !== 'string' || !consensusTime.test(timestamp)) throw new Error('INVALID_CONSENSUS_TIMESTAMP');
  const listing = await read(mirror + '/transactions?timestamp=' + timestamp + '&limit=2');
  if (listing.transactions?.length !== 1) throw new Error('UNIQUE_RECEIPT_REQUIRED');
  const tx = listing.transactions[0];
  if (tx.consensus_timestamp !== timestamp || tx.nonce !== 0 || tx.parent_consensus_timestamp !== null ||
      tx.name !== 'CONTRACTCALL' || !contracts.has(tx.entity_id)) throw new Error('NOT_A_SUPPORTED_PARENT_CALL');
  const result = await read(mirror + '/contracts/' + tx.entity_id + '/results/' + timestamp);
  // Mirror exposes the first 32 bytes of the native transaction hash as the EVM hash for native calls.
  // ETHEREUMTRANSACTIONs have different hash semantics and are outside this native SDK workflow.
  const hashBytes = Buffer.from(tx.transaction_hash, 'base64');
  if (hashBytes.length !== 48) throw new Error('INCONSISTENT_MIRROR_RECEIPT');
  const evmHash = bytesToHex(hashBytes.subarray(0, 32));
  if (result.timestamp !== timestamp || result.contract_id !== tx.entity_id || result.child !== false ||
      result.chain_id !== '0x128' || result.result !== tx.result || !sameAddress(result.hash, evmHash) ||
      !Number.isSafeInteger(tx.charged_tx_fee) || tx.charged_tx_fee < 0) throw new Error('INCONSISTENT_MIRROR_RECEIPT');
  const outcome = { network: 'hedera-testnet', attribution: 'PUBLIC_NETWORK_CALL', transactionId: tx.transaction_id,
    consensusTimestamp: timestamp, contractId: tx.entity_id, result: tx.result, chargedFeeTinybar: String(tx.charged_tx_fee),
    caller: result.from, blockNumber:result.block_number, blockHash:result.block_hash, nativeRecordNetTinybar: nativeRecordTransfers(tx.transfers),
    gasUsed: result.gas_used, scheduled: tx.scheduled, hash: result.hash,
    source: mirror + '/contracts/' + tx.entity_id + '/results/' + timestamp };
  if (decision === undefined) return outcome;
  const draft = decision?.draft;
  if (!accountIdPattern.test(payer) || decision?.status !== 'READY_FOR_OWNER_REVIEW' || draft?.status !== 'UNSIGNED' ||
      draft.network !== 'testnet' || draft.payer !== payer || decision.trace?.choice?.action !== 'REFILL' ||
      decision.trace.candidateSha256 !== sha256({ network: 'testnet', bytesBase64: draft.bytesBase64 })) throw new Error('CANDIDATE_MISMATCH');
  const sdk = Transaction.fromBytes(Buffer.from(draft.bytesBase64, 'base64'));
  if (!(sdk instanceof ContractExecuteTransaction) || sdk.transactionId.accountId.toString() !== payer) throw new Error('CANDIDATE_MISMATCH');
  const start = sdk.transactionId.validStart;
  const mirrorId = payer + '-' + start.seconds.toString() + '-' + start.nanos.toString().padStart(9, '0');
  const data = bytesToHex(sdk.functionParameters);
  const payerLongZero=numberToHex(BigInt(payer.split('.')[2]),{size:20});
  if (tx.scheduled !== false || tx.transaction_id !== mirrorId || sdk.transactionId.toString() !== draft.transactionId ||
      sdk.contractId.toString() !== tx.entity_id || tx.entity_id !== draft.contractId || (!sameAddress(result.from, draft.recipient) && !sameAddress(result.from, payerLongZero)) ||
      result.function_parameters !== data || result.amount !== 0 || sdk.payableAmount.toTinybars().toString() !== '0' ||
      sdk.gas.toString() !== String(result.gas_limit) || BigInt(sdk.maxTransactionFee.toTinybars().toString()) !== budget.maxFee) {
    throw new Error('SETTLED_CALL_DIFFERS_FROM_CANDIDATE');
  }
  if (tx.result !== 'SUCCESS' || result.status !== '0x1' || result.error_message) throw new Error('REFILL_DID_NOT_SETTLE_SUCCESSFULLY');
  if (BigInt(tx.charged_tx_fee) > budget.maxFee) throw new Error('CHARGED_FEE_EXCEEDS_POLICY');
  const call = decode(data);
  let output;
  if (tx.entity_id === '0.0.5286055') {
    if (call.functionName !== 'unwrapWhbar' || call.args[0] <= 0n || String(call.args[0]) !== draft.inputAtomic) throw new Error('UNEXPECTED_UNWRAP');
    output = { operation: 'UNWRAP', unwrappedTinybar: String(call.args[0]) };
  } else {
    if (call.functionName !== 'multicall' || call.args[0].length !== 2) throw new Error('UNEXPECTED_SWAP');
    const [swap, unwrap] = call.args[0].map(decode);
    const args = swap.args[0];
    if (swap.functionName !== 'exactInput' || args.path !== swapPath || !sameAddress(args.recipient, result.to) ||
        String(args.amountIn) !== draft.inputAtomic || args.amountIn <= 0n || args.amountIn > budget.maxSauce ||
        unwrap.functionName !== 'unwrapWHBAR' || !sameAddress(unwrap.args[1], draft.recipient) ||
        unwrap.args[0] !== args.amountOutMinimum || args.amountOutMinimum <= 0n) throw new Error('UNEXPECTED_SWAP');
    const parts = decodeFunctionResult({ abi: refillAbi, functionName: 'multicall', data: result.call_result });
    if (parts.length !== 2) throw new Error('UNEXPECTED_SWAP_RESULT');
    const actual = decodeFunctionResult({ abi: refillAbi, functionName: 'exactInput', data: parts[0] });
    if (actual < args.amountOutMinimum) throw new Error('SETTLED_OUTPUT_BELOW_MINIMUM');
    output = { operation: 'SWAP_AND_UNWRAP', testSauceSpentAtomic: String(args.amountIn),
      minOutTinybar: String(args.amountOutMinimum), routerOutputTinybar: String(actual) };
  }
  return { ...outcome, attribution: 'MATCHED_OWNER_CANDIDATE', payer, ...output };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [timestamp, file] = process.argv.slice(2);
    if (!timestamp || process.argv.length > 4) throw new Error('Usage: npm run agent:receipt -- <consensus-timestamp> [owner-decision.json]');
    const decision = file ? JSON.parse(await readFile(file, 'utf8')) : undefined;
    console.log(JSON.stringify(await inspectReceipt(timestamp, { decision, payer: process.env.HEDERA_ACCOUNT_ID }), null, 2));
  } catch (error) {
    console.error(/^[A-Z_]+$/.test(error.message) || error.message.startsWith('Usage:') ? error.message : 'Could not verify the receipt');
    process.exitCode = 1;
  }
}
