import { createPublicClient, erc20Abi, http, parseAbi, zeroAddress } from 'viem';

export const poolAbi = parseAbi(['function getPool(address,address,uint24) view returns (address)']);

export function publicReader(chain, endpoint) {
  return createPublicClient({ chain, transport: http(endpoint, { timeout: 8000, retryCount: 0 }), ccipRead: false });
}

export async function snapshot(client, expectedChain) {
  const [chainId, block] = await Promise.all([client.getChainId(), client.getBlock()]);
  if (chainId !== expectedChain) throw new Error('WRONG_NETWORK');
  if (block.number == null || !block.hash) throw new Error('INCOMPLETE_BLOCK');
  return { chainId, number: String(block.number), hash: block.hash, timeMs: Number(block.timestamp) * 1000 };
}

export async function atBlock(client, block, address, abi, functionName, args = []) {
  return client.readContract({ address, abi, functionName, args, blockNumber: BigInt(block.number) });
}

export async function poolAt(client, block, factory, base, quote, fee) {
  const pool = await atBlock(client, block, factory, poolAbi, 'getPool', [base, quote, fee]);
  if (pool === zeroAddress) throw new Error('POOL_UNAVAILABLE');
  return pool;
}

export async function decimalsAt(client, block, token) {
  return atBlock(client, block, token, erc20Abi, 'decimals');
}

// Only fixed diagnostic codes are published. Transport errors may contain credentials in RPC URLs.
export async function observe(fn) {
  try { return { status: 'ok', ...await fn() }; }
  catch (error) {
    const reason = /^[A-Z][A-Z_]{2,60}$/.test(error.message) ? error.message : 'READ_FAILED';
    return { status: 'unavailable', reason };
  }
}
