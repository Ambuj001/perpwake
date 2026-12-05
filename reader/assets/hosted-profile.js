export function setupHosted(getOwner,getPlan){
  const $=id=>document.getElementById(id);
  let busy=false;
  function select(view){
    for(const button of $("profileTabs").children)button.setAttribute("aria-pressed",String(button.dataset.view===view));
    for(const section of document.querySelectorAll("[data-profile]"))section.hidden=section.dataset.profile!==view;
  }
  $("profileTabs").onclick=e=>{if(e.target.dataset.view)select(e.target.dataset.view);};
  select("relay");
  window.addEventListener("ownerchange",()=>{$("hostProof").textContent="";$("hostReport").textContent="";});
  async function run(action){
    if(busy)return;
    busy=true;
    const owner=getOwner(),out=$(action==="checkpoint"?"hostProof":"hostReport");
    try{
      if(!owner)throw Error("Connect your Privy wallet first.");
      const plan=getPlan();
      if(!plan?.slot)throw Error("Open Terminal to initialize your Relay profile.");
      const message=JSON.stringify({domain:"perpwake.vercel.app/shadow",owner:owner.address,slot:"9"+plan.slot,time:Date.now(),nonce:crypto.randomUUID(),action,config:{kind:"hosted-relay",size:plan.size,allocation:plan.allocation,drawdown:plan.drawdown,loss:plan.loss}});
      const hex=Array.from(new TextEncoder().encode(message),b=>b.toString(16).padStart(2,"0")).join("");
      out.textContent="Review the wallet message…";
      const signature=await owner.provider.request({method:"personal_sign",params:["0x"+hex,owner.address]});
      if(owner!==getOwner())return;
      const r=await fetch("/api/shadow",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message,signature})});
      const data=await r.json();
      if(owner!==getOwner())return;
      if(!r.ok)throw Error(data.error || "Worker unavailable.");
      if(action==="checkpoint"){
        const url=URL.createObjectURL(new Blob([data.journal],{type:"application/json"}));
        const link=document.createElement("a");link.href=url;link.download="relay-"+data.digest+".json";link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
        out.textContent="Checkpoint SHA-256 · "+data.digest;
      }else{
        const s=data.state;
        out.textContent=s?[s.halt || "Running",s.model?.review?.decision || (s.model?"Waiting for both books":"Rules only"),s.model?.review && s.model.review.samples+" samples in range",s.venues?.join(" / "),s.observedAt && new Date(s.observedAt).toLocaleTimeString()].filter(Boolean).join(" · "):"No hosted session.";
      }
    }catch(e){if(getOwner()===owner)out.textContent=e.message;}finally{busy=false;}
  }
  for(const [id,action] of Object.entries({hostAttach:"model",hostRead:"status",hostPause:"pause",hostExport:"checkpoint"}))$(id).onclick=()=>run(action);
}
