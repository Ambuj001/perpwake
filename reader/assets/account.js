(async()=>{
 const button=document.getElementById("walletMenu");
 if(!button)return;
 let revision=0;
 async function refresh(){
  const current=++revision;
  try{
   const r=await fetch("/api/login",{cache:"no-store"});const {address}=await r.json();
   if(current!==revision)return;
   const workspace=document.querySelector("[data-private-workspace]");
   if(workspace){
     workspace.hidden=!address;
     document.getElementById("loginGate").hidden=Boolean(address);
   }
   button.textContent=address?address.slice(0,6)+"…"+address.slice(-4):"Sign in";
   button.setAttribute("aria-label",address?"Manage signed-in profile "+address:"Sign in with email or wallet");
  }catch{button.textContent="Sign in";}
 }
 window.addEventListener("ownerchange",refresh);
 window.addEventListener("pageshow",refresh);
 window.addEventListener("storage",e=>{if(e.key==="perpwake.logout")refresh()});
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh()});
 await refresh();
})();
