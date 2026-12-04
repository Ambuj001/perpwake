import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AccountId, ContractExecuteTransaction, ContractId, Hbar, TransactionId } from '@hiero-ledger/sdk';
import { bytesToHex, encodeFunctionData, encodeFunctionResult, hexToBytes, numberToHex } from 'viem';
import { inspectReceipt } from '../src/sponsors/receipt.js';
import { refillAbi } from '../src/sponsors/refill.js';
import { swapPath } from '../src/sponsors/hedera.js';
import { sha256 } from '../src/report-digest.js';

test('attributes only an exact successful native refill to the expected owner', async () => {
  const timestamp = '1700000001.100000000', payer = '0.0.4321', contractId = '0.0.5286055';
  const account = numberToHex(4321, { size: 20 }), hash = Buffer.alloc(48, 42);
  const transactionId = TransactionId.fromString(payer + '@1700000000.100000000');
  const data = encodeFunctionData({ abi: refillAbi, functionName: 'unwrapWhbar', args: [200000000n] });
  const tx = new ContractExecuteTransaction().setContractId(ContractId.fromString(contractId))
    .setFunctionParameters(hexToBytes(data)).setTransactionId(transactionId).setGas(500000).setPayableAmount(new Hbar(0))
    .setMaxTransactionFee(Hbar.fromTinybars(10000000)).setNodeAccountIds([AccountId.fromString('0.0.3')]).freeze();
  const bytesBase64 = Buffer.from(tx.toBytes()).toString('base64');
  const draft = { network: 'testnet', payer, recipient: account, status: 'UNSIGNED', inputAtomic: '200000000',
    transactionId: transactionId.toString(), contractId, bytesBase64 };
  const decision = { status: 'READY_FOR_OWNER_REVIEW', draft,
    trace: { choice: { action: 'REFILL' }, candidateSha256: sha256({ network: 'testnet', bytesBase64 }) } };
  const parent = { transaction_id: payer + '-1700000000-100000000', consensus_timestamp: timestamp, nonce: 0,
    parent_consensus_timestamp: null, name: 'CONTRACTCALL', entity_id: contractId, scheduled: false,
    transaction_hash: hash.toString('base64'), charged_tx_fee: 80000, result: 'SUCCESS' };
  const result = { timestamp, contract_id: contractId, child: false, chain_id: '0x128', result: 'SUCCESS', status: '0x1',
    from: account, gas_limit: 500000, gas_used: 400000, function_parameters: data, hash: bytesToHex(hash.subarray(0, 32)), amount: 0 };
  const read = async url => url.includes('transactions?') ? { transactions: [parent] } : result;
  const verify = opts => inspectReceipt(timestamp, { read, payer, decision, ...opts });
  assert.equal((await inspectReceipt(timestamp, { read })).attribution, 'PUBLIC_NETWORK_CALL');
  assert.equal((await verify()).unwrappedTinybar, '200000000');
  await assert.rejects(verify({ decision: null }), /CANDIDATE_MISMATCH/);
  await assert.rejects(verify({ payer: '0.0.1' }), /CANDIDATE_MISMATCH/);
  parent.scheduled = true;
  await assert.rejects(verify(), /DIFFERS/);
  parent.scheduled = false;
  result.function_parameters = '0x00';
  await assert.rejects(verify(), /DIFFERS/);
  result.function_parameters = data;
  result.result = parent.result = 'CONTRACT_REVERT_EXECUTED';
  await assert.rejects(verify(), /DID_NOT_SETTLE/);

  result.result = parent.result = 'SUCCESS';
  result.contract_id = parent.entity_id = draft.contractId = '0.0.1414040';
  const router = numberToHex(1414040, { size: 20 });
  const encode = (functionName, args) => encodeFunctionData({ abi: refillAbi, functionName, args });
  const swap = encode('exactInput', [{ path: swapPath, recipient: router, deadline: 1700000060n,
    amountIn: 100000000n, amountOutMinimum: 120000000n }]);
  result.function_parameters = encode('multicall', [[swap, encode('unwrapWHBAR', [120000000n, account])]]);
  result.to = router;
  const order = new ContractExecuteTransaction().setContractId(ContractId.fromString(draft.contractId))
    .setFunctionParameters(hexToBytes(result.function_parameters)).setTransactionId(transactionId).setGas(500000)
    .setMaxTransactionFee(Hbar.fromTinybars(10000000)).setNodeAccountIds([AccountId.fromString('0.0.3')]).freeze();
  draft.bytesBase64 = Buffer.from(order.toBytes()).toString('base64');
  draft.inputAtomic = '100000000';
  decision.trace.candidateSha256 = sha256({ network: 'testnet', bytesBase64: draft.bytesBase64 });
  const returns = amount => encodeFunctionResult({ abi: refillAbi, functionName: 'multicall', result: [
    encodeFunctionResult({ abi: refillAbi, functionName: 'exactInput', result: amount }), '0x',
  ] });
  result.call_result = returns(121000000n);
  assert.equal((await verify()).routerOutputTinybar, '121000000');
  result.call_result = returns(119999999n);
  await assert.rejects(verify(), /BELOW_MINIMUM/);
});
