const list = document.getElementById("wallet");
const button = document.getElementById("connectWallet");
const status = document.getElementById("walletStatus");
const wallets = [];
let revision = 0;
let unsubscribe = () => {};

function offer(name, provider) {
  if (typeof provider?.request !== "function" || wallets.includes(provider))
    return;
  if (!wallets.length) list.replaceChildren();
  list.add(new Option(String(name).slice(0, 80), String(wallets.length)));
  wallets.push(provider);
  if (wallets.length === 1) {
    if(document.getElementById("browserOption"))document.getElementById("browserOption").hidden = false;
    button.disabled = false;
  }
}
window.addEventListener("eip6963:announceProvider", ({ detail }) => {
  if (detail?.info?.name) offer(detail.info.name, detail.provider);
});
window.dispatchEvent(new Event("eip6963:requestProvider"));
offer("Phantom", window.phantom?.ethereum);
offer("OKX Wallet", window.okxwallet?.ethereum ?? window.okxwallet);
for (const provider of window.ethereum?.providers ?? [window.ethereum])
  offer("Browser wallet", provider);

function reset() {
  revision++;
  window.dispatchEvent(new CustomEvent("ownerchange"));
  unsubscribe();
  unsubscribe = () => {};
  button.disabled = !wallets.length;
  status.textContent = "";
  status.removeAttribute("title");
}
async function login(action, data={}) {
  const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...data})});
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
list.addEventListener("change", reset);
button.addEventListener("click", () => connect(wallets[Number(list.value)]));
async function connect(provider, restore=false) {
  reset();
  const version = revision;
  if (!provider) return;
  button.disabled = true;
  status.textContent = "Waiting for the selected wallet…";
  try {
    const paired = provider === relay && Boolean(relay?.session);
    if (!paired && !restore) await provider.request({ method: "eth_requestAccounts" });
    if (version !== revision) return;
    const events = ["accountsChanged", "chainChanged", "disconnect"];
    if (provider.on && provider.removeListener) {
      const changed = () => { reset(); void logout().catch(()=>{}); };
      unsubscribe = () =>
        events.forEach((event) => provider.removeListener(event, changed));
      events.forEach((event) => provider.on(event, changed));
    }
    const [accounts, chainValue] = paired
      ? [relay.accounts, relay.chainId]
      : await Promise.all(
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
    if (
      paired &&
      !Object.values(relay.session.namespaces).some((ns) =>
        ns.accounts.some(
          (a) =>
            a.toLowerCase() ===
            ("eip155:" + BigInt(chain) + ":" + accounts[0]).toLowerCase(),
        ),
      )
    )
      throw Error("Unapproved chain");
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
      id === 296n
        ? "Hedera testnet"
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
  } finally {
    if (version === revision) button.disabled = false;
  }
}

export async function offerEmail(provider,logoutProvider) {
  emailLogout=logoutProvider;
  emailProvider=provider;
  offer("Email wallet", provider);
  list.value = String(wallets.indexOf(provider));
  await connect(provider);
}

const qr = document.getElementById("connectQR");
const leave = document.getElementById("leaveQR");
const relayInput = document.getElementById("relayProject");
let relay,
  relayId,
  qrBusy = false;
const buildId = process.env.WALLETCONNECT_PROJECT_ID;
try {
  relayInput.value =
    buildId || localStorage.getItem("perpwake.reown.project") || "";
} catch {
  relayInput.value = buildId;
}

qr.addEventListener("click", async () => {
  if (qrBusy) return;
  const projectId = (buildId || relayInput.value).trim();
  if (!/^[a-f0-9]{32}$/i.test(projectId)) {
    document.getElementById("relaySettings").hidden = false;
    status.textContent =
      "Enter a public Reown project ID to open the wallet picker.";
    relayInput.focus();
    return;
  }
  try {
    localStorage.setItem("perpwake.reown.project", projectId);
  } catch {}
  const dialog = qr.closest("dialog");
  const reopen = dialog?.open;
  qrBusy = qr.disabled = true;
  qr.dataset.pairingState = "opening";
  status.textContent = "Opening WalletConnect…";
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (qr.dataset.pairingState !== "opening") return;
      relay?.signer?.abortPairingAttempt();
      relay?.modal?.close().catch(() => {});
      reject(Error("Relay unavailable"));
    }, 18000);
  });
  try {
    const { EthereumProvider } =
      await import("@walletconnect/ethereum-provider");
    if (!relay || relayId !== projectId) {
      if (relay?.session) await relay.disconnect();
      relay = await Promise.race([
        timeout,
        EthereumProvider.init({
          projectId,
          optionalChains: [1, 11155111, 42161, 8453, 296, 295],
          showQrModal: true,
          metadata: {
            name: "PerpWake",
            description: "Connect your agent owner wallet",
            url: location.origin,
            icons: [location.origin + "/assets/mark.svg"],
          },
        }),
      ]);
      relayId = projectId;
      relay.on("display_uri", () => {
        qr.dataset.pairingState = "awaiting-wallet";
        status.textContent = "Scan the QR code or choose a wallet to approve.";
      });
      relay.on("disconnect", () => {
        leave.hidden = true;
        qr.dataset.pairingState = "disconnected";
      });
    }
    if (reopen) {
      dialog.dataset.walletPairing = "true";
      dialog.close();
    }
    if (!relay.session) await Promise.race([timeout, relay.connect()]);
    offer("WalletConnect", relay);
    list.value = String(wallets.indexOf(relay));
    await connect(relay);
    leave.hidden = !relay.session;
    qr.dataset.pairingState = relay.session ? "connected" : "disconnected";
    document.getElementById("relaySettings").hidden = true;
  } catch {
    qr.dataset.pairingState = "ended";
    status.textContent =
      "WalletConnect could not pair. Check that Reown allows " +
      location.origin +
      " and retry.";
    document.getElementById("relaySettings").hidden = Boolean(buildId);
  } finally {
    clearTimeout(timer);
    if (reopen) {
      delete dialog.dataset.walletPairing;
      if (!dialog.open) dialog.showModal();
    }
    qrBusy = qr.disabled = false;
  }
});
leave.addEventListener("click", async () => {
  try {
    if (relay?.session) await relay.disconnect();
    leave.hidden = true;
    if (wallets[Number(list.value)] === relay) reset();
  } catch {
    status.textContent = "Disconnect in your wallet, then retry.";
  }
});


// Restore only a provider that already exposes the signed-in account.
window.addEventListener("load",async()=>{
  const initial=revision;
  try {
    const {address}=await fetch("/api/login",{cache:"no-store"}).then(r=>r.json());
    if(!address)return;
    const appId=process.env.PRIVY_APP_ID;
    if(appId && sessionStorage.getItem("perpwake.emailOwner")===address){
      const {emailWallet}=await import("./email-wallet.js");
      const restored=await emailWallet(appId,true);
      if(revision!==initial)return;
      if(restored){
        const accounts=await restored.provider.request({method:"eth_accounts"});
        if(revision!==initial)return;
        if(accounts?.[0]?.toLowerCase()===address){
          emailLogout=restored.logout;
          emailProvider=restored.provider;
          offer("Email wallet",emailProvider);
          list.value=String(wallets.indexOf(emailProvider));
          await connect(emailProvider,true);
          return;
        }
      }
    }
    for(const provider of wallets){
      const accounts=await provider.request({method:"eth_accounts"});
      if(revision!==initial)return;
      if(accounts?.[0]?.toLowerCase()===address){
        list.value=String(wallets.indexOf(provider));
        await connect(provider,true);
        break;
      }
    }
  }catch{}
});
