import {randomBytes} from "node:crypto";
import {verifyMessage,isAddress} from "viem";

const sessionName="__Host-pw-session", challengeName="__Host-pw-challenge";
const lifetime=8*3600;
function cookie(name,value,seconds) {
  return name+"="+value+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+seconds;
}
function message(origin,p) {
  return ["Sign in to PerpWake",origin,"Account: "+p.address,"Nonce: "+p.nonce,"Issued: "+p.issued,"This signs you in for eight hours. No trading permission is granted."].join("\n");
}
const encode=p=>Buffer.from(JSON.stringify(p)).toString("base64url");
const decode=v=>JSON.parse(Buffer.from(v,"base64url").toString());
export default async function handler(req,res){
  res.setHeader("Cache-Control","private, no-store");
  const origin="https://"+req.headers.host;
  const cookies=Object.fromEntries((req.headers.cookie||"").split(/; */).map(c=>c.split("=")));
  try {
    if(req.method==="POST" && req.headers.origin!==origin)return res.status(403).end();
    if(req.method==="POST" && req.body?.action==="logout"){
      res.setHeader("Set-Cookie",[cookie(sessionName,"",0),cookie(challengeName,"",0)]);
      return res.json({address:null});
    }
    if(req.method==="POST" && req.body?.action==="challenge" && isAddress(req.body.address)){
      const p={address:req.body.address.toLowerCase(),nonce:randomBytes(24).toString("hex"),issued:Date.now()};
      res.setHeader("Set-Cookie",cookie(challengeName,encode(p),120));
      return res.json({message:message(origin,p)});
    }
    const signing=req.method==="POST" && req.body?.action==="verify";
    if(!signing && req.method!=="GET")return res.status(405).end();
    if(!signing && !cookies[sessionName])return res.json({address:null});
    const p=decode(cookies[signing?challengeName:sessionName]);
    const age=Date.now()-p.issued;
    if(!Number.isFinite(age)||age<0||age>(signing?120:lifetime)*1000)throw Error();
    const signature=signing?req.body.signature:p.signature;
    if(!await verifyMessage({address:p.address,message:message(origin,p),signature}))throw Error();
    if(signing)res.setHeader("Set-Cookie",[cookie(challengeName,"",0),cookie(sessionName,encode({...p,signature}),lifetime)]);
    return res.json({address:p.address,expires:p.issued+lifetime*1000});
  }catch{return res.status(401).json({address:null,error:"Sign-in expired or declined."});}
}
