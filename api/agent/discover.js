import {discover} from "../../src/sponsors/ens.js";
export default async function handler(req,res){
  const name=req.query.name;
  if(typeof name!=="string"||name.length>255||!name.endsWith(".eth"))return res.status(400).json({error:"Enter a Sepolia .eth name."});
  try{
    const r=await discover(name);
    return res.status(r.discovery==="RESOLVED"?200:404).json(r);
  }catch{return res.status(503).json({error:"Could not resolve this name."});}
}
