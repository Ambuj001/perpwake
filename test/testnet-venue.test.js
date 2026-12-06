import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("testnet client never falls back to mainnet or accepts an unconfigured venue", async () => {
  const root = await mkdtemp(join(tmpdir(), "perpwake-testnet-"));
  const owner = "0x" + "a".repeat(40);
  const prior = process.env.PERPWAKE_VENUES_FILE;
  process.env.PERPWAKE_VENUES_FILE = join(root, "venues.json");
  try {
    await writeFile(process.env.PERPWAKE_VENUES_FILE, JSON.stringify({
      owner,
      venues: {
        hyperliquid: { sandbox: true, allowTestOrders: true },
        paradex: { sandbox: true, allowTestOrders: true },
        aster: { sandbox: false, allowArbitrage: true },
      },
    }), {mode: 0o600});
    const { clientFor } = await import("../harness/venues.js");
    const hyper = await clientFor("hyperliquid", owner, "testnet");
    const para = await clientFor("paradex", owner, "testnet");
    assert.equal(hyper.client.urls.api.private, "https://api.hyperliquid-testnet.xyz");
    assert.match(para.client.urls.api.v1, /^https:\/\/api\.testnet\./);
    assert.equal(hyper.sandbox && hyper.allowArbitrage, true);
    await assert.rejects(clientFor("hyperliquid", owner), /requires a mainnet/);
    await assert.rejects(clientFor("aster", owner, "testnet"), /testnet-only signer/);
  } finally {
    if (prior === undefined) delete process.env.PERPWAKE_VENUES_FILE;
    else process.env.PERPWAKE_VENUES_FILE = prior;
    await rm(root, {recursive:true, force:true});
  }
});
