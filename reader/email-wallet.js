// Load the embedded-wallet SDK only when someone chooses email sign-in.
import React, {useEffect} from "react";
import {createRoot} from "react-dom/client";
import {getAccessToken, PrivyProvider, useLogin, usePrivy, useWallets} from "@privy-io/react-auth";

let root, pending;
function finish(error, value) {
  if (!pending) return;
  clearTimeout(pending.timer);
  const current = pending;
  pending = null;
  if (error) current.reject(error);
  else current.resolve(value);
}
function EmailLogin() {
  const {ready, authenticated, logout, user} = usePrivy();
  const {wallets, ready: walletsReady} = useWallets();
  const {login} = useLogin({onError: () => finish(Error("Email sign-in was closed or declined."))});
  useEffect(() => {
    if (!pending || !ready) return;
    if (!authenticated) {
      if(pending.restore){finish(null,null);return;}
      if (!pending.opened) {
        pending.opened = true;
        login({loginMethods:["email"]});
      }
      return;
    }
    if (!walletsReady || !user?.email) return;
    const wallet = wallets.find(w => w.walletClientType === "privy");
    if (!wallet) return;
    let active = true;
    wallet.getEthereumProvider().then(provider => {
      if (active) finish(null, {provider, logout, getAccessToken});
    },error => { if(active) finish(error); });
    return () => { active = false; };
  },[ready,authenticated,login,logout,user,wallets,walletsReady]);
  return null;
}
let renderCount=0;
export function emailWallet(appId, restore=false) {
  if (pending) return pending.promise;
  if (!root) {
    const host=document.createElement("div");
    document.body.append(host);
    root=createRoot(host);
  }
  let resolve,reject;
  const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
  pending={promise,resolve,reject,restore,opened:false,timer:setTimeout(()=>finish(Error("Email sign-in timed out. Try again.")),180000)};
  root.render(React.createElement(PrivyProvider,{appId,config:{loginMethods:["email"],embeddedWallets:{ethereum:{createOnLogin:"users-without-wallets"}}}},React.createElement(EmailLogin,{key:++renderCount})));
  return promise;
}
