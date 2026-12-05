// Credentials stay in this closure. Disk checkpoints contain only the review.
export function hostedProvider(kind,key,state,persist){
  const expires=Date.now()+900000;
  let permits=0, remaining=3, next=0, busy=false;
  function stop(){key=null;permits=0;clearTimeout(expiry);}
  const expiry=setTimeout(stop,900000);
  async function sample(quotes,now){
    if(!key || now>=expires || busy || !remaining || now<next || quotes.length!==2)return;
    busy=true;remaining--;next=now+300000;
    try{
      const claude=kind==="anthropic";
      const r=await fetch(claude?"https://api.anthropic.com/v1/messages":"https://api.openai.com/v1/chat/completions",{method:"POST",redirect:"error",signal:AbortSignal.timeout(10000),headers:claude?{"Content-Type":"application/json","anthropic-version":"2023-06-01","x-api-key":key}:{"Content-Type":"application/json",Authorization:"Bearer "+key},body:JSON.stringify({model:claude?"claude-haiku-4-5":"gpt-4.1-mini",max_tokens:12,messages:[{role:"user",content:"Reply HOLD or ALLOW for deterministic paired shadow evaluation. Hold on uncertain evidence. Public BTC quotes: "+JSON.stringify(quotes)}]})});
      if(!r.ok)throw Error();
      const result=await r.json(),answer=(claude?result.content?.[0]?.text:result.choices?.[0]?.message?.content)?.trim();
      if(!key)return;
      if(!["HOLD","ALLOW"].includes(answer))throw Error();
      permits=answer==="ALLOW"?Math.min(expires,now+60000):0;
      state.review={time:Date.now(),decision:answer,remaining};
    }catch{if(key){permits=0;state.review={time:Date.now(),decision:"Provider unavailable · hold",remaining};}}
    finally{busy=false;if(key)persist("provider review",Date.now());}
  }
  return {stop,check(quotes,now){void sample(quotes,now);return now<permits && quotes.length===2;}};
}
