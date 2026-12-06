// Public-data shadow recorder. No signer or order endpoint is used.
import {reviewCarry} from "./carry-review.js";
import {appendFile} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {encodeFunctionData,decodeFunctionResult,parseAbi} from "viem";

const mirror="https://mainnet-public.mirrornode.hedera.com/api/v1";
const lighter="https://mainnet.zklighter.elliot.ai/api/v1";
const addr=id=>"0x"+id.toString(16).padStart(40,"0");
const hbar=addr(1456986),usdc=addr(456858);
const abi=parseAbi(["function getAmountsIn(uint256,address[]) view returns(uint256[])","function getAmountsOut(uint256,address[]) view returns(uint256[])"]);
// One rejected or slow request must not cost a whole hourly settlement.
export async function withRetry(task,{attempts=3,delays=[500,1500]}={}){
  let last;
  for(let i=0;i<attempts;i++){
    try{return await task();}catch(e){last=e;if(i<attempts-1)await sleep(delays[Math.min(i,delays.length-1)]);}
  }
  throw last;
}
async function get(url,body){
  const options=body?{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}:{};
  return withRetry(async()=>{
    const r=await fetch(url,{...options,signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error("Market data HTTP "+r.status+" "+new URL(url).host);
    return r.json();
  });
}
// Entry is the last snapshot before the hour; exit is the first one after it.
export const settlementWindowMs=120000;
export function settlementPair(previous,current,windowMs=settlementWindowMs){
  if(!previous||!current)return null;
  const hour=Math.floor(current.started/3600000)*3600000;
  if(!(previous.time<hour&&current.started>=hour))return null;
  if(hour-previous.time>windowMs||current.time-hour>windowMs)return {hour,skipped:"No snapshot within "+windowMs/1000+" s of the hour"};
  return {hour,entry:previous,exit:current};
}
export const settlementTimeoutMs=20*60000;
const hl=body=>get("https://api.hyperliquid.xyz/info",body);
async function spot(block,size,buy){
  const name=buy?"getAmountsIn":"getAmountsOut";
  const data=encodeFunctionData({abi,functionName:name,args:[BigInt(size)*100000000n,buy?[usdc,hbar]:[hbar,usdc]]});
  const reply=await get(mirror+"/contracts/call",{to:addr(3045981),data,block});
  const amounts=decodeFunctionResult({abi,functionName:name,data:reply.result});
  return Number(amounts[buy?0:1])/1e6;
}
function walk(rows,size){
  let left=size,total=0;
  for(const [price,available] of rows){
    if(!(price>0&&available>=0))throw Error("Invalid depth");
    const take=Math.min(left,available);
    total+=take*price;left-=take;
    if(left<1e-9)return total;
  }
  throw Error("Insufficient depth");
}
function availableNearMid(asks,bids,price,size){
  const mid=(Number(asks[0]?.[price])+Number(bids[0]?.[price]))/2;
  const total=(levels,limit)=>levels.reduce((sum,level)=>{
    const quantity=Number(level[size]),px=Number(level[price]);
    return Number.isFinite(px)&&Number.isFinite(quantity)&&quantity>0&&limit(px)?sum+quantity:sum;
  },0);
  return Math.min(total(asks,px=>px<=mid*1.001),total(bids,px=>px>=mid*0.999));
}

export async function snapshot(){
  const started=Date.now();
  const [head,l,h]=await Promise.all([get(mirror+"/blocks?limit=1&order=desc"),get(lighter+"/orderBookOrders?market_id=59&limit=100"),hl({type:"l2Book",coin:"HBAR"})]);
  const block=head.blocks[0],tag="0x"+block.number.toString(16);
  if(started-Number(block.timestamp.to)*1000>30000||Math.abs(started-h.time)>10000)throw Error("Stale market data");
  const rows=await Promise.all([1000,5000,20000].map(async size=>{
    const [buy,sell]=await Promise.all([spot(tag,size,true),spot(tag,size,false)]);
    const depth=(rows,px,sz)=>walk(rows.map(x=>[Number(x[px]),Number(x[sz])]),size);
    return {size,spot:{buy,sell},lighter:{buy:depth(l.asks,"price","remaining_base_amount"),sell:depth(l.bids,"price","remaining_base_amount")},hyper:{buy:depth(h.levels[1],"px","sz"),sell:depth(h.levels[0],"px","sz")}};
  }));
  return {started,time:Date.now(),block:block.number,spotTime:Number(block.timestamp.to)*1000,hyperTime:h.time,
    depthHBAR:{lighter:availableNearMid(l.asks,l.bids,"price","remaining_base_amount"),
      hyper:availableNearMid(h.levels[1],h.levels[0],"px","sz")},rows};
}
async function settled(hour){
  const [l,h]=await Promise.all([get(lighter+"/fundings?market_id=59&resolution=1h&start_timestamp="+(hour/1000-3600)+"&end_timestamp="+(hour/1000+100)+"&count_back=2"),hl({type:"fundingHistory",coin:"HBAR",startTime:hour,endTime:hour+60000})]);
  const a=l.fundings.find(x=>x.timestamp===hour/1000),b=h.find(x=>Math.abs(x.time-hour)<60000);
  if(!a||!b||!["long","short"].includes(a.direction))throw Error("Awaiting funding publication");
  return {lighter:(a.direction==="long"?1:-1)*Number(a.value),hyperRate:Number(b.fundingRate)};
}
export const carryStatus={sample:null,settlement:null,skipped:null};
export async function recordCarry(file){
  let previous, pending;
  const skip=async(hour,reason)=>{
    await appendFile(file,JSON.stringify({type:"settlement-skipped",hour,reason})+"\n");
    carryStatus.skipped={hour,reason};
    console.error("HBAR shadow: settlement "+new Date(hour).toISOString()+" skipped · "+reason);
  };
  for(;;){
    try{
      const s=await snapshot();
      await appendFile(file,JSON.stringify({type:"quotes",...s})+"\n");
      carryStatus.sample={time:s.time,block:s.block,sizes:s.rows.map(r=>r.size)};
      const pair=settlementPair(previous,s);
      if(pair?.skipped)await skip(pair.hour,pair.skipped);
      else if(pair){
        if(pending)await skip(pending.hour,"Replaced by a newer hour before funding was published");
        pending=pair;
      }
      previous=s;
      if(pending){
        let funding;
        try{funding=await settled(pending.hour);}
        catch(e){
          if(Date.now()-pending.hour>settlementTimeoutMs){const lost=pending;pending=null;await skip(lost.hour,e.message);}
          throw e;
        }
        // Historical Hyperliquid funding supplies a rate; use observed midpoint as an oracle proxy.
        const results=[];
        for(const [i,a] of pending.entry.rows.entries()){
          const b=pending.exit.rows[i],hyperPayment=(b.hyper.buy+b.hyper.sell)/2*funding.hyperRate;
          for(const [long,short] of [["spot","lighter"],["spot","hyper"],["lighter","hyper"],["hyper","lighter"]]){
            const payments={spot:0,lighter:a.size*funding.lighter,hyper:hyperPayment};
            const basis=b[long].sell-a[long].buy+a[short].sell-b[short].buy;
            const fees=long==="hyper"?(a.hyper.buy+b.hyper.sell)*0.00045:short==="hyper"?(a.hyper.sell+b.hyper.buy)*0.00045:0;
            const turnover=a[long].buy+b[long].sell+a[short].sell+b[short].buy;
            // Scenario allowances, not invoices: 1 bp per fill, $0.10 per spot swap.
            // Compare pre-funded venues; any later bridge/rebalance is charged separately.
            const latencyAllowance=turnover*0.0001;
            const gasAllowance=long==="spot"?0.20:0;
            const estimatedNet=basis-fees+payments[short]-payments[long]-latencyAllowance-gasAllowance;
            results.push({latencyAllowance,gasAllowance,estimatedNet,sizeHBAR:a.size,long,short,basis,fees,funding:payments[short]-payments[long],beforeGasLatencyAndRebalancing:basis-fees+payments[short]-payments[long]});
          }
        }
        await appendFile(file,JSON.stringify({type:"settlement",hour:pending.hour,entry:pending.entry.time,exit:pending.exit.time,funding,results})+"\n");const observation={hour:pending.hour,results};
        carryStatus.settlement=observation;
        pending=null;
        // Review once after journal persistence. Model availability cannot block quotes or authorize orders.
        void reviewCarry(observation).then(review=>{if(review)observation.review=review;}).catch(e=>console.error("Carry review:",e.message));
      }
    }catch(e){console.error("HBAR shadow:",e.message);}
    await sleep(10000);
  }
}
