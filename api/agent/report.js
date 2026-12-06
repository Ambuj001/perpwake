import { budget } from "../../src/sponsors/hedera.js";
import { findTopic } from "../../src/carry/journal.js";

const mirror = "https://testnet.mirrornode.hedera.com/api/v1";
const accountId = /^0\.0\.[1-9]\d{0,15}$/;
const alias = /^0x[0-9a-f]{40}$/i;

export default async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return res.status(405).json({error:"Use GET."});
  const payer=process.env.HEDERA_AGENT_ACCOUNT_ID||"0.0.11717182";
  const requested=req.query?.account??payer;
  if(typeof requested!=="string"||!(accountId.test(requested)||alias.test(requested)))
    return res.status(400).json({error:"Enter a Hedera account ID or EVM address."});
  try{
    const options={signal:AbortSignal.timeout(8000)};
    const response=await fetch(mirror+"/accounts/"+requested,options);
    if(response.status===404)return res.status(404).json({error:"No such testnet account."});
    if(!response.ok)throw Error();
    const account=await response.json();
    if(account.deleted||account.account!==payer)return res.status(404).json({error:"No PerpWake agent registered to this account."});
    const topic=await findTopic(payer).catch(()=>null);
    const report={network:"hedera-testnet",payer,accountUrl:"https://hashscan.io/testnet/account/"+payer,topic:null,decisions:[]};
    const balance = account.balance?.balance;
    if (Number.isSafeInteger(balance) && balance >= 0) {
      report.reserve = {
        balanceTinybar: String(balance),
        floorTinybar: String(budget.floor),
        check: BigInt(balance) >= budget.floor ? "HOLD" : "PREFLIGHT_REQUIRED",
        timestamp: account.balance.timestamp,
      };
    }
    if(!topic)return res.json(report);
    if(!accountId.test(topic))throw Error();
    const messages=await fetch(mirror+"/topics/"+topic+"/messages?order=desc&limit=25",options);
    if(!messages.ok)throw Error();
    report.topic=topic;
    report.decisions=(await messages.json()).messages.filter(m=>m.payer_account_id===payer).map(m=>({
      sequence:m.sequence_number,time:m.consensus_timestamp,message:Buffer.from(m.message,"base64").toString("utf8")
    }));
    return res.json(report);
  }catch{return res.status(503).json({error:"Could not verify the testnet report. Try again."});}
}
