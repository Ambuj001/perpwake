import test from "node:test";
import assert from "node:assert/strict";
import {relayConfig} from "../worker/relay.js";
import {createLedger} from "../src/arbitrage.js";

test("hosted Relay pins execution to BTC shadow and restores the owner's ledger",()=>{
  const c=relayConfig({market:"SOL",kind:"orders",allocation:250,size:20,loss:10,drawdown:2});
  assert.equal(c.kind,"hosted-relay");
  assert.equal(c.market,"BTC");
  assert.throws(()=>relayConfig({...c,size:251}));
  const snapshot=createLedger(c).checkpoint();
  snapshot.cash=243;
  snapshot.peak=258;
  snapshot.halt="drawdown";
  snapshot.positions=[["open",{qty:0.1}]];
  const restored=createLedger(c,JSON.parse(JSON.stringify(snapshot))).checkpoint();
  assert.deepEqual(restored,snapshot);
});
