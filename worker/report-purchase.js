import { createClientHederaSigner, ExactHederaScheme, PrivateKey, Transaction } from "@x402/hedera";

const network="hedera:testnet";
const entity=/^0\.0\.[1-9]\d*$/;
const decode=value=>JSON.parse(Buffer.from(value || "", "base64").toString("utf8"));

export async function buyReport(agent,budget,env=process.env) {
  if(agent!==env.RELAY_REPORT_AGENT) throw Error("Configure the dedicated testnet buyer for this Relay slot.");
  const url=new URL(env.RELAY_REPORT_URL);
  const payer=env.RELAY_REPORT_PAYER, seller=env.RELAY_REPORT_SELLER, feePayer=env.RELAY_REPORT_FEE_PAYER;
  if(url.protocol!=="https:" || ![payer,seller,feePayer].every(id=>entity.test(id)) ||
     new Set([payer,seller,feePayer]).size!==3) throw Error("Invalid report payment configuration.");
  const get=headers=>fetch(url,{headers,redirect:"error",signal:AbortSignal.timeout(25000)});
  const offer=await get({});
  if(offer.status!==402) throw Error("Seller did not offer an x402 purchase.");
  const challenge=decode(offer.headers.get("payment-required"));
  const terms=challenge.accepts?.find(t=>t.network===network && t.asset==="0.0.0" && t.scheme==="exact" &&
    t.payTo===seller && t.extra?.feePayer===feePayer && /^[1-9]\d{0,12}$/.test(t.amount));
  if(challenge.x402Version!==2 || !terms) throw Error("Unexpected seller or payment terms.");
  const amount=Number(terms.amount);
  if(amount>budget.status(agent).remaining) throw Error("Daily spending limit exceeded.");
  const signer=createClientHederaSigner(payer,PrivateKey.fromStringDer(env.RELAY_REPORT_KEY_DER),{network});
  const payment=await new ExactHederaScheme(signer).createPaymentPayload(2,terms);
  const tx=Transaction.fromBytes(Buffer.from(payment.payload.transaction,"base64")).transactionId.toString();
  budget.reserve(agent,tx,amount,payer,seller);
  const paid=await get({"PAYMENT-SIGNATURE":Buffer.from(JSON.stringify({...payment,accepted:terms,resource:challenge.resource})).toString("base64")});
  if(!paid.ok) throw Error("Report unavailable. Check pending payment before purchasing again.");
  return {tx,report:await paid.json()};
}

export async function checkReceipts(db,agent) {
  const pending=db.prepare("SELECT * FROM report_spend WHERE agent=? AND state='pending' ORDER BY rowid DESC LIMIT 20").all(agent);
  await Promise.all(pending.map(async row=>{
    const id=row.tx.replace("@","-").replace(/\.(\d+)$/,"-$1");
    try {
      const response=await fetch("https://testnet.mirrornode.hedera.com/api/v1/transactions/"+encodeURIComponent(id),
        {signal:AbortSignal.timeout(4000)});
      if(!response.ok) return;
      const {transactions}=await response.json();
      const entry=transactions.find(t=>t.transaction_id===id && t.nonce===0 && !t.scheduled &&
        t.result==="SUCCESS" && t.name==="CRYPTOTRANSFER" &&
        t.transfers.some(v=>v.account===row.payer && v.amount===-row.amount) &&
        t.transfers.some(v=>v.account===row.seller && v.amount===row.amount));
      if(entry) db.prepare("UPDATE report_spend SET state='confirmed' WHERE tx=?").run(row.tx);
    } catch { /* Retain the reservation until the mirror confirms the transfer. */ }
  }));
}
