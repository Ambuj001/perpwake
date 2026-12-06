import { fileURLToPath } from "node:url";
// Lighter receipts are indexed by client order ID. A transaction hash is not a fill.
import { randomInt } from "node:crypto";
export const mainnetVenues = new Set([
  "hyperliquid",
  "aster",
  "paradex",
  "lighter",
  "grvt",
  "edgex",
]);
export function executableMarket(client, base) {
  const stable = ["USD", "USDT", "USDC"];
  return Object.values(client.markets).find(m =>
    m.active !== false && m.swap && m.linear && m.base === base && !m.expiry &&
    stable.includes(m.quote) && stable.includes(m.settle) && Number(m.contractSize) > 0,
  );
}
export function configureMainnet(client, v) {
  client.options.builderFee = false;
  if (client.id === "paradex" && v.paradexAccount)
    client.options.paradexAccount = v.paradexAccount;
  if (client.id === "aster" && v.walletAddress && v.privateKey) {
    const sign = client.sign.bind(client);
    client.sign = (path, api, method, params = {}, ...rest) => {
      const scope = Array.isArray(api) ? api[0] : api;
      if (scope === "fapiPrivate" || scope === "sapiPrivate")
        params = {
          ...params,
          user: v.walletAddress,
          signer: client.ethGetAddressFromPrivateKey(v.privateKey),
        };
      return sign(path, api, method, params, ...rest);
    };
  }
  if (client.id === "grvt") client.options.accountId = v.accountId;
  if (client.id !== "lighter") return;
  for (const k of [
    "accountIndex",
    "apiKeyIndex",
    "libraryPath",
    "wasmExecPath",
  ])
    client.options[k] = v[k];
  for (const [key, name] of [
    ["libraryPath", "lighter-signer.wasm"],
    ["wasmExecPath", "wasm_exec.js"],
  ])
    client.options[key] ??= fileURLToPath(
      new URL(
        "../node_modules/.cache/perpwake-mainnet/" + name,
        import.meta.url,
      ),
    );
  if (v.lighterPrivateKey)
    client.setAuthEntry(String(v.accountIndex), String(v.apiKeyIndex), {
      lighterPrivateKey: v.lighterPrivateKey,
    });
}
function amount(value) {
  if (value == null || value === "" || !Number.isFinite(Number(value)))
    throw Error("Missing mainnet collateral or unrealized profit and loss.");
  return Number(value);
}

// The unified balance on several derivatives venues is deposited cash, excluding open P&L.
export async function mainnetBalance(client, market) {
  const currency = market.settle;
  let equity, free;
  if (client.id === "paradex") {
    await client.authenticateRest();
    const a = await client.privateGetAccount();
    if (a.status !== "ACTIVE" || a.settlement_asset !== currency)
      throw Error("Paradex collateral unavailable.");
    equity = a.account_value;
    free = a.free_collateral;
  } else {
    const b = await client.fetchBalance({ type: "swap" });
    free = b.free?.[currency];
    equity = b.total?.[currency];
    if (client.id === "grvt") {
      if (b.info.settle_currency !== currency)
        throw Error("Unexpected GRVT settlement.");
      equity = b.info.total_equity;
      free = b.info.available_balance;
    } else if (client.id === "lighter") {
      const a = b.info.accounts.find(
        (a) =>
          String(a.index ?? a.account_index) ===
          String(client.options.accountIndex),
      );
      equity =
        amount(a.collateral) +
        a.positions.reduce((total, p) => total + amount(p.unrealized_pnl), 0);
      free = a.available_balance;
    } else if (client.id === "aster") {
      const positions = await client.fetchPositions([market.symbol]);
      equity =
        amount(equity) +
        positions.reduce(
          (total, p) =>
            amount(p.contracts) === 0 ? total : total + amount(p.unrealizedPnl),
          0,
        );
    }
  }
  return { equity: amount(equity), free: amount(free) };
}
export async function mainnetChecks(client, market, feeBudget) {
  const lighter = client.id === "lighter";
  if (lighter) {
    const o = client.options;
    if (
      !Number.isSafeInteger(o.accountIndex) ||
      o.accountIndex < 0 ||
      !Number.isInteger(o.apiKeyIndex) ||
      o.apiKeyIndex < 4 ||
      o.apiKeyIndex > 254 ||
      !o.libraryPath ||
      !o.wasmExecPath ||
      !client.getLighterPrivateKey(
        String(o.accountIndex),
        String(o.apiKeyIndex),
      )
    )
      throw Error("Lighter signer configuration incomplete.");
    // Authenticate before accepting a user mandate. Check all-market pending count as well as the selected order book.
    const bal = await client.fetchBalance({ type: "swap" });
    const a = bal.info.accounts.find(
      (a) => String(a.index ?? a.account_index) === String(o.accountIndex),
    );
    if (String(a?.pending_order_count) !== "0")
      throw Error("Lighter requires a flat dedicated account.");
    await client.fetchOpenOrders(market.symbol);
  }
  if (
    !lighter &&
    (!client.has.fetchOrder ||
      !client.features?.swap?.linear?.createOrder?.timeInForce?.IOC)
  )
    throw Error("Private IOC lookup unavailable.");
  if (client.has.fetchTradingFee)
    return (await client.fetchTradingFee(market.symbol)).taker;
  if (
    !["grvt", "lighter", "edgex"].includes(client.id) ||
    !Number.isFinite(feeBudget) ||
    feeBudget < 6 ||
    feeBudget > 100
  )
    throw Error("Configure an account taker fee budget in basis points.");
  return Math.max(feeBudget / 10000, market.taker ?? 0);
}
export async function submitIOC(client, market, side, units, px, reduceOnly) {
  const lighter = client.id === "lighter";
  const submittedAt = Date.now();
  const clientOrderId = lighter ? randomInt(1, 2147483647) : undefined;
  const order = await client.createOrder(
    market.symbol,
    "limit",
    side,
    units,
    px,
    { timeInForce: "IOC", reduceOnly, ...(lighter ? { clientOrderId } : {}) },
  );
  if (!lighter && !order.id) throw Error("Missing venue receipt");
  let final = order;
  for (
    let i = 0;
    i < 12 &&
    !["closed", "canceled", "expired", "rejected"].includes(final.status);
    i++
  ) {
    await new Promise((r) => setTimeout(r, 250));
    if (lighter) {
      const rows = await client.fetchClosedOrders(
        market.symbol,
        undefined,
        100,
      );
      final =
        rows.find(
          (o) =>
            String(o.clientOrderId) === String(clientOrderId) &&
            o.id &&
            Number.isFinite(o.timestamp) &&
            o.timestamp >= submittedAt - 2000 &&
            o.symbol === market.symbol &&
            o.side === side &&
            Number(o.amount) === units,
        ) ?? order;
    } else final = await client.fetchOrder(order.id, market.symbol);
  }
  return final;
}
