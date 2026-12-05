// Empirical probability of the BTC spread narrowing on the next paired sample.
// Buckets are trained only after both venue timestamps advance.
export function modelReview(state,quotes,now){
  const model=state.model;
  if(!model)return true;
  if(quotes.length!==2)return false;
  const [a,b]=quotes.slice().sort((x,y)=>x.venue.localeCompare(y.venue));
  const spread=20000*Math.abs(a.bid+a.ask-b.bid-b.ask)/(a.bid+a.ask+b.bid+b.ask);
  const prev=model.previous;
  if(prev && now-prev.now<1000)return model.allowUntil>now;
  if(prev && (prev.a>=a.time || prev.b>=b.time))return model.allowUntil>now;
  if(prev && now-prev.now<=5000){
    const counts=model.buckets[prev.bucket];
    counts[0]+=(spread<prev.spread?1:0);counts[1]++;
  }
  const bucket=Math.min(4,Math.floor(spread/5));
  const [wins,count]=model.buckets[bucket], probability=(wins+1)/(count+2);
  model.allowUntil=count>=30 && probability>=0.60?now+1500:0;
  model.previous={spread,bucket,a:a.time,b:b.time,now};
  model.review={time:now,samples:count,probability,decision:count<30?"Learning":model.allowUntil?"Allow":"Hold"};
  return model.allowUntil>now;
}
export function newModel(){return {kind:"spread-convergence-v1",buckets:Array.from({length:5},()=>[0,0]),allowUntil:0};}
