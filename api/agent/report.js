export default async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  const topic=process.env.HEDERA_DECISION_TOPIC_ID,payer=process.env.HEDERA_AGENT_ACCOUNT_ID;
  if(![topic,payer].every(id=>/^0\.0\.[1-9]\d*$/.test(id||"")))return res.status(503).json({error:"Decision topic and agent payer are not configured."});
  try{
    const response=await fetch("https://testnet.mirrornode.hedera.com/api/v1/topics/"+topic+"/messages?order=desc&limit=25",{signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error();
    const {messages}=await response.json();
    const decisions=messages.filter(m=>m.payer_account_id===payer).map(m=>({sequence:m.sequence_number,time:m.consensus_timestamp,message:Buffer.from(m.message,"base64").toString("utf8")}));
    return res.json({network:"hedera-testnet",topic,payer,decisions});
  }catch{return res.status(503).json({error:"Mirror node unavailable."});}
}
