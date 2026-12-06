import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {strategyProof} from "../worker/strategy-proof.js";

test("commitment binds owner, session and effective risk settings",()=>{
  const config={allocation:250,loss:25,latency:200};
  const proof=strategyProof("Alice","9",config);
  assert.equal(createHash("sha256").update(proof.journal).digest("hex"),proof.digest);
  assert.equal(JSON.parse(proof.journal).config.latency,300);
  assert.deepEqual(strategyProof("ALICE","9",JSON.parse(JSON.stringify(config))),proof);
  assert.notEqual(strategyProof("Alice","9",{...config,loss:26}).digest,proof.digest);
  assert.notEqual(strategyProof("Alice","10",config).digest,proof.digest);
  assert.notEqual(strategyProof("Bob","9",config).digest,proof.digest);
});
