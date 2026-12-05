import { clientFor, fail } from "./venues.js";
import {
  mainnetBalance,
  mainnetChecks,
  mainnetVenues,
} from "./mainnet-orders.js";
import { flatTestAccount } from "./venue-orders.js";
export async function accountPreflight(id, owner) {
  if (!mainnetVenues.has(id)) fail("Unsupported mainnet venue.");
  const { client, allowArbitrage, feeBudget } = await clientFor(id, owner);
  if (!allowArbitrage) return { enabled: false };
  await client.loadMarkets();
  const m = Object.values(client.markets).find(
    (m) =>
      m.base === "BTC" && m.swap && m.linear && m.active !== false && !m.expiry,
  );
  if (!m) throw Error("Mainnet preflight incomplete.");
  const rate = await mainnetChecks(client, m, feeBudget);
  if (!Number.isFinite(rate)) throw Error("Mainnet preflight incomplete.");
  await flatTestAccount(client, id === "lighter" ? m.symbol : undefined);
  const balance = await mainnetBalance(client, m);
  if (!(balance.free > 0 && balance.equity > 0))
    throw Error("Mainnet preflight incomplete.");
  return {
    enabled: true,
    contract: m.symbol,
    feeBps: rate * 10000,
    settle: m.settle,
    free: balance.free,
  };
}
