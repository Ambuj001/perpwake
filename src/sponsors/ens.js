import { normalize } from 'viem/ens';
import { sepolia } from 'viem/chains';
import { publicReader, snapshot } from './evm.js';

export async function discover(name, client = publicReader(sepolia, process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com')) {
  const block = await snapshot(client, 11155111);
  const resolver = sepolia.contracts.ensUniversalResolver.address;
  const code = await client.getCode({ address: resolver, blockNumber: BigInt(block.number) });
  if (!code || code === '0x') throw new Error('RESOLVER_UNAVAILABLE');
  if (!name) return { block, resolver, discovery: 'NAME_REQUIRED' };
  const normalized = normalize(name);
  if (!normalized.endsWith('.eth')) throw new Error('EXPECTED_ETH_NAME');
  const [context, endpoint] = await Promise.all(['agent-context', 'agent-endpoint[web]'].map(key =>
    client.getEnsText({ name: normalized, key, blockNumber: BigInt(block.number), universalResolverAddress: resolver })));
  if (!endpoint) return { block, resolver, name: normalized, discovery: 'ENDPOINT_UNSET' };
  let url;
  try { url = new URL(endpoint); } catch { throw new Error('INVALID_REPORT_ENDPOINT'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('INVALID_REPORT_ENDPOINT');
  // Return the name owner's published pointer for the reader. No arbitrary record URL is fetched.
  return { block, resolver, name: normalized, discovery: 'RESOLVED', context, endpoint: url.href };
}
