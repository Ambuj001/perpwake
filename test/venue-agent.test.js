import {quote,getContract} from "../harness/venues.js";
import test from "node:test";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";

import { referenceEdges } from "../harness/quote-currency.js";
import {
  riskSnapshot,
  flatTestAccount,
  testEntry,
  testExit,
} from "../harness/venue-orders.js";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

test("pure public data cannot unlock a venue account, and a signature is single use", async () => {
  const prior = process.env.PERPWAKE_VENUES_FILE;
  process.env.PERPWAKE_VENUES_FILE=join(tmpdir(),randomUUID(), "venues.json");
  const {venueAccess,checkGrant}=await import("../harness/venues.js?isolated-test");
  if(prior===undefined) delete process.env.PERPWAKE_VENUES_FILE; else process.env.PERPWAKE_VENUES_FILE=prior;
  const wallet = privateKeyToAccount(generatePrivateKey()),
    owner = wallet.address;
  const { message } = await venueAccess("challenge", { owner });
  const signature = await wallet.signMessage({ message });
  const other = privateKeyToAccount(generatePrivateKey());
  await assert.rejects(
    venueAccess("unlock", { owner: other.address, signature }),
  );
  const { grant } = await venueAccess("unlock", { owner, signature });
  assert.equal(checkGrant({ owner, grant }), owner.toLowerCase());
  assert.throws(() => checkGrant({ owner: other.address, grant }));
  await assert.rejects(venueAccess("unlock", { owner, signature }));
});
const market = {
  symbol: "BTC/USDC:USDC",
  swap: true,
  linear: true,
  quote: "USDC",
  settle: "USDC",
  contractSize: 0.01,
};
test("venue quotes preserve exchange time and convert contracts to base quantity", () => {
  const b = { timestamp: 100, bids: [[90, 10]], asks: [[92, 8]] };
  assert.equal(quote(b, market, 110).askSize, 0.08);
  assert.equal(quote(b, market, 110).eventUs, 100000);
  assert.equal(quote({ ...b, timestamp: null }, market), null);
  assert.throws(() =>
    getContract({ markets: { x: { ...market, swap: false } } }, "x"),
  );
  const [e] = referenceEdges({ bid: 100, ask: 102 }, [{ bid: 103, ask: 104 }], {
    bid: 0.99,
    ask: 1.01,
  });
  assert.equal(e.buy, 10000 * (103 / 1.01 / 102 - 1));
  assert.equal(e.sell, 10000 * (100 / (104 / 0.99) - 1));
});
test("testnet entry obeys caps and a revoked mandate, exit uses confirmed exposure only", async () => {
  const orders = [];
  const client = {
    fetchOpenOrders: async () => [],
    fetchPositions: async () => [],
    fetchBalance: async () => ({ free: { USDC: 100 } }),
    amountToPrecision: (_, n) => String(Math.floor(n * 100) / 100),
    priceToPrecision: (_, n) => String(n),
    createOrder: async (...args) => {
      orders.push(args);
      return { id: "receipt" };
    },
  };
  const fresh = async () => ({ bid: 99, ask: 100, bidSize: 2, askSize: 2 });
  const config = { allocation: 40, size: 15 };
  assert.equal(
    await testEntry(client, market, config, "BUY", 4, fresh, () => false),
    null,
  );
  await testEntry(client, market, config, "BUY", 4, fresh, () => true);
  assert.equal(orders.length, 1);
  assert.equal(orders[0][3], 15);
  assert.equal(orders[0][5].timeInForce, "IOC");
  assert.deepEqual(await testExit(client, market, fresh), { flat: true });
  client.fetchPositions = async () => [
    { symbol: market.symbol, side: "long", contracts: 3 },
  ];
  await assert.rejects(flatTestAccount(client));
  await testExit(client, market, fresh);
  assert.equal(orders[1][3], 3);
  assert.equal(orders[1][2], "sell");
  assert.equal(orders[1][5].reduceOnly, true);
});

test("testnet account risk retains peak equity and resets the daily baseline",()=>{
  const d=riskSnapshot({peak:100,start:99,day:"day1"},90,50,"day1"); assert.equal(d.loss,9);assert.equal(d.drawdownPercent,20);
  assert.equal(riskSnapshot(d,89,50,"day2").loss,0);assert.throws(()=>riskSnapshot(d,NaN,50,"day2"));
});
