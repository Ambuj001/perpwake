import {formatUnits,parseUnits,isAddress,zeroAddress} from "viem";
import {renderDepositLinks} from "./deposit-links.js";
const usdc="0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
export function connectFunds(){
  const el=id=>document.getElementById(id);
  let owner,version=0,review,busy=false;
  const form=el("transferForm");
  let hederaVersion=0, hederaAccount="";
  renderDepositLinks(el("depositLinks"));
  function showHederaAccount(id,message){
    hederaAccount=id||"";
    el("hederaAccountId").textContent=id||message;
    el("copyHederaAccount").disabled=!id;
    el("depositStatus").textContent="";
  }
  el("copyHederaAccount").onclick=async()=>{
    if(!hederaAccount)return;
    try{await navigator.clipboard.writeText(hederaAccount);el("depositStatus").textContent="Hedera account copied.";}
    catch{el("depositStatus").textContent="Select and copy the account ID above.";}
  };
  async function refreshHedera(){
    const request=++hederaVersion;
    const wallet=owner, output=el("hederaFunds");
    el("refreshHedera").disabled=!wallet;
    if(!wallet){output.textContent="Connect your Privy wallet to see balances.";showHederaAccount("","connect your wallet");return;}
    output.textContent="Reading Hedera mainnet…";
    const mirror="https://mainnet-public.mirrornode.hedera.com/api/v1";
    const options={cache:"no-store",signal:AbortSignal.timeout(8000)};
    try{
      const response=await fetch(mirror+"/accounts/"+encodeURIComponent(wallet.address),options);
      if(response.status===404)throw Error("No Hedera mainnet account found for this wallet.");
      if(!response.ok)throw Error();
      const account=await response.json();
      if(account.deleted || !/^0\.0\.\d+$/.test(account.account) ||
          !Number.isSafeInteger(account.balance?.balance))throw Error();
      const stableBalances=await Promise.all([["0.0.456858","USDC"],["0.0.10282787","USDT0"]].map(async ([id,symbol])=>{
        const response=await fetch(mirror+"/accounts/"+account.account+"/tokens?token.id="+id,options);
        if(!response.ok)throw Error();
        const {tokens}=await response.json();
        if(!Array.isArray(tokens))throw Error();
        const token=tokens.find(t=>t.token_id===id);
        if(!token)return symbol+" unassociated";
        if(!Number.isSafeInteger(token.balance))throw Error();
        return formatUnits(BigInt(token.balance),6)+" "+symbol;
      }));
      if(request===hederaVersion)showHederaAccount(account.account);
      if(request===hederaVersion)output.textContent=[account.account,
        formatUnits(BigInt(account.balance.balance),8)+" HBAR",...stableBalances].join(" · ");
    }catch(error){
      if(request===hederaVersion){
        output.textContent=error.message.startsWith("No Hedera")?error.message:"Hedera balances unavailable. Refresh to retry.";
        showHederaAccount("",error.message.startsWith("No Hedera")?"none yet · create one in HashPack":"unavailable · refresh to retry");
      }
    }
  }
  el("refreshHedera").onclick=refreshHedera;
  function invalidate(){
    review=null;el("confirmTransfer").hidden=true;el("transferReview").textContent="";
    el("transferReceipt").hidden=true;
  }
  form.oninput=invalidate;
  async function checkedWallet(wallet){
    const [chain,accounts]=await Promise.all(["eth_chainId","eth_accounts"].map(method=>wallet.provider.request({method})));
    if(owner!==wallet || BigInt(chain)!==1n || accounts[0]?.toLowerCase()!==wallet.address.toLowerCase())throw Error("Reconnect your Ethereum wallet.");
  }
  form.onsubmit=async e=>{
    e.preventDefault();invalidate();
    const wallet=owner, recipient=form.recipient.value.trim(), asset=form.asset.value, amount=form.amount.value.trim();
    try{
      if(!isAddress(recipient) || recipient.toLowerCase()===zeroAddress || recipient.toLowerCase()===usdc.toLowerCase())throw Error("Enter a valid recipient address.");
      const decimals=asset==="ETH"?18:6;
      if(!/^\d+(?:\.\d+)?$/.test(amount) || (amount.split(".")[1]?.length || 0)>decimals)throw Error("Check the amount and decimal places.");
      const units=parseUnits(amount,decimals);
      if(units<=0n || units>=2n**256n)throw Error("Enter a positive transfer amount within range.");
      await checkedWallet(wallet);
      const tx=asset==="ETH"?{from:wallet.address,to:recipient,value:"0x"+units.toString(16)}:{from:wallet.address,to:usdc,data:"0xa9059cbb"+recipient.slice(2).toLowerCase().padStart(64,"0")+units.toString(16).padStart(64,"0")};
      await wallet.provider.request({method:"eth_estimateGas",params:[tx]});
      if(owner!==wallet || recipient!==form.recipient.value.trim() || asset!==form.asset.value || amount!==form.amount.value.trim())return;
      review={tx,wallet};el("transferReview").textContent="Send "+amount+" "+asset+" to "+recipient+" on Ethereum mainnet. Your wallet will show the network fee.";
      el("confirmTransfer").hidden=false;
    }catch(error){if(owner===wallet)el("transferReview").textContent=error.shortMessage || error.message;}
  };
  el("confirmTransfer").onclick=async()=>{
    if(!review || busy)return;
    const {wallet,tx}=review;
    busy=true;review=null;el("confirmTransfer").hidden=true;form.querySelector("button").disabled=true;
    try{
      await checkedWallet(wallet);
      const hash=await wallet.provider.request({method:"eth_sendTransaction",params:[tx]});
      if(owner!==wallet)return;
      el("transferReview").textContent="Submitted. Check confirmation on Etherscan.";
      if(/^0x[0-9a-f]{64}$/i.test(hash)){el("transferReceipt").href="https://etherscan.io/tx/"+hash;el("transferReceipt").hidden=false;}
    }catch(error){if(owner===wallet)el("transferReview").textContent=error.message;}
    finally{busy=false;form.querySelector("button").disabled=false;}
  };
  async function refresh(){
    const id=++version;
    const available=owner && BigInt(owner.chain)===1n;
    el("sendFunds").hidden=!available;
    el("copyFund").disabled=!available;
    el("refreshFund").disabled=!available;
    el("fundAddress").textContent=available?owner.address:"";
    el("fundStatus").textContent="";
    el("walletAssets").textContent=available?"Reading mainnet balances…":owner?"Select Ethereum mainnet to view funds.":"Connect your Privy wallet to see balances.";
    if(!available)return;
    try{
      const rpc=(method,params)=>owner.provider.request({method,params});
      const block=await rpc("eth_blockNumber",[]);
      if(id!==version)return;
      const balances=await Promise.allSettled([rpc("eth_getBalance",[owner.address,block]),rpc("eth_call",[{to:usdc,data:"0x70a08231"+owner.address.slice(2).toLowerCase().padStart(64,"0")},block])]);
      if(id!==version)return;
      el("walletAssets").textContent=balances.map((result,i)=>{
        const qty=result.status==="fulfilled" && /^0x[0-9a-f]+$/i.test(result.value)?formatUnits(BigInt(result.value),i?6:18):"Unavailable";
        return qty+" "+(i?"USDC":"ETH");
      }).join("   ·   ");
      el("fundStatus").textContent="Ethereum block "+BigInt(block).toLocaleString();
    }catch{if(id===version)el("walletAssets").textContent="Balance unavailable. Refresh to retry.";}
  }
  window.addEventListener("ownerchange",e=>{invalidate();form.reset();owner=e.detail;refresh();refreshHedera();});
  el("copyFund").onclick=async()=>{try{await navigator.clipboard.writeText(owner.address);el("fundStatus").textContent="Receive address copied.";}catch{el("fundStatus").textContent="Select and copy the address above.";}};
  el("refreshFund").onclick=refresh;
  window.addEventListener("hashchange",()=>{if(location.hash==="#profile")refresh();});
}
