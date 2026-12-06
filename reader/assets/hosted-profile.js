export function setupHosted(getOwner,getPlan){
  const $=id=>document.getElementById(id);
  let busy=false,digest=null;
  $("hostProvider").onchange=()=>{$("hostKeyRow").hidden=$("hostProvider").value==="native";$("hostKey").value="";};
  function select(view){
    for(const button of $("profileTabs").children)button.setAttribute("aria-pressed",String(button.dataset.view===view));
    for(const section of document.querySelectorAll("[data-profile]"))section.hidden=section.dataset.profile!==view;
  }
  $("profileTabs").onclick=e=>{if(e.target.dataset.view)select(e.target.dataset.view);};
  $("carryRead").onclick=async()=>{
    const out=$("carryState");
    try{
      const r=await fetch("/api/shadow?strategy=carry",{cache:"no-store"});
      const data=await r.json();
      if(!r.ok||!data.sample)throw Error();
      const age=Math.round((Date.now()-data.sample.time)/1000);
      out.textContent=(age>60?"Delayed":"Recording")+" · "+age+"s ago · block "+data.sample.block+" · "+data.sample.sizes.join(" / ")+" HBAR";
      if(data.settlement){
        const heading=document.createElement("p");
        heading.textContent="Settlement "+new Date(data.settlement.hour).toISOString()+" · Estimated USD after fees, modeled gas and delay. Pre-funded balances.";
        out.append(heading);
        if(data.settlement.review){const review=document.createElement("p");review.textContent=data.settlement.review;out.append(review);}
        for(const row of data.settlement.results){
          const line=document.createElement("p");
          line.textContent=row.sizeHBAR+" HBAR · long "+row.long+" / short "+row.short+" · "+row.estimatedNet.toFixed(3)+" USD";
          out.append(line);
        }
      }else out.append(" · Awaiting a matched settlement");
      if(data.skipped && (!data.settlement || data.skipped.hour>data.settlement.hour)){const note=document.createElement("p");note.textContent="Skipped "+new Date(data.skipped.hour).toISOString()+" · "+data.skipped.reason;out.append(note);}
    }catch{out.textContent="No verified HBAR worker snapshot available.";}
  };
  const initialView=new URLSearchParams(location.search).get("strategy")==="carry"?"carry":"relay";
  select(initialView);
  if(initialView==="carry")$("carryRead").click();
  window.addEventListener("ownerchange",()=>{digest=null;$("hostPublish").disabled=true;$("hostKey").value="";$("hostProof").textContent="";$("hostReport").textContent="";});
  async function run(action){
    if(busy)return;
    busy=true;
    const owner=getOwner(),out=$(["checkpoint","hcsticket"].includes(action)?"hostProof":"hostReport");
    try{
      if(!owner)throw Error("Connect your Privy wallet first.");
      const plan=getPlan();
      if(!plan?.slot)throw Error("Open Terminal to initialize your Relay profile.");
      const provider=$("hostProvider").value, credential=action==="model" && provider!=="native"?$("hostKey").value.trim():undefined;
      if(action==="model" && provider!=="native" && !credential)throw Error("Enter the provider API key.");
      const sign=async text=>owner.provider.request({method:"personal_sign",params:["0x"+Array.from(new TextEncoder().encode(text),b=>b.toString(16).padStart(2,"0")).join(""),owner.address]});
      async function command(action,extra={}){
      const message=JSON.stringify({domain:"perpwake.vercel.app/shadow",owner:owner.address,slot:"9"+plan.slot,time:Date.now(),nonce:crypto.randomUUID(),action,provider,...extra,config:{kind:"hosted-relay",size:plan.size,allocation:plan.allocation,drawdown:plan.drawdown,loss:plan.loss}});
      const hex=Array.from(new TextEncoder().encode(message),b=>b.toString(16).padStart(2,"0")).join("");
      out.textContent="Review the wallet message…";
      const signature=await owner.provider.request({method:"personal_sign",params:["0x"+hex,owner.address]});
      if(owner!==getOwner())return;
      const r=await fetch("/api/shadow",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message,signature,credential})});
      const data=await r.json();
      if(owner!==getOwner())return;
      if(!r.ok)throw Error(data.error || "Worker unavailable.");
      return data;
      }
      const extra=action==="hcsticket"?{digest}:{};
      if(action==="budgetSet"){
        const value=$("budgetCap").value;
        if(!/^\d+(\.\d{1,8})?$/.test(value))throw Error("Enter a daily limit with up to eight decimal places.");
        const [whole,fraction=""]=value.split(".");
        extra.cap=Number(whole)*1e8+Number(fraction.padEnd(8,"0"));
      }
      const data=await command(action,extra);
      if(!data)return;
      if(action==="budgetSet" || action==="budgetStatus"){
        const h=n=>(n/1e8).toFixed(8);
        out.textContent=data.day+" UTC · Limit "+h(data.cap)+" · Spent "+h(data.spent)+" · Pending "+h(data.pending)+" · Remaining "+h(data.remaining)+" test HBAR";
        for(const r of data.receipts){
          const link=document.createElement("a");
          link.href="https://hashscan.io/testnet/transaction/"+encodeURIComponent(r.tx);
          link.textContent=r.state+" · "+h(r.amount)+" HBAR · "+r.tx;
          out.append(document.createElement("br"),link);
        }
        return;
      }
      if(action==="budgetBuy"){
        out.textContent="Report purchase "+data.tx+" · "+JSON.stringify(data.report);
        return;
      }
      if(action==="strategyTicket"){
        const receiptSignature=await sign(data.message);
        const result=await command("strategyStart",{digest:data.digest,receiptSignature,receiptNonce:data.nonce});
        if(result)out.textContent="Relay started after HCS publication · topic "+result.state.startingProof.topic+" · sequence "+result.state.startingProof.sequence;
        return;
      }
      if(action==="strategyVerify"){
        out.textContent="Verified starting strategy · consensus "+data.consensusTimestamp+" · topic "+data.topic+" · sequence "+data.sequence+" · SHA-256 "+data.digest+" · "+data.journal;
        return;
      }
      if(action==="hcsticket"){
        const receiptSignature=await sign(data.message);
        const receipt=await command("hcspublish",{receiptSignature,receiptNonce:data.nonce,digest});
        if(receipt)out.textContent="Confirmed · topic "+receipt.topic+" · sequence "+receipt.sequence;
        return;
      }
      if(action==="model")$("hostKey").value="";
      if(action==="checkpoint"){
        digest=data.digest;$("hostPublish").disabled=false;
        const url=URL.createObjectURL(new Blob([data.journal],{type:"application/json"}));
        const link=document.createElement("a");link.href=url;link.download="relay-"+data.digest+".json";link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
        out.textContent="Checkpoint SHA-256 · "+data.digest;
      }else{
        const s=data.state;
        const quotes=(s?.quotes || []).map(q=>q.venue+" "+q.bid+" / "+q.ask+" at "+new Date(q.time).toISOString().slice(11,23)+" UTC");
        out.textContent=s?[s.halt || "Running",(s.provider?(s.review?.decision || "Awaiting provider review"):s.model?.review?.decision) || (s.model?"Waiting for both books":"Rules only"),s.model?.review && s.model.review.samples+" samples in range",...quotes,s.observedAt && "Checked "+new Date(s.observedAt).toLocaleTimeString()].filter(Boolean).join(" · "):"No hosted session.";
      }
    }catch(e){if(getOwner()===owner)out.textContent=e.message;}finally{busy=false;}
  }
  for(const [id,action] of Object.entries({budgetSet:"budgetSet",budgetStatus:"budgetStatus",budgetBuy:"budgetBuy",hostStrategy:"strategyTicket",hostVerifyStrategy:"strategyVerify",hostAttach:"model",hostRead:"status",hostPause:"pause",hostExport:"checkpoint",hostPublish:"hcsticket"}))$(id).onclick=()=>run(action);
}
