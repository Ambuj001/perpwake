import {sampleHedera} from "../src/hedera-spot.js";
import {open} from "node:fs/promises";
import {setTimeout as wait} from "node:timers/promises";
export async function recordSpot(file){
  let log;
  try{log=await open(file,"wx");}catch(e){if(e.code==="EEXIST")return;throw e;}
  try{
    for(let i=0;i<30;i++){
      const size=[10,50,250][i%3];
      let result;
      try{result=await sampleHedera(size);}catch(e){result={startingUSDC:size,error:e.message};}
      await log.writeFile(JSON.stringify({sampledAt:new Date().toISOString(),...result})+"\n");
      if(i<29)await wait(5000);
    }
  }finally{await log.close();}
}
