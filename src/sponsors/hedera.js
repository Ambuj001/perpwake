import { encodePacked, erc20Abi, isAddress, numberToHex, parseAbi } from 'viem';
import { hederaTestnet } from 'viem/chains';
import { atBlock, decimalsAt, observe, poolAt, publicReader, snapshot } from './evm.js';

const idAddress = n => numberToHex(n, { size: 20 });
export const sauce = idAddress(1183558), whbar = idAddress(15058);
const factory = idAddress(1197038), quoter = idAddress(1390002);
const fee = 3000;
const quoteAbi = parseAbi(['function quoteExactInput(bytes,uint256) returns (uint256,uint160[],uint32[],uint256)']);
export const swapPath = encodePacked(['address', 'uint24', 'address'], [sauce, fee, whbar]);
export const mirror = 'https://testnet.mirrornode.hedera.com/api/v1';
export const accountIdPattern = /^0\.0\.[1-9]\d{0,15}$/;
const HBAR = 100000000n;
// Testnet operating policy, expressed in atomic units. Posting and gas costs are considered separately.
export const budget = { floor: HBAR, target: 2n * HBAR, maxFee: HBAR / 10n,
  maxSauce: 120000000n, probeSauce: 1000000n, slippageBps: 100n, maxAgeMs: 120000 };

export function hederaReader() {
  return publicReader(hederaTestnet, process.env.HEDERA_RPC_URL || 'https://testnet.hashio.io/api');
}

export async function readHedera(accountId, client = hederaReader()) {
  if (accountId && !accountIdPattern.test(accountId)) throw new Error('INVALID_ACCOUNT_ID');
  const block = await snapshot(client, 296);
  const [pool, sauceDecimals, whbarDecimals] = await Promise.all([
    poolAt(client, block, factory, sauce, whbar, fee), decimalsAt(client, block, sauce), decimalsAt(client, block, whbar),
  ]);
  if (sauceDecimals !== 6 || whbarDecimals !== 8) throw new Error('UNEXPECTED_TOKEN_UNITS');
  const quote = async amount => {
    const [output] = await atBlock(client, block, quoter, quoteAbi, 'quoteExactInput', [swapPath, amount]);
    if (output <= 0n) throw new Error('EMPTY_QUOTE');
    return output;
  };
  const probeOut = await quote(budget.probeSauce);
  const treasury = accountId ? await observe(async () => {
    const response = await fetch(mirror + '/accounts/' + accountId, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(response.status === 404 ? 'ACCOUNT_NOT_FOUND' : 'ACCOUNT_LOOKUP_FAILED');
    const account = await response.json();
    if (account.account !== accountId || account.deleted || !isAddress(account.evm_address)) throw new Error('ACCOUNT_MISMATCH');
    const address = account.evm_address;
    const [weibar, wrapped, tokenBalance] = await Promise.all([
      client.getBalance({ address, blockNumber: BigInt(block.number) }),
      atBlock(client, block, whbar, erc20Abi, 'balanceOf', [address]),
      atBlock(client, block, sauce, erc20Abi, 'balanceOf', [address]),
    ]);
    const native = weibar / 10000000000n;
    const balances = { accountId, address, nativeTinybar: String(native), wrappedTinybar: String(wrapped), sauceAtomic: String(tokenBalance) };
    // Try held WHBAR first. For a swap, size it to the shortfall, then quote that exact size.
    const need = budget.target + budget.maxFee - native;
    if (native >= budget.floor || native < budget.maxFee || wrapped >= need || tokenBalance === 0n) return balances;
    const slippageAdjustedProbe = probeOut * (10000n - budget.slippageBps) / 10000n;
    if (slippageAdjustedProbe === 0n) throw new Error('EMPTY_QUOTE');
    const requested = (need * budget.probeSauce + slippageAdjustedProbe - 1n) / slippageAdjustedProbe;
    const input = [requested, tokenBalance, budget.maxSauce].reduce((a, b) => a < b ? a : b);
    return { ...balances, sizeQuote: { sauceAtomic: String(input), wrappedTinybar: String(await quote(input)) } };
  }) : { status: 'unconfigured', reason: 'ACCOUNT_REQUIRED' };
  return { block, pool, quoter, route: 'test SAUCE → WHBAR', feePpm: fee,
    probe: { sauceAtomic: String(budget.probeSauce), wrappedTinybar: String(probeOut) }, treasury };
}

export function treasuryDecision(observation, nowMs) {
  const hold = reason => ({ action: 'HOLD', reason, publishBudgetReady: false });
  if (observation.status !== 'ok') return hold(observation.reason ?? 'HEDERA_UNAVAILABLE');
  const age = nowMs - observation.block.timeMs;
  if (age < 0 || age > budget.maxAgeMs) return hold('STALE_HEDERA_BLOCK');
  const t = observation.treasury;
  if (t.status !== 'ok') return hold(t.reason);
  const native = BigInt(t.nativeTinybar);
  if (native >= budget.floor) return { action: 'KEEP_RESERVE', reason: 'NATIVE_RESERVE_SUFFICIENT', publishBudgetReady: true };
  if (native < budget.maxFee) return hold('INSUFFICIENT_GAS_RESERVE');
  const need = budget.target + budget.maxFee - native;
  const expiryMs = observation.block.timeMs + budget.maxAgeMs;
  if (BigInt(t.wrappedTinybar) >= need) return {
    action: 'PROPOSE_UNWRAP', accountId: t.accountId, unwrapAmountTinybar: String(need), expiryMs, publishBudgetReady: false };
  if (!t.sizeQuote) return hold('INSUFFICIENT_TREASURY_INPUT');
  const input = BigInt(t.sizeQuote.sauceAtomic);
  if (input <= 0n || input > budget.maxSauce || input > BigInt(t.sauceAtomic)) return hold('INPUT_EXCEEDS_BUDGET');
  const minOut = BigInt(t.sizeQuote.wrappedTinybar) * (10000n - budget.slippageBps) / 10000n;
  if (native + minOut - budget.maxFee < budget.floor) return hold('INSUFFICIENT_NET_REFILL');
  return { action: 'PROPOSE_SWAP_AND_UNWRAP', accountId: t.accountId, chainId: 296, pool: observation.pool,
    inputToken: '0.0.1183558', inputAtomic: String(input), minWrappedTinybar: String(minOut),
    maxFeeTinybar: String(budget.maxFee), expiryMs, publishBudgetReady: false };
}
