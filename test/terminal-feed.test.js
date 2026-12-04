import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,bybitSymbol} from '../src/market-data.js';

test('Bybit stock-specific AMD and ANT use explicit instruments in the live terminal only',()=>{
  for(const [market,symbol] of [['AMD-USD','AMDSTOCKUSDT'],['ANT-USD','ANTUSDT']]){
    assert.equal(bybitSymbol(market),symbol);
    const packet={v:'Bybit',recv:500,msg:{type:'snapshot',cts:490,topic:'orderbook.1.'+symbol,data:{s:symbol,u:10,b:[['100','2']],a:[['101','3']]}}};
    assert.equal(normalize(packet,{terminal:true}).market,market);
    assert.throws(()=>normalize(packet),/Unmapped/);
  }
});
