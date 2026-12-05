import {sampleHedera} from "../src/hedera-spot.js";
export default async function handler(req,res){
  if(req.method!=="GET")return res.status(405).end();
  try{
    const data=await sampleHedera();
    res.setHeader("Cache-Control","s-maxage=5");
    res.json(data);
  }catch(e){res.status(503).json({error:e.message});}
}
