import {collect} from "./inputs.js";
import {decideRefill} from "../src/treasury-agent.js";
if(!process.argv.includes("--inputs-only")&&!process.argv.includes("--dry-run"))throw Error("Select --inputs-only or --dry-run");
const inputs=await collect();
if(process.argv.includes("--inputs-only"))console.log(JSON.stringify(inputs));
else{
  const account=process.env.HEDERA_ACCOUNT_ID||process.env.HEDERA_AGENT_ACCOUNT_ID;
  const decision=await decideRefill(account);
  console.log(JSON.stringify({mode:"TESTNET_PREFLIGHT",account,decision,inputs},null,2));
}
