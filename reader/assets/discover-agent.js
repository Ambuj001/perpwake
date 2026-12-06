const form=document.querySelector("#discover"),status=document.querySelector("#status"),report=document.querySelector("#report");
let epoch=0;
form.onsubmit=async event=>{
  event.preventDefault();
  const request=++epoch;
  status.textContent="Checking Sepolia…";report.textContent="";
  try{
    const res=await fetch("/api/agent/discover?name="+encodeURIComponent(form.elements.name.value.trim()),{cache:"no-store"});
    const record=await res.json();
    if(!res.ok)throw Error(record.error||record.discovery||"Missing ENS record");
    const endpoint=new URL(record.endpoint);
    if(endpoint.origin!==location.origin)throw Error("The name points outside this PerpWake deployment.");
    const response=await fetch(endpoint,{credentials:"omit",redirect:"error",cache:"no-store"});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||"No verified report");
    if(request!==epoch)return;
    status.textContent="Testnet topic "+data.topic+" · payer "+data.payer;
    report.textContent=data.decisions.map(row=>row.time+" · "+row.message).join("\n")||"No agent messages found in the latest 25 topic entries.";
  }catch(error){if(request===epoch)status.textContent=error.message;}
};
