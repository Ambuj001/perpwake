import test from "node:test";
import assert from "node:assert/strict";
import {settlementPair,withRetry} from "../worker/hbar-carry.js";

const hour=Date.UTC(2026,11,6,7);
const snap=(started,lag=2000)=>({started,time:started+lag});

test("pairs the last snapshot before the hour with the first after it",()=>{
  const pair=settlementPair(snap(hour-15000),snap(hour+25000));
  assert.equal(pair.hour,hour);
  assert.equal(pair.entry.started,hour-15000);
  assert.equal(pair.exit.started,hour+25000);
});

test("a snapshot gap after one failed request still settles within two minutes",()=>{
  assert.ok(settlementPair(snap(hour-12000),snap(hour+70000)).entry);
});

test("reports a skipped hour instead of silently dropping it",()=>{
  const pair=settlementPair(snap(hour-12000),snap(hour+150000));
  assert.equal(pair.hour,hour);
  assert.match(pair.skipped,/120 s/);
});

test("does nothing when both snapshots sit on the same side of the hour",()=>{
  assert.equal(settlementPair(snap(hour+10000),snap(hour+20000)),null);
  assert.equal(settlementPair(undefined,snap(hour+20000)),null);
});

test("retries a rejected request before failing",async()=>{
  let calls=0;
  const value=await withRetry(async()=>{if(++calls<3)throw Error("HTTP 400");return "ok";},{delays:[1,1]});
  assert.equal(value,"ok");assert.equal(calls,3);
  await assert.rejects(withRetry(async()=>{throw Error("down");},{attempts:2,delays:[1]}),/down/);
});
