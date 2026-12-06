#!/usr/bin/env node
// PerpWake local MCP server (stdio). Run: npm run mcp
// Adds Hyperliquid TESTNET trading tools to the read-only data tools.
// Keys stay on this computer, in environment variables:
//   PERPWAKE_HL_TESTNET_WALLET  your Hyperliquid testnet account address (0x…)
//   PERPWAKE_HL_TESTNET_KEY     a Hyperliquid testnet API-wallet private key (can trade, cannot withdraw)
//   PERPWAKE_MCP_MAX_ORDER_USD  optional hard cap per order, default 250
import { createInterface } from "node:readline";
import { createServer } from "../src/mcp/tools.js";

const MAX_ORDER = Number(process.env.PERPWAKE_MCP_MAX_ORDER_USD) || 250;
let exchange = null;

async function hl() {
  const wallet = process.env.PERPWAKE_HL_TESTNET_WALLET, key = process.env.PERPWAKE_HL_TESTNET_KEY;
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet || "") || !key)
    throw new Error("Testnet trading is off. Set PERPWAKE_HL_TESTNET_WALLET and PERPWAKE_HL_TESTNET_KEY (a Hyperliquid testnet API wallet) and restart the MCP server.");
  if (!exchange) {
    const ccxt = (await import("ccxt")).default;
    exchange = new ccxt.hyperliquid({ walletAddress: wallet, privateKey: key, enableRateLimit: true, timeout: 10000 });
    exchange.setSandboxMode(true); // testnet only — there is no switch to mainnet in this server
    await exchange.loadMarkets();
  }
  return exchange;
}

function symbolFor(ex, coin) {
  const symbol = String(coin || "").toUpperCase() + "/USDC:USDC";
  if (!ex.markets[symbol]) throw new Error(coin + " is not listed on Hyperliquid testnet.");
  return symbol;
}

const trade = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };

const testnetTools = [
  {
    name: "testnet_account",
    description: "Hyperliquid TESTNET account: USDC balance, open positions and open orders.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: true },
    async handler() {
      const ex = await hl();
      const [balance, positions, orders] = await Promise.all([ex.fetchBalance({ type: "swap" }), ex.fetchPositions(), ex.fetchOpenOrders()]);
      return { network: "hyperliquid-testnet", usdc_total: balance.total?.USDC ?? null, usdc_free: balance.free?.USDC ?? null, max_order_usd: MAX_ORDER,
        positions: positions.filter((p) => Number(p.contracts)).map((p) => ({ coin: p.symbol.split("/")[0], side: p.side, size: p.contracts, entry: p.entryPrice, mark: p.markPrice, unrealized_pnl: p.unrealizedPnl, liquidation: p.liquidationPrice })),
        open_orders: orders.map((o) => ({ id: o.id, coin: o.symbol.split("/")[0], side: o.side, amount: o.amount, price: o.price })) };
    },
  },
  {
    name: "testnet_place_order",
    description: `Place a market order on Hyperliquid TESTNET (test USDC only). Size is in USD notional, capped at $${MAX_ORDER}. Use it for one leg of a plan from find_carry_opportunities; confirm the fill with testnet_account.`,
    inputSchema: { type: "object", required: ["coin", "side", "size_usd"], properties: {
      coin: { type: "string" }, side: { type: "string", enum: ["buy", "sell"] }, size_usd: { type: "number", exclusiveMinimum: 0 },
      reduce_only: { type: "boolean", default: false }, max_slippage_bps: { type: "number", default: 50, minimum: 1, maximum: 300 } } },
    annotations: trade,
    async handler({ coin, side, size_usd, reduce_only = false, max_slippage_bps = 50 }) {
      if (!(size_usd > 0) || size_usd > MAX_ORDER) throw new Error(`size_usd must be between 0 and ${MAX_ORDER}.`);
      if (!["buy", "sell"].includes(side)) throw new Error("side must be buy or sell.");
      const ex = await hl();
      const symbol = symbolFor(ex, coin);
      const ticker = await ex.fetchTicker(symbol);
      const mid = Number(ticker.last || ticker.close || ticker.info?.markPx);
      if (!(mid > 0)) throw new Error("No testnet price for " + coin + ".");
      const amount = Number(ex.amountToPrecision(symbol, size_usd / mid));
      if (!(amount > 0)) throw new Error("Order is below the minimum size for " + coin + ".");
      const worst = mid * (side === "buy" ? 1 + max_slippage_bps / 10000 : 1 - max_slippage_bps / 10000);
      ex.options.defaultSlippage = max_slippage_bps / 10000;
      const order = await ex.createOrder(symbol, "market", side, amount, worst, { reduceOnly: reduce_only });
      return { network: "hyperliquid-testnet", coin, side, requested_usd: size_usd, amount, reference_price: mid, order_id: order.id, status: order.status, filled: order.filled ?? null, average: order.average ?? null };
    },
  },
  {
    name: "testnet_close_position",
    description: "Close an open Hyperliquid TESTNET position for one coin with a reduce-only market order.",
    inputSchema: { type: "object", required: ["coin"], properties: { coin: { type: "string" }, max_slippage_bps: { type: "number", default: 50 } } },
    annotations: trade,
    async handler({ coin, max_slippage_bps = 50 }) {
      const ex = await hl();
      const symbol = symbolFor(ex, coin);
      const position = (await ex.fetchPositions([symbol])).find((p) => p.symbol === symbol && Number(p.contracts));
      if (!position) return { coin, closed: false, note: "No open position." };
      const ticker = await ex.fetchTicker(symbol);
      const mid = Number(ticker.last || ticker.close);
      const side = position.side === "long" ? "sell" : "buy";
      ex.options.defaultSlippage = max_slippage_bps / 10000;
      const order = await ex.createOrder(symbol, "market", side, Number(position.contracts), mid, { reduceOnly: true });
      return { network: "hyperliquid-testnet", coin, closed: true, side, amount: position.contracts, order_id: order.id, status: order.status };
    },
  },
  {
    name: "testnet_cancel_orders",
    description: "Cancel all open Hyperliquid TESTNET orders, optionally for one coin.",
    inputSchema: { type: "object", properties: { coin: { type: "string" } } },
    annotations: trade,
    async handler({ coin } = {}) {
      const ex = await hl();
      const orders = await ex.fetchOpenOrders(coin ? symbolFor(ex, coin) : undefined);
      for (const o of orders) await ex.cancelOrder(o.id, o.symbol);
      return { network: "hyperliquid-testnet", cancelled: orders.length };
    },
  },
];

const handle = createServer({ name: "perpwake-local", extraTools: testnetTools });
const rl = createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); }
  catch { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"); return; }
  const reply = await handle(message);
  if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
});
process.stderr.write("PerpWake MCP (local, Hyperliquid testnet) ready on stdio.\n");
