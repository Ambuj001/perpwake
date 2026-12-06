const form=document.querySelector("#discover"),status=document.querySelector("#status"),report=document.querySelector("#report"),explorer=document.querySelector("#explorer");
let epoch=0;
form.onsubmit=async event=>{
  event.preventDefault();
  const request=++epoch;
  status.textContent="Checking Hedera testnet…";report.replaceChildren();explorer.hidden=true;
  try{
    const response=await fetch("/api/agent/report?account="+encodeURIComponent(form.elements.account.value.trim()),{cache:"no-store"});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||"No verified report");
    if(request!==epoch)return;
    explorer.href=data.accountUrl;explorer.hidden=false;
    status.textContent=data.topic?"Topic "+data.topic+" · "+data.decisions.length+" agent messages in the latest 25 entries.":"Account verified. A decision topic has not been configured.";
    for(const row of data.decisions){const item=document.createElement("li");item.textContent=row.time+" · "+row.message;report.append(item);}
  }catch(error){if(request===epoch)status.textContent=error.message;}
};
form.requestSubmit();
