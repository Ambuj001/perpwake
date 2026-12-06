import { clientFor, fail } from "./venues.js";
import {
  executableMarket,
  mainnetBalance,
  mainnetChecks,
  mainnetVenues,
} from "./mainnet-orders.js";
import { flatTestAccount } from "./venue-orders.js";
export async function accountPreflight(id, owner, base = "BTC", network = "mainnet") {
  if (!mainnetVenues.has(id)) fail("Unsupported mainnet venue.");
  const { client, allowArbitrage, feeBudget } = await clientFor(id, owner, network);
  if (!allowArbitrage) return { enabled: false };
  await client.loadMarkets();
  const m = executableMarket(client, base);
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


// An automatic-market session verifies a baseline contract first, then repeats
// the private checks on the exact selected contract before placing an order.
export async function preflightArbitrage({ids, owner, base, network}, check = accountPreflight) {
  const baseline = base === "ALL" ? "BTC" : base;
  const results = await Promise.allSettled(ids.map(id => check(id, owner, baseline, network)));
  const rejected = ids.filter((_, index) =>
    results[index].status === "rejected" || !results[index].value.enabled,
  );
  if (rejected.length) fail((network === "testnet" ? "Testnet" : "Mainnet") + " preflight failed for " + rejected.join(", ") +
    ". Check dedicated account credentials, collateral, fees and open positions.");
  return results.map((result, index) => ({venue: ids[index], ...result.value}));
}
