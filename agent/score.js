// Read-only screening. Funding is a scenario; exit prices and fills are unknown.
export function fundingWindow(inputs,now){
  const settled=new Map();
  for(const x of inputs.lighterHistory?.data?.fundings||[]){
    const rate=Number(x.rate);
    if(x.rate!=null&&Number.isFinite(rate)&&rate>=0&&["long","short"].includes(x.direction))
      settled.set(x.timestamp,rate*(x.direction==="long"?1:-1)/100);
  }
  const hyper=new Map();
  for(const x of inputs.hyperHistory?.data||[]){
    const hour=Math.round(x.time/3600000)*3600;
    if(Math.abs(x.time-hour*1000)<60000&&x.fundingRate!=null&&Number.isFinite(Number(x.fundingRate)))
      hyper.set(hour,Number(x.fundingRate));
  }
  const last=Math.floor(now/3600000)*3600,rows=[];
  for(let hour=last-23*3600;hour<=last;hour+=3600){
    if(!settled.has(hour)||!hyper.has(hour))return [];
    rows.push({spot:0,lighter:settled.get(hour),hyper:hyper.get(hour)});
  }
  return rows;
}

export function score(inputs,now=Date.now()){
  const window=fundingWindow(inputs,now),quotes=inputs.hbarQuotes?.data;
  const ctx=inputs.hyperContext?.data,idx=ctx?.[0]?.universe?.findIndex(x=>x.name==="HBAR");
  const rate=ctx?.[1]?.[idx]?.funding;
  const light=inputs.lighterFunding?.data?.funding_rates?.find(x=>x.symbol==="HBAR"&&x.exchange==="lighter")?.rate;
  if(!quotes||window.length!==24||rate==null||light==null||![Number(rate),Number(light)].every(Number.isFinite))
    return {status:"INSUFFICIENT_DATA",candidates:[]};
  const current={spot:0,lighter:Number(light)/8,hyper:Number(rate)};
  const candidates=[];
  for(const row of quotes.rows){
    for(const [long,short] of [["spot","lighter"],["spot","hyper"],["lighter","hyper"],["hyper","lighter"]]){
      const a=row[long],b=row[short];
      if(!a||!b)continue;
      const notional=(a.buy+a.sell+b.buy+b.sell)/4;
      if(![a.buy,a.sell,b.buy,b.sell].every(x=>Number.isFinite(x)&&x>0)||a.sell>a.buy||b.sell>b.buy)continue;
      const history=window.map(x=>x[short]-x[long]);
      const ewma=history.reduce((avg,x)=>avg+(2/25)*(x-avg),history[0]);
      const carry48h=48*(0.3*(current[short]-current[long])+0.7*ewma)*notional;
      const crossing=a.buy-a.sell+b.buy-b.sell;
      const latency=(a.buy+a.sell)*(long==="lighter"?0.0002:0.0001)+(b.buy+b.sell)*(short==="lighter"?0.0002:0.0001);
      const fees=(long==="hyper"?a.buy+a.sell:short==="hyper"?b.buy+b.sell:0)*0.00045;
      const costs=crossing+latency+fees+(long==="spot"?0.2:0)+0.0002*notional;
      const net=carry48h-costs,edgeBps=10000*net/notional;
      const reasons=[];
      if(edgeBps<5)reasons.push("BELOW_5_BPS");
      const positiveHours=history.filter(x=>x>0).length;
      if(positiveHours<18)reasons.push("INSUFFICIENT_PERSISTENCE");
      if(notional>250)reasons.push("ABOVE_TRADE_CAP");
      if(![quotes.started,quotes.hyperTime].every(t=>Number.isFinite(t)&&now-t>=0&&now-t<=2000))reasons.push("STALE_OR_UNTIMED_BOOK");
      if(![long,short].every(venue=>quotes.depthHBAR?.[venue]>=4*row.size))reasons.push("INSUFFICIENT_VERIFIED_DEPTH");
      if(long==="spot"&&!(now-quotes.spotTime>=0&&now-quotes.spotTime<=30000))reasons.push("STALE_SPOT_BLOCK");
      if([long,short].includes("lighter"))reasons.push("LIGHTER_VENUE_TIMESTAMP_UNAVAILABLE");
      // A shadow quote has no account-specific fee tier or rebalance invoice.
      reasons.push("ACCOUNT_COSTS_UNVERIFIED");
      candidates.push({long,short,sizeHBAR:row.size,notional,positiveHours,carry48h,costs,net,edgeBps,reasons});
    }
  }
  return {status:"SHADOW_ONLY",horizonHours:48,candidates:candidates.sort((x,y)=>y.net-x.net)};
}
