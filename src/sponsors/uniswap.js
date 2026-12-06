import { defineChain, parseAbi, parseUnits } from 'viem';
import { bsc, mainnet } from 'viem/chains';
import { atBlock, decimalsAt, observe, poolAt, publicReader, snapshot } from './evm.js';

const robinhood = defineChain({ id: 4663, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.mainnet.chain.robinhood.com'] } } });
const ethFactory = '0x1F98431c8aD98523631AE4a59f267346ea31F984';
const ethQuoter = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e';
const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const main = { chain: mainnet, factory: ethFactory, quoter: ethQuoter, quoteToken: usdc, quoteSymbol: 'USDC', quoteDecimals: 6 };
const pegged = { chain: bsc, factory: '0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7', quoter: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077',
  quoteToken: '0x55d398326f99059fF775485246999027B3197955', quoteSymbol: 'Binance-Peg USDT', quoteDecimals: 18 };
const routes = {
  'SOL-USD': { ...pegged, token: '0x570A5D26f7765Ecb712C0924E4De545B89fD43dF', tokenSymbol: 'Binance-Peg SOL', decimals: 18, fee: 10000, size: '1' },
  'XRP-USD': { ...pegged, token: '0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE', tokenSymbol: 'Binance-Peg XRP', decimals: 18, fee: 3000, size: '50' },
  'DOGE-USD': { ...pegged, token: '0xbA2aE424d960c26247Dd6c32edC70B295c744C43', tokenSymbol: 'Binance-Peg DOGE', decimals: 8, fee: 10000, size: '500' },
  'ETH-USD': { ...main, token: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', tokenSymbol: 'WETH', decimals: 18, fee: 500, size: '0.1' },
  'BTC-USD': { ...main, token: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', tokenSymbol: 'WBTC', decimals: 8, fee: 3000, size: '0.002' },
  'NVDA-USD': { chain: robinhood, factory: '0x1f7d7550B1b028f7571E69A784071F0205FD2EfA', quoter: '0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7',
    quoteToken: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', quoteSymbol: 'USDG', quoteDecimals: 6,
    token: '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec', tokenSymbol: 'Robinhood NVDA token', decimals: 18, fee: 500, size: '1' },
};
const abi = parseAbi(['function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256,uint160,uint32,uint256)']);

// Report the additional haircut at ten times the small size using the same pool and block.
export function depthCheck(small, large) {
  if (small <= 0n || large <= 0n) throw new Error('EMPTY_QUOTE');
  const expected = 10n * small;
  const loss = expected > large ? expected - large : 0n;
  const impactBps = Number((loss * 10000n + expected - 1n) / expected);
  return { impactBps, assessment: impactBps > 10 ? 'DEPTH_WARNING' : 'WITHIN_10_BPS' };
}

export const uniswapMarketIds = Object.freeze(Object.keys(routes));

export function uniswapQuoteSizes(defaultSize, decimals, exactSize) {
  if (exactSize === undefined) {
    const size = parseUnits(defaultSize, decimals);
    return [size, size * 10n];
  }
  if (typeof exactSize !== 'string' || !/^\d+(?:\.\d+)?$/.test(exactSize) ||
      (exactSize.split('.')[1]?.length ?? 0) > decimals) throw new Error('INVALID_SIZE');
  const size = parseUnits(exactSize, decimals);
  if (size < 10n) throw new Error('INVALID_SIZE');
  return [size / 10n, size];
}

export async function readUniswap(marketIds, { exactSize } = {}) {
  const mainRpc = publicReader(mainnet, process.env.ETH_RPC_URL || 'https://ethereum-rpc.publicnode.com');
  const robinRpc = publicReader(robinhood, process.env.ROBINHOOD_RPC_URL || robinhood.rpcUrls.default.http[0]);
  const clients = new Map([[1, mainRpc], [4663, robinRpc], [56, publicReader(bsc, process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com')]]);
  const blocks = new Map();
  return Object.fromEntries(await Promise.all(marketIds.map(async market => {
    const route = Object.hasOwn(routes, market) ? routes[market] : null;
    if (!route) return [market, { status: 'unsupported', reason: 'NO_VERIFIED_SPOT_ROUTE' }];
    const client = clients.get(route.chain.id);
    return [market, await observe(async () => {
      const sizes = uniswapQuoteSizes(route.size, route.decimals, exactSize);
      if (!blocks.has(route.chain.id)) blocks.set(route.chain.id, snapshot(client, route.chain.id));
      const block = await blocks.get(route.chain.id);
      const [pool, baseDecimals, quoteDecimals] = await Promise.all([
        poolAt(client, block, route.factory, route.token, route.quoteToken, route.fee),
        decimalsAt(client, block, route.token), decimalsAt(client, block, route.quoteToken),
      ]);
      if (baseDecimals !== route.decimals || quoteDecimals !== route.quoteDecimals) throw new Error('UNEXPECTED_TOKEN_UNITS');
      const outs = await Promise.all(sizes.map(async amountIn => (await atBlock(client, block, route.quoter, abi,
        'quoteExactInputSingle', [{ tokenIn: route.token, tokenOut: route.quoteToken, amountIn, fee: route.fee, sqrtPriceLimitX96: 0n }]))[0]));
      return { block, pool, quoter: route.quoter, feePpm: route.fee,
        base: { symbol: route.tokenSymbol, address: route.token, decimals: baseDecimals },
        quote: { symbol: route.quoteSymbol, address: route.quoteToken, decimals: quoteDecimals },
        sizes: sizes.map((v,i) => ({ inAtomic: String(v), outAtomic: String(outs[i]) })),
        ...(exactSize === undefined ? depthCheck(...outs) : {}) };
    })];
  })));
}
