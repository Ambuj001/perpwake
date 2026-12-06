import {readUniswap} from "../src/sponsors/uniswap.js";
import {snapshot} from "../worker/hbar-carry.js";
import {sampleHedera} from "../src/hedera-spot.js";

async function json(url,body){
  let error;
  for(let i=0;i<3;i++){
    try{
      const r=await fetch(url,{signal:AbortSignal.timeout(8000),redirect:"error",...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
      if(!r.ok)throw Error("HTTP "+r.status);
      return await r.json();
    }catch(e){error=e;}
  }
  throw error;
}
const hl=body=>json("https://api.hyperliquid.xyz/info",body);
const lighter="https://mainnet.zklighter.elliot.ai/api/v1/";
export async function collect(names){
  const now=Date.now(),end=Math.floor(now/1000);
  const inputs={
    hbarQuotes:snapshot,
    hyperHistory:()=>hl({type:"fundingHistory",coin:"HBAR",startTime:now-25*3600000,endTime:now}),
    lighterHistory:()=>json(lighter+"fundings?market_id=59&resolution=1h&start_timestamp="+(end-25*3600)+"&end_timestamp="+end+"&count_back=25"),
    hyperFunding:()=>hl({type:"predictedFundings"}),
    hyperContext:()=>hl({type:"metaAndAssetCtxs"}),
    hyperBook:()=>hl({type:"l2Book",coin:"HBAR"}),
    lighterFunding:()=>json(lighter+"funding-rates"),
    lighterBook:()=>json(lighter+"orderBookOrders?market_id=59&limit=100"),
    pacifica:()=>json("https://api.pacifica.fi/api/v1/info/prices"),
    variational:()=>json("https://omni-client-api.prod.ap-northeast-1.variational.io/metadata/stats"),
    binance:()=>json("https://data-api.binance.vision/api/v3/ticker/bookTicker?symbols=%5B%22HBARUSDT%22,%22ETHUSDT%22%5D"),
    saucer:()=>sampleHedera(50),
    uniswap:()=>readUniswap(["ETH-USD"]),
  };
  return Object.fromEntries(await Promise.all(Object.entries(inputs).filter(([name])=>!names || names.includes(name)).map(async ([name,read])=>{
    try{return [name,{data:await read(),t_fetch:Date.now()}];}
    catch(e){return [name,{data:null,t_fetch:Date.now(),error:e.message}];}
  })));
}
