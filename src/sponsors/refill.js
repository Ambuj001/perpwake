import { AccountId, ContractExecuteTransaction, ContractId, Hbar, TransactionId } from '@hiero-ledger/sdk';
import { decodeFunctionResult, encodeFunctionData, erc20Abi, hexToBytes, numberToHex, parseAbi } from 'viem';
import { pathToFileURL } from 'node:url';
import { accountIdPattern, budget, hederaReader, readHedera, sauce, swapPath, treasuryDecision, whbar } from './hedera.js';
import { atBlock } from './evm.js';

const router = { id: '0.0.1414040', address: numberToHex(1414040, { size: 20 }) };
const helper = { id: '0.0.5286055', address: numberToHex(5286055, { size: 20 }) };
export const refillAbi = parseAbi([
  'function exactInput((bytes path,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum) params) payable returns (uint256)',
  'function unwrapWHBAR(uint256 amountMinimum,address recipient) payable',
  'function multicall(bytes[] data) payable returns (bytes[] results)',
  'function unwrapWhbar(uint256 amount)',
]);
const encode = (functionName, args) => encodeFunctionData({ abi: refillAbi, functionName, args });
const hold = reason => ({ status: 'HOLD', reason });

// Reads a fresh testnet observation. A caller supplies only the public payer ID.
export async function prepareRefill(payer, { client = hederaReader(), read = readHedera, clock = Date.now } = {}) {
  if (!payer) return hold('ACCOUNT_REQUIRED');
  if (!accountIdPattern.test(payer)) throw new Error('INVALID_ACCOUNT_ID');
  const observed = { status: 'ok', ...await read(payer, client) };
  const decision = treasuryDecision(observed, clock());
  if (decision.action !== 'PROPOSE_UNWRAP' && decision.action !== 'PROPOSE_SWAP_AND_UNWRAP') {
    return hold(decision.reason ?? decision.action);
  }
  const { treasury, block } = observed;
  if (block.chainId !== 296 || treasury.accountId !== payer) throw new Error('ACCOUNT_OR_NETWORK_MISMATCH');
  const isSwap = decision.action === 'PROPOSE_SWAP_AND_UNWRAP';
  const contract = isSwap ? router : helper;
  const token = isSwap ? sauce : whbar;
  const input = BigInt(isSwap ? decision.inputAtomic : decision.unwrapAmountTinybar);
  const blockNumber = BigInt(block.number);
  const [code, allowance] = await Promise.all([
    client.getCode({ address: contract.address, blockNumber }),
    atBlock(client, block, token, erc20Abi, 'allowance', [treasury.address, contract.address]),
  ]);
  if (!code || code === '0x') return hold('CONTRACT_UNAVAILABLE');
  if (allowance < input) return { ...hold('ALLOWANCE_REQUIRED'), token, spender: contract.address, requiredAtomic: String(input) };

  let data;
  if (isSwap) {
    const minOut = BigInt(decision.minWrappedTinybar);
    data = encode('multicall', [
      [encode('exactInput', [{ path: swapPath, recipient: router.address, deadline: BigInt(Math.floor(decision.expiryMs / 1000)),
        amountIn: input, amountOutMinimum: minOut }]), encode('unwrapWHBAR', [minOut, treasury.address])],
    ]);
  } else {
    data = encode('unwrapWhbar', [input]);
  }
  const request = { account: treasury.address, to: contract.address, data, value: 0n, blockNumber };
  const [simulation, gasEstimate, gasPrice] = await Promise.all([client.call(request), client.estimateGas(request), client.getGasPrice()]);
  if (isSwap) {
    const parts = decodeFunctionResult({ abi: refillAbi, functionName: 'multicall', data: simulation.data });
    if (parts.length !== 2 || decodeFunctionResult({ abi: refillAbi, functionName: 'exactInput', data: parts[0] }) < BigInt(decision.minWrappedTinybar)) {
      return hold('SIMULATED_OUTPUT_TOO_LOW');
    }
  }
  const gasLimit = (gasEstimate * 12n + 9n) / 10n;
  const gasTinybar = (gasLimit * gasPrice + 9999999999n) / 10000000000n;
  if (gasPrice <= 0n || gasLimit <= 0n || gasLimit > 2000000n || gasTinybar > budget.maxFee) return hold('GAS_EXCEEDS_POLICY');
  if (clock() + 65000 > decision.expiryMs) return hold('REFRESH_QUOTE');
  const tx = new ContractExecuteTransaction().setContractId(ContractId.fromString(contract.id))
    .setFunctionParameters(hexToBytes(data)).setGas(Number(gasLimit)).setPayableAmount(new Hbar(0))
    .setTransactionId(TransactionId.generate(AccountId.fromString(payer))).setNodeAccountIds([AccountId.fromString('0.0.3')])
    .setTransactionValidDuration(60).setMaxTransactionFee(Hbar.fromTinybars(String(budget.maxFee))).freeze();
  return { status: 'UNSIGNED', network: 'testnet', payer, recipient: treasury.address, contractId: contract.id,
    decision, block, reserveBeforeTinybar: treasury.nativeTinybar, reviewByMs: Number(tx.transactionId.validStart.seconds.toString()) * 1000 + 60000,
    inputAtomic: String(input), gasLimit: Number(gasLimit), estimatedGasTinybar: String(gasTinybar),
    maxTransactionFeeTinybar: String(budget.maxFee), transactionId: tx.transactionId.toString(),
    bytesBase64: Buffer.from(tx.toBytes()).toString('base64') };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: HEDERA_ACCOUNT_ID=0.0.… npm run agent:prepare-refill');
    console.log(JSON.stringify(await prepareRefill(process.env.HEDERA_ACCOUNT_ID), null, 2));
  } catch (error) {
    console.error(/^[A-Z_]+$/.test(error.message) ? error.message : 'Testnet preflight failed. No draft was produced.');
    process.exitCode = 1;
  }
}
