import test from 'node:test';
import assert from 'node:assert/strict';
import {bedrockEndpoint} from '../agent/bedrock.js';
import {reviewScreen} from '../agent/decision.js';
import {wethReference} from '../agent/reference.js';
import {fundingWindow, score} from '../agent/score.js';
import report from '../src/routes/agent-report.js';

const now = 25 * 3600000;
function market() {
  const hours = Array.from({length:24},(_,i) => (i+2)*3600);
  const book = {buy:50.01,sell:49.99};
  return {hbarQuotes:{data:{started:now,hyperTime:now,rows:[{size:1000,spot:book,lighter:book,hyper:book}]}},
    hyperHistory:{data:hours.map(hour=>({time:hour*1000,fundingRate:'0.00005'}))},
    lighterHistory:{data:{fundings:hours.map(timestamp=>({timestamp,rate:'0.0005',direction:'long'}))}},
    hyperContext:{data:[{universe:[{name:'HBAR'}]},[{funding:'0.00005'}]]},
    lighterFunding:{data:{funding_rates:[{symbol:'HBAR',exchange:'lighter',rate:0.00004}]}}};
}
test('funding uses matching hours, signs and units, including both directions',()=>{
  const inputs=market();
  assert.equal(fundingWindow(inputs,now).length,24);
  assert.equal(fundingWindow(inputs,now)[0].lighter,0.000005);
  inputs.lighterHistory.data.fundings[0].direction='short';
  assert.equal(fundingWindow(inputs,now)[0].lighter,-0.000005);
  inputs.hyperHistory.data.pop();
  assert.equal(score(inputs,now).status,'INSUFFICIENT_DATA');
});
test('stale comparisons can never clear the gate',()=>{
  const screen=score(market(),now+5000);
  assert.equal(screen.candidates.length,4);
  for(const row of screen.candidates){
    assert.ok(row.costs>0 && row.reasons.includes('STALE_OR_UNTIMED_BOOK'));
    assert.equal(row.net,row.carry48h-row.costs);
  }
});
test('model unavailable, malformed, or overrides a veto all skip',async()=>{
  const screen=score(market(),now);
  assert.equal((await reviewScreen(screen,{configured:false})).reason,'MODEL_PENDING');
  for (const [message,reason] of [['bad','MODEL_UNAVAILABLE_OR_INVALID'],
    [JSON.stringify({action:'OBSERVE',candidateId:'spot-hyper-1000',reason:'look'}),'RISK_GATE_REJECTED'],
    [JSON.stringify({action:'SKIP',candidateId:null,reason:'fees',address:'extra'}),'INVALID_MODEL_REPLY']]) {
    assert.equal((await reviewScreen(screen,{configured:true,ask:async()=>message})).reason,reason);
  }
  assert.throws(()=>bedrockEndpoint('example','foo.example.org'));
});
test('WETH reference keeps onchain payouts and requires matched Hedera route',()=>{
  const inputs={uniswap:{data:{'ETH-USD':{status:'ok',base:{symbol:'WETH',decimals:18},quote:{symbol:'USDC',decimals:6},
    sizes:[{inAtomic:'100000000000000000',outAtomic:'139554606'},{inAtomic:'1000000000000000000',outAtomic:'1395492576'}],block:{timeMs:now,number:'26569766'}}}}};
  assert.equal(wethReference(inputs,now).reason,'MATCHED_HEDERA_WETH_QUOTE_REQUIRED');
  assert.equal(wethReference(inputs,now+30001).reason,'STALE_UNISWAP');
});
test('account discovery verifies owner using mirror and filters topic by payer',async t=>{
  const owner='0.0.11717182';
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('/topics/')?{messages:[
    {payer_account_id:owner,sequence_number:2,consensus_timestamp:'1.123',message:Buffer.from('test').toString('base64')},
    {payer_account_id:'0.0.2'}]}:{account:url.endsWith('/0.0.2')?'0.0.2':owner}));
  const old=process.env.HEDERA_DECISION_TOPIC_ID;
  t.after(()=>{if(old===undefined)delete process.env.HEDERA_DECISION_TOPIC_ID;else process.env.HEDERA_DECISION_TOPIC_ID=old});
  const query=async account=>{
    const res={code:200,setHeader(){},status(code){this.code=code;return this},json(body){this.body=body}};
    await report({method:'GET',query:{account}},res);return res;
  };
  delete process.env.HEDERA_DECISION_TOPIC_ID;
  assert.equal((await query('foo')).code,400);
  assert.equal((await query('0.0.2')).code,404);
  assert.equal((await query(owner)).body.topic,null);
  process.env.HEDERA_DECISION_TOPIC_ID='0.0.99';
  assert.deepEqual((await query('0x'+'a'.repeat(40))).body.decisions,[{sequence:2,time:'1.123',message:'test'}]);
});
