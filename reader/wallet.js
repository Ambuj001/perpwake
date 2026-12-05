const status = document.getElementById("walletStatus");
let getToken;
let revision = 0;
let unsubscribe = () => {};

function reset() {
  revision++;
  window.dispatchEvent(new CustomEvent("ownerchange"));
  unsubscribe();
  unsubscribe = () => {};

  status.textContent = "";
  status.removeAttribute("title");
}
async function login(action, data={}) {
  const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json",...(action==="logout"?{}:{Authorization:"Bearer "+await getToken()})},body:JSON.stringify({action,...data})});
  if(!r.ok)throw Error("Sign-in failed");
  return r.json();
}
let emailLogout, emailProvider;
async function logout() {
  await login("logout");
  reset();
  localStorage.setItem("perpwake.logout",String(Date.now()));
  sessionStorage.removeItem("perpwake.emailOwner");
  const endEmail=emailLogout; emailLogout=null;
  if(endEmail)await endEmail();
}
window.addEventListener("storage",e=>{if(e.key==="perpwake.logout")reset()});
if(document.getElementById("changeWallet"))document.getElementById("changeWallet").onclick=()=>logout().catch(()=>status.textContent="Sign-out failed. Retry.");
async function connect(provider, restore=false) {
  reset();
  const version = revision;
  if (!provider) return;

  status.textContent = "Waiting for the selected wallet…";
  try {

    if (!restore) await provider.request({ method: "eth_requestAccounts" });
    if (version !== revision) return;
    const events = ["accountsChanged", "chainChanged", "disconnect"];
    if (provider.on && provider.removeListener) {
      const changed = () => { reset(); void logout().catch(()=>{}); };
      unsubscribe = () =>
        events.forEach((event) => provider.removeListener(event, changed));
      events.forEach((event) => provider.on(event, changed));
    }
    const [accounts, chainValue] = await Promise.all(
          ["eth_accounts", "eth_chainId"].map((method) =>
            provider.request({ method }),
          ),
        );
    const chain =
      typeof chainValue === "number" &&
      Number.isSafeInteger(chainValue) &&
      chainValue > 0
        ? "0x" + chainValue.toString(16)
        : chainValue;
    if (version !== revision) return;
    if (
      !Array.isArray(accounts) ||
      !/^0x[0-9a-f]{40}$/i.test(accounts[0]) ||
      !/^0x[0-9a-f]+$/i.test(chain)
    )
      throw Error();
    const address=accounts[0].toLowerCase();
    const existing=await fetch("/api/login",{cache:"no-store"}).then(r=>r.json());
    if(restore && existing.address!==address)return;
    if(existing.address!==address){
      const {message}=await login("challenge",{address});
      const hex="0x"+Array.from(new TextEncoder().encode(message),b=>b.toString(16).padStart(2,"0")).join("");
      const signature=await provider.request({method:"personal_sign",params:[hex,address]});
      if(version!==revision)return;
      const account=await login("verify",{signature});
      if(account.address!==address)throw Error();
    }
    if(version!==revision)return;
    const id = BigInt(chain);
    const network =
      id === 295n
        ? "Hedera mainnet"
        : id === 11155111n
          ? "Sepolia"
          : id === 1n ? "Ethereum" : "Chain " + id;
    status.textContent = accounts[0].slice(0,6)+"…"+accounts[0].slice(-4)+" · "+network;
    status.title=accounts[0];
    if(provider===emailProvider)sessionStorage.setItem("perpwake.emailOwner",address);
    else sessionStorage.removeItem("perpwake.emailOwner");
    window.dispatchEvent(
      new CustomEvent("ownerchange", {
        detail: { address: accounts[0], provider, chain },
      }),
    );
  } catch (error) {
    if (version === revision)
      status.textContent =
        error?.code === 4001
          ? "Connection declined."
          : "Wallet unavailable. Unlock it and retry.";

  }
}

export async function offerEmail(provider,logoutProvider,access,restore=false) {
  getToken=access;
  emailLogout=logoutProvider;
  emailProvider=provider;
  await connect(provider,restore);
}
window.addEventListener("load",async()=>{
  const initial=revision;
  try{
    if(!sessionStorage.getItem("perpwake.emailOwner")){
      const response=await fetch("/api/login",{cache:"no-store"});
      if(!response.ok || !(await response.json()).address || initial!==revision)return;
    }
    const {emailWallet}=await import("./email-wallet.js");
    const account=await emailWallet(process.env.PRIVY_APP_ID,true);
    if(account && revision===initial)await offerEmail(account.provider,account.logout,account.getAccessToken,true);
  }catch{}
});
