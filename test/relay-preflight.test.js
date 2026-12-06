import { test } from "node:test";
import assert from "node:assert/strict";
import { preflightArbitrage } from "../harness/account-preflight.js";

const plan = { ids: ["aster", "lighter"], owner: "test-owner", base: "ETH" };

test("every chosen venue must pass preflight for the selected contract", async () => {
  const checks = [];
  const accounts = await preflightArbitrage(plan, async (id, owner, base) => {
    checks.push([id, owner, base]);
    return { enabled: true, free: 100 };
  });
  assert.deepEqual(checks, [["aster", "test-owner", "ETH"], ["lighter", "test-owner", "ETH"]]);
  assert.deepEqual(accounts.map(account => account.venue), plan.ids);
});

test("automatic selection validates both baseline accounts and rejects an unavailable leg", async () => {
  await assert.rejects(preflightArbitrage({ ...plan, base: "ALL" }, async (id, owner, base) => {
    assert.equal(base, "BTC");
    return { enabled: id === "aster" };
  }), /Mainnet preflight failed for lighter/);
});
