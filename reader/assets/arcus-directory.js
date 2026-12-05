const root=document.querySelector("#arcusDirectory");
if(root){
  const input=root.querySelector("input"),rows=root.querySelector("tbody"),status=root.querySelector("output");
  let markets=[],missing=[],checked=0,failed=false,timer,request;
  function paint(){
    const q=input.value.trim().toLowerCase();
    const visible=markets.filter(m=>[m.marketDisplayName,m.product,m.fullAssetName,m.category].some(v=>String(v).toLowerCase().includes(q)));
    rows.replaceChildren(...visible.map(m=>{
      const tr=document.createElement("tr");
      for(const v of [m.marketDisplayName,m.product,m.fullAssetName,m.status,m.markPrice,m.volume24hNotional,m.openInterest]){
        const td=tr.insertCell();td.textContent=v??"—";
      }
      const a=document.createElement("a");a.textContent=m.product==="Spot"?"Open on Arcus ↗":"Live book ↗";
      a.href=m.product==="Spot"?"https://app.arcus.xyz/trade/spot/"+encodeURIComponent(m.baseAsset):"./terminal.html?market="+encodeURIComponent(m.marketDisplayName)+"#live";a.target="_blank";a.rel="noopener noreferrer";const actions=tr.insertCell();actions.append(a);
      const chat=document.createElement("a");chat.href="./dashboard.html?listing="+encodeURIComponent(m.product+"/"+m.marketDisplayName)+"#studio";
      chat.textContent="Ask agent";actions.append(" · ",chat);return tr;
    }));
    status.textContent=(failed?"Feed unavailable. ":missing.length?missing.join(", ")+" catalog unavailable. ":"")+(checked?visible.length+" of "+markets.length+" markets · last received "+new Date(checked).toLocaleTimeString():"Waiting for Arcus.");
  }
  async function load(){
    if(document.hidden||request)return;
    request=new AbortController();
    try{const r=await fetch("/api/markets",{signal:AbortSignal.any([request.signal,AbortSignal.timeout(10000)])});if(!r.ok)throw Error();const j=await r.json();markets=j.markets;missing=j.missing||[];checked=j.checked;failed=false;}
    catch{failed=true;}finally{request=null;paint();}
  }
  input.addEventListener("input",paint);load();timer=setInterval(load,15000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)load()});
}
