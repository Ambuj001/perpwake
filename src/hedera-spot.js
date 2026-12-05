// Read-only, exact-input contract simulations at one mirror-node block per observation.
import {parseAbi,encodeFunctionData,decodeFunctionResult} from "viem";
const mirror="https://mainnet-public.mirrornode.hedera.com/api/v1";
const address=id=>"0x"+id.toString(16).padStart(40,"0");
const usdc=address(456858), whbar=address(1456986);
const router=parseAbi(["function getAmountsOut(uint256 amountIn,address[] path) view returns(uint256[])"]);
const poolAbi=parseAbi([
  "function slot0() view returns(uint160,int24,uint16,uint16,uint16,uint8,bool)",
  "function liquidity() view returns(uint128)",
  "function tickSpacing() view returns(int24)"
]);
async function json(url,options){
  const r=await fetch(url,{...options,cache:"no-store",signal:AbortSignal.timeout(8000)});
  if(!r.ok)throw Error("Hedera HTTP "+r.status);
  return r.json();
}
async function read(block,id,abi,name,args=[]){
  const data=encodeFunctionData({abi,functionName:name,args});
  const r=await json(mirror+"/contracts/call",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({to:address(id),block,data})});
  return decodeFunctionResult({abi,functionName:name,data:r.result});
}
// Pool 9 has USDC as token0. Restrict quotes to the current tick-spacing interval.
function concentrated(state,input,amount){
  const {price,tick,spacing,liquidity:L}=state, Q=1n<<96n;
  const dx=amount*998500n/1000000n;
  if(L<=0n)throw Error("No active liquidity");
  const down=input===usdc;
  const numerator=L*Q*price, denominator=L*Q+dx*price;
  const next=down?(numerator+denominator-1n)/denominator:price+dx*Q/L;
  const boundary=Math.floor(tick/spacing)*spacing+(down?0:spacing);
  const edge=2**96*1.0001**(boundary/2);
  if(down?Number(next)<=edge*(1+1e-10):Number(next)>=edge*(1-1e-10))throw Error("Quote crosses tick interval");
  return down?L*(price-next)/Q:L*Q*(next-price)/(next*price);
}
export async function sampleHedera(size=50){
  if(!Number.isSafeInteger(size)||size<=0||size>10000)throw Error("Invalid shadow size");
  const {blocks}=await json(mirror+"/blocks?limit=1&order=desc");
  const head=blocks[0],block="0x"+head.number.toString(16), amount=BigInt(size)*1000000n;
  if(Date.now()/1000-Number(head.timestamp.to)>30)throw Error("Hedera mirror block is stale");
  const slip=n=>n*9990n/10000n; // ten basis points per leg, in addition to pool price impact
  const [[price,tick],liquidity,spacing]=await Promise.all(["slot0","liquidity","tickSpacing"].map(name=>read(block,3964804,poolAbi,name)));
  async function quote(block,fee,input,output,amount){
    return fee?concentrated({price,tick,liquidity,spacing},input,amount):(await read(block,3045981,router,"getAmountsOut",[amount,[input,output]]))[1];
  }
  const firstV1=await quote(block,0,usdc,whbar,amount);
  const rows=[];
  const fee=1500; // SaucerSwap mainnet V2 pool 9, USDC/WHBAR.
  for(const reverse of [false,true]){
    const route=reverse?"V2 → V1":"V1 → V2";
    try{
      const first=reverse?await quote(block,fee,usdc,whbar,amount):firstV1;
      const final=slip(await quote(block,reverse?0:fee,whbar,usdc,slip(first)));
      rows.push({route,fee,afterSlippageUSDC:Number(final)/1e6,marginBeforeGasUSDC:Number(final-amount)/1e6});
    }catch(e){rows.push({route,fee,unavailable:e.message.slice(0,80)});}
  }
  return {block:head.number,consensusTime:head.timestamp.to,startingUSDC:size,slippageBpsPerLeg:10,rows};
}
