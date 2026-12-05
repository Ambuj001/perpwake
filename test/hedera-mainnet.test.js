import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { journalDigest } from "../harness/hedera-mainnet.js";
test("HCS commits exact journal bytes only for a closed mainnet session owned by the signer", () => {
  const end = {
    closed: true,
    network: "mainnet",
    owner: "alice",
    uncertain: false,
  };
  const bytes = (p) => Buffer.from('{"fill":1}\n' + JSON.stringify(p) + "\n");
  assert.equal(
    journalDigest(bytes(end), "alice"),
    createHash("sha256").update(bytes(end)).digest("hex"),
  );
  for (const change of [
    { owner: "bob" },
    { closed: false },
    { uncertain: true },
    { network: "testnet" },
  ])
    assert.equal(journalDigest(bytes({ ...end, ...change }), "alice"), null);
});
