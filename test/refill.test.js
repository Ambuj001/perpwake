import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Transaction } from '@hiero-ledger/sdk';
import { decodeFunctionData, encodeFunctionResult, bytesToHex, numberToHex } from 'viem';
import { prepareRefill, refillAbi } from '../src/sponsors/refill.js';
import { swapPath } from '../src/sponsors/hedera.js';

const payer = '0.0.123';
const address = numberToHex(123, { size: 20 });
const blockTime = 1000000;
function fixture({ wrapped = '0', native = '50000000', allowance = 1000000000n, gasPrice = 1000000000n, now = blockTime } = {}) {
  const treasury = { status: 'ok', accountId: payer, address, nativeTinybar: native, wrappedTinybar: wrapped,
    sauceAtomic: '100000000', sizeQuote: { sauceAtomic: '80000000', wrappedTinybar: '160000000' } };
  return {
    clock: () => now,
    read: async () => ({ block: { chainId: 296, number: '80', timeMs: blockTime }, treasury, pool: 'fixture' }),
    client: {
      getCode: async () => '0x1234',
      readContract: async args => {
        assert.equal(args.functionName, 'allowance');
        assert.equal(args.blockNumber, 80n);
        assert.equal(args.args[0], address);
        return allowance;
      },
      call: async args => {
        assert.equal(args.account, address);
        assert.equal(args.blockNumber, 80n);
        const result = encodeFunctionResult({ abi: refillAbi, functionName: 'exactInput', result: 160000000n });
        return { data: encodeFunctionResult({ abi: refillAbi, functionName: 'multicall', result: [result, '0x'] }) };
      },
      estimateGas: async () => 500000n,
      getGasPrice: async () => gasPrice,
    },
  };
}

const decode = data => decodeFunctionData({ abi: refillAbi, data });
test('refill encodes a single capped swap into native HBAR for the original payer', async () => {
  const draft = await prepareRefill(payer, fixture());
  assert.equal(draft.status, 'UNSIGNED');
  const tx = Transaction.fromBytes(Buffer.from(draft.bytesBase64, 'base64'));
  assert.equal(tx.contractId.toString(), '0.0.1414040');
  assert.equal(tx.transactionId.accountId.toString(), payer);
  assert.equal(tx.payableAmount.toTinybars().toString(), '0');
  assert.equal(tx.gas.toString(), '600000');
  assert.equal(tx.maxTransactionFee.toTinybars().toString(), '10000000');
  const outer = decode(bytesToHex(tx.functionParameters));
  assert.equal(outer.functionName, 'multicall');
  const [first, second] = outer.args[0].map(decode);
  assert.equal(first.functionName, 'exactInput');
  const [swap] = first.args;
  assert.equal(swap.recipient.toLowerCase(), numberToHex(1414040, { size: 20 }));
  assert.equal(swap.path, swapPath);
  assert.equal(swap.amountIn, 80000000n);
  assert.equal(swap.amountOutMinimum, 158400000n);
  assert.equal(swap.deadline, 1120n);
  assert.equal(second.functionName, 'unwrapWHBAR');
  assert.equal(second.args[0], swap.amountOutMinimum);
  assert.equal(second.args[1].toLowerCase(), address);
});

test('uses the WHBAR helper for a direct refill and requires existing allowance', async () => {
  const draft = await prepareRefill(payer, fixture({ wrapped: '200000000' }));
  const tx = Transaction.fromBytes(Buffer.from(draft.bytesBase64, 'base64'));
  assert.equal(tx.contractId.toString(), '0.0.5286055');
  assert.deepEqual(decode(bytesToHex(tx.functionParameters)), { functionName: 'unwrapWhbar', args: [160000000n] });
  const denied = await prepareRefill(payer, fixture({ wrapped: '200000000', allowance: 1n }));
  assert.equal(denied.reason, 'ALLOWANCE_REQUIRED');
  assert.equal(denied.spender, numberToHex(5286055, { size: 20 }));
  assert.equal(denied.requiredAtomic, '160000000');
  assert.equal(denied.bytesBase64, undefined);
});

test('funded reserve, absent payer, stale quote and high gas yield no transaction draft', async () => {
  for (const [id, settings, reason] of [
    [undefined, {}, 'ACCOUNT_REQUIRED'],
    [payer, { native: '200000000' }, 'NATIVE_RESERVE_SUFFICIENT'],
    [payer, { now: blockTime + 70000 }, 'REFRESH_QUOTE'],
    [payer, { gasPrice: 10000000000000n }, 'GAS_EXCEEDS_POLICY'],
  ]) {
    assert.deepEqual(await prepareRefill(id, fixture(settings)), { status: 'HOLD', reason });
  }
  const opts = fixture();
  opts.client.call = async () => { throw new Error('simulation reverted'); };
  await assert.rejects(prepareRefill(payer, opts), /simulation reverted/);
});
