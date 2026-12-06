import https from "node:https";
import {readFileSync} from "node:fs";
import {verifyOwnerSession} from "./login.js";

const nodaroo="https://us4.nodaroo.fun:25600";
const ca=readFileSync(new URL("../worker/nodaroo-public.pem",import.meta.url));

function relay(path,body,cookie,timeout=7000){
  return new Promise((resolve,reject)=>{
    const origin=new URL(process.env.SHADOW_WORKER_URL || nodaroo);
    if(origin.protocol!=="https:" || origin.username || origin.password || origin.pathname!=="/" || origin.search || origin.hash)
      throw Error("Invalid HTTPS worker origin");
    const req=https.request(new URL(path,origin),{ca:origin.origin===nodaroo?ca:undefined,method:body?"POST":"GET",
      signal:AbortSignal.timeout(timeout),headers:body?{"Content-Type":"application/json",cookie}:{}},response=>{
      let data="";
      response.on("error",reject);
      response.on("data",chunk=>{data+=chunk;if(data.length>250000)response.destroy(Error("Response too large"));});
      response.on("end",()=>{try{resolve({status:response.statusCode,value:JSON.parse(data)});}catch(e){reject(e);}});
    });
    req.on("error",reject);
    req.end(body);
  });
}
export default async function handler(req,res){
  res.setHeader("Cache-Control","private, no-store");
  try{
    if(req.method==="GET"){
      const r=await relay(req.query?.strategy==="carry"?"/carry":"/health");
      return res.status(r.status).json(r.value);
    }
    if(req.method!=="POST")return res.status(405).end();
    if(req.headers.origin!=="https://perpwake.vercel.app")return res.status(403).end();
    const cookie=(req.headers.cookie||"").split(/;\s*/).filter(c=>/^__Host-pw-(privy|session)=/.test(c)).join("; ");
    let owner;
    try{owner=(await verifyOwnerSession(cookie)).address;}catch{return res.status(401).json({error:"Sign in with Privy."});}
    if(JSON.parse(req.body.message).owner?.toLowerCase()!==owner)return res.status(403).end();
    const r=await relay("/command",JSON.stringify(req.body),cookie,["strategyStart","budgetBuy"].includes(JSON.parse(req.body.message).action)?60000:7000);
    return res.status(r.status).json(r.value);
  }catch{return res.status(503).json({error:"Shadow worker unavailable."});}
}
