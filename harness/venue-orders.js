// Testnet round trip. Query actual exposure before closing, including partial entry fills.
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { fail } from "./venues.js";
const contracts = (p) => Number(p?.contracts || 0);
export function riskSnapshot(prior, equity, allocation, day) {
  if (!(equity > 0 && Number.isFinite(equity))) fail("Account equity unavailable.");
  const peak = Math.max(equity, prior?.peak ?? equity);
  const start = prior?.day === day ? prior.start : equity;
  if (![peak,start].every(v=>Number.isFinite(v) && v>0)) fail("Account risk history unavailable.");
  return { peak,start,day,drawdownPercent:100*(peak-equity)/Math.min(allocation,peak),loss:Math.max(0,start-equity) };
}
export async function recordTestRisk(owner, plan, equity) {
  const root=join(homedir(),".config/perpwake/risk");
  await mkdir(root,{recursive:true,mode:0o700});
  const path=join(root,owner.toLowerCase()+"-hyperliquid-testnet.json");
  let prior;
  try {prior=JSON.parse(await readFile(path,"utf8"));} catch(e) {if(e.code!=="ENOENT")throw e;}
  const next=riskSnapshot(prior,equity,+plan.allocation,new Date().toISOString().slice(0,10));
  const tmp=path+"."+randomUUID();
  await writeFile(tmp,JSON.stringify(next),{mode:0o600}); await rename(tmp,path);
  if(next.loss>=Number(plan.loss) || next.drawdownPercent>=Number(plan.drawdown)) fail("Venue account loss or drawdown limit reached.");
}
export async function flatTestAccount(client,symbol) {
  const [positions, orders] = await Promise.all([
    client.fetchPositions(),
    client.fetchOpenOrders(symbol),
  ]);
  if (!Array.isArray(positions) || !Array.isArray(orders) ||
      positions.some((p) => p?.contracts == null || Number(p.contracts) !== 0) || orders.length)
    fail(
      "Use a dedicated account with verified zero positions and no outstanding orders.",
    );
}
export async function testEntry(
  client,
  market,
  plan,
  side,
  fee,
  getFresh,
  active,
  riskCheck,
) {
  await flatTestAccount(client);
  const balance = await client.fetchBalance({ type: "swap" });
  const funds = Number(balance.free?.[market.settle]);
  if(riskCheck) await riskCheck(Number(balance.total?.[market.settle]));
  if (!(funds > 0)) fail("Testnet collateral unavailable.");
  const b = await getFresh();
  if (!b || !active()) return null;
  const buy = side === "BUY";
  const px = Number(
    client.priceToPrecision(market.symbol, buy ? b.ask : b.bid),
  );
  // Unlevered notional stays within both the allocation and order cap.
  const budget = Math.min(
    +plan.allocation,
    +plan.size,
    funds / (1 + Math.max(0, fee) / 10000),
  );
  const cap =
    Math.min(budget / px, buy ? b.askSize : b.bidSize) / market.contractSize;
  const amount = Number(client.amountToPrecision(market.symbol, cap));
  if (
    !(amount > 0 && amount * px * market.contractSize <= budget) ||
    amount < (market.limits?.amount?.min || 0) ||
    amount * px * market.contractSize < (market.limits?.cost?.min || 0)
  )
    return null;
  if (!active()) return null;
  return client.createOrder(
    market.symbol,
    "limit",
    buy ? "buy" : "sell",
    amount,
    px,
    { timeInForce: "IOC" },
  );
}
export async function testExit(client, market, getFresh) {
  const positions = await client.fetchPositions([market.symbol]);
  const p = positions.find(
    (p) => p.symbol === market.symbol && contracts(p) > 0,
  );
  if (!p) return { flat: true };
  if (!["long", "short"].includes(p.side))
    fail("Check the position side on the venue.");
  const b = await getFresh();
  if (!b) return { flat: false };
  const buy = p.side === "short",
    amount = Number(
      client.amountToPrecision(
        market.symbol,
        Math.min(
          contracts(p),
          (buy ? b.askSize : b.bidSize) / market.contractSize,
        ),
      ),
    );
  if (!(amount > 0)) return { flat: false };
  const px = Number(
    client.priceToPrecision(market.symbol, buy ? b.ask : b.bid),
  );
  return {
    flat: false,
    order: await client.createOrder(
      market.symbol,
      "limit",
      buy ? "buy" : "sell",
      amount,
      px,
      { reduceOnly: true, timeInForce: "IOC" },
    ),
  };
}
