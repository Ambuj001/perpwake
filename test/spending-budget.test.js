import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {spendingBudget} from "../worker/spending-budget.js";
import {buyReport,checkReceipts} from "../worker/report-purchase.js";
import {PrivateKey,Transaction} from "@x402/hedera";

test("scoped UTC limits survive reopening the ledger and reserve pending spend",()=>{
  const db=new DatabaseSync(":memory:");
  let day="2026-12-06";
  const clock=()=>new Date(day+"T12:00:00Z");
  const b=spendingBudget(db,clock);
  b.set("A",100);
  b.reserve("A","tx",80,"buyer","seller");
  assert.throws(()=>spendingBudget(db,clock).reserve("A","tx2",21,"buyer","seller"),/exceeded/);
  assert.equal(b.status("B").remaining,0);
  assert.equal(b.set("A",50).remaining,0);
  day="2026-12-07";
  assert.equal(b.status("A").remaining,50);
  db.close();
});

test("signed purchase consumes budget before delivery and reconciles the receipt",async t=>{
  const db=new DatabaseSync(":memory:");
  const budget=spendingBudget(db);
  const env={RELAY_REPORT_AGENT:"A",RELAY_REPORT_URL:"https://example.com/report",RELAY_REPORT_PAYER:"0.0.1001",
    RELAY_REPORT_SELLER:"0.0.1002",RELAY_REPORT_FEE_PAYER:"0.0.1003",RELAY_REPORT_KEY_DER:PrivateKey.generateED25519().toStringDer()};
  budget.set("A",100);
  const terms={network:"hedera:testnet",scheme:"exact",asset:"0.0.0",amount:"100",payTo:env.RELAY_REPORT_SELLER,
    maxTimeoutSeconds:300,extra:{feePayer:env.RELAY_REPORT_FEE_PAYER}};
  let tx;
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    if(String(url).includes("mirrornode")){
      const id=String(url).split("/").at(-1);
      return Response.json({transactions:[{transaction_id:id,nonce:0,scheduled:false,result:"SUCCESS",name:"CRYPTOTRANSFER",
        transfers:[{account:env.RELAY_REPORT_PAYER,amount:-100},{account:env.RELAY_REPORT_SELLER,amount:100}]}]});
    }
    const sig=opts.headers["PAYMENT-SIGNATURE"];
    if(!sig)return new Response(null,{status:402,headers:{"payment-required":Buffer.from(JSON.stringify({x402Version:2,accepts:[terms]})).toString("base64")}});
    tx=Transaction.fromBytes(Buffer.from(JSON.parse(Buffer.from(sig,"base64")).payload.transaction,"base64")).transactionId.toString();
    assert.equal(budget.status("A").pending,100);
    return Response.json({market:"BTC"});
  });
  assert.equal((await buyReport("A",budget,env)).tx,tx);
  await assert.rejects(buyReport("A",budget,env),/exceeded/);
  await checkReceipts(db,"A");
  assert.equal(budget.status("A").spent,100);
  assert.equal(budget.status("A").pending,0);
  db.close();
});
