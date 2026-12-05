import {setTimeout as sleep} from "node:timers/promises";
import {sampleHedera} from "../src/hedera-spot.js";

// Stream one JSON record per observation. Interrupting the process cannot leave an order open.
const count=Number(process.argv[2] ?? 60);
if(!Number.isSafeInteger(count) || count<1)throw Error("Supply a positive observation count.");
for(let i=0;i<count;i++){
  try{
    console.log(JSON.stringify(await sampleHedera()));
  }catch(error){
    console.log(JSON.stringify({time:new Date().toISOString(),error:error.message}));
  }
  if(i+1<count)await sleep(5000);
}
