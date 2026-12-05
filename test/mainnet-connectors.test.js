import { test } from "node:test";
import assert from "node:assert/strict";
import { EdgeX } from "../harness/edgex.js";
import {
  submitIOC,
  mainnetBalance,
  mainnetChecks,
  mainnetVenues,
} from "../harness/mainnet-orders.js";
import { rankRoutes, arbDefaults } from "../src/arbitrage.js";
test("edgeX IOC uses the actual order ID, cumulative matched units and native reduce-only flag", async () => {
  const client = new EdgeX({});
  const symbol = "BTC/USDC:USDC";
  client.markets = { [symbol]: { id: "30000001" } };
  client.call = async (action, args) => {
    if (action === "submit") {
      assert.equal(args.reduce_only, true);
      assert.equal(args.side, "SELL");
      return { orderId: "100" };
    }
    assert.equal(args.id, "100");
    return [
      {
        id: "100",
        contractId: "30000001",
        status: "CANCELED",
        cumFillSize: "0.02",
        cumFillValue: "800",
      },
    ];
  };
  const r = await submitIOC(client, { symbol }, "sell", 0.03, 40000, true);
  assert.equal(r.filled, 0.02);
  assert.equal(r.average, 40000);
});
test("Lighter reconciles the client order ID and ignores unrelated fills", async () => {
  let code;
  const symbol = "BTC/USDC:USDC";
  const client = {
    id: "lighter",
    async createOrder(s, t, side, n, p, opts) {
      assert.equal(opts.timeInForce, "IOC");
      code = opts.clientOrderId;
      return { id: undefined };
    },
    async fetchClosedOrders() {
      return [
        {
          id: "a",
          clientOrderId: "other",
          symbol,
          side: "buy",
          amount: 0.1,
          filled: 0.1,
          status: "closed",
        },
        {
          id: "b",
          timestamp: Date.now(),
          clientOrderId: String(code),
          symbol,
          side: "buy",
          amount: 0.1,
          filled: 0.04,
          status: "canceled",
        },
      ];
    },
  };
  assert.equal(
    (await submitIOC(client, { symbol }, "buy", 0.1, 40000, false)).filled,
    0.04,
  );
});
test("GRVT rejects unspecified fees and uses a conservative configured budget", async () => {
  const client = {
    id: "grvt",
    has: { fetchOrder: true },
    features: {
      swap: { linear: { createOrder: { timeInForce: { IOC: true } } } },
    },
  };
  await assert.rejects(mainnetChecks(client, { taker: 0.0003 }, undefined));
  assert.equal(await mainnetChecks(client, { taker: 0.0008 }, 6), 0.0008);
  assert.equal(mainnetVenues.size, 6);
});
test("Vector requires directional agreement even when Relay sees a large price gap", () => {
  const time = Date.now();
  const q = {
    base: "BTC",
    currency: "USDT",
    bidSize: 9,
    askSize: 9,
    time,
    received: time,
    fee: 6,
  };
  const dex = {
    ...q,
    venue: "Aster",
    kind: "dex",
    bid: 100,
    ask: 100.01,
    motion: -15,
  };
  const cex = {
    ...q,
    venue: "Bybit",
    kind: "reference",
    bid: 102,
    ask: 102.01,
    motion: 45,
  };
  const rows = rankRoutes([dex, cex], {}, time, {
    ...arbDefaults,
    trend: true,
  });
  assert.ok(rows.every((r) => !r.leaderConfirmed));
  dex.motion = 40;
  assert.ok(
    rankRoutes([dex, cex], {}, time, { ...arbDefaults, trend: true }).some(
      (r) => r.sign === 1 && r.net > 0 && r.leaderConfirmed,
    ),
  );
});

test("mainnet risk uses Lighter open losses and Paradex available collateral", async () => {
  const market = { settle: "USDC" };
  const account = {
    index: 3,
    collateral: "100",
    available_balance: "50",
    positions: [{ unrealized_pnl: "-20" }],
  };
  const client = {
    id: "lighter",
    options: { accountIndex: 3 },
    fetchBalance: async () => ({ info: { accounts: [account] } }),
  };
  assert.deepEqual(await mainnetBalance(client, market), {
    equity: 80,
    free: 50,
  });
  delete account.positions[0].unrealized_pnl;
  await assert.rejects(mainnetBalance(client, market));
  const paradex = {
    id: "paradex",
    authenticateRest: async () => {},
    privateGetAccount: async () => ({
      settlement_asset: "USDC",
      status: "ACTIVE",
      account_value: "230",
      free_collateral: "40",
    }),
  };
  assert.deepEqual(await mainnetBalance(paradex, market), {
    equity: 230,
    free: 40,
  });
});
