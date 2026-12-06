import {randomBytes} from "node:crypto";
import {verifyMessage,isAddress} from "viem";

import {createRemoteJWKSet,jwtVerify} from "jose";
const appId=process.env.PRIVY_APP_ID || "cmxac9hdr02h70gjs6cl4wcjh";
const jwks=createRemoteJWKSet(new URL("https://auth.privy.io/api/v1/apps/"+appId+"/jwks.json"));
const tokenName="__Host-pw-privy";
export async function privySubject(token){
  const {payload}=await jwtVerify(token,jwks,{issuer:"privy.io",audience:appId,algorithms:["ES256"],requiredClaims:["sub","exp","sid"]});
  if(!payload.sub.startsWith("did:privy:"))throw Error();
  return payload.sub;
}
const sessionName="__Host-pw-session", challengeName="__Host-pw-challenge";
const lifetime=8*3600;
function cookie(name,value,seconds) {
  return name+"="+value+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+seconds;
}
function message(origin,p) {
  return ["Sign in to PerpWake",origin,"Privy user: "+p.subject,"Account: "+p.address,"Nonce: "+p.nonce,"Issued: "+p.issued,"This signs you in for eight hours. No trading permission is granted."].join("\n");
}
const encode=p=>Buffer.from(JSON.stringify(p)).toString("base64url");
const decode=v=>JSON.parse(Buffer.from(v,"base64url").toString());
export function loginHandler(subjectFor){return async function handler(req,res){
  res.setHeader("Cache-Control","private, no-store");
  const origin="https://"+req.headers.host;
  const cookies=Object.fromEntries((req.headers.cookie||"").split(/; */).map(c=>c.split("=")));
  try {
    if(req.method==="POST" && req.headers.origin!==origin)return res.status(403).end();
    if(req.method==="POST" && req.body?.action==="logout"){
      res.setHeader("Set-Cookie",[cookie(tokenName,"",0),cookie(sessionName,"",0),cookie(challengeName,"",0)]);
      return res.json({address:null});
    }
    if(req.method==="GET" && !cookies[sessionName])return res.json({address:null});
    // GET: the wallet-signed session (8 h) is the proof. The Privy token in it expires after ~1 h, so
    // checking it here made every page look signed out while the session was still valid.
    if(req.method==="GET"){
      const p=decode(cookies[sessionName]);
      const age=Date.now()-p.issued;
      if(!Number.isFinite(age)||age<0||age>lifetime*1000||!await verifyMessage({address:p.address,message:message(origin,p),signature:p.signature}))throw Error();
      return res.json({address:p.address,subject:p.subject,expires:p.issued+lifetime*1000});
    }
    const token=req.method==="GET"?cookies[tokenName]:req.headers.authorization?.replace(/^Bearer /,"");
    if(!token)throw Error();
    const subject=await subjectFor(token);
    if(req.method==="POST" && req.body?.action==="challenge" && isAddress(req.body.address)){
      const p={subject,address:req.body.address.toLowerCase(),nonce:randomBytes(24).toString("hex"),issued:Date.now()};
      res.setHeader("Set-Cookie",cookie(challengeName,encode(p),120));
      return res.json({message:message(origin,p)});
    }
    const signing=req.method==="POST" && req.body?.action==="verify";
    if(!signing && req.method!=="GET")return res.status(405).end();
    if(!signing && !cookies[sessionName])return res.json({address:null});
    const p=decode(cookies[signing?challengeName:sessionName]);
    if(p.subject!==subject)throw Error();
    const age=Date.now()-p.issued;
    if(!Number.isFinite(age)||age<0||age>(signing?120:lifetime)*1000)throw Error();
    const signature=signing?req.body.signature:p.signature;
    if(!await verifyMessage({address:p.address,message:message(origin,p),signature}))throw Error();
    if(signing)res.setHeader("Set-Cookie",[cookie(challengeName,"",0),cookie(sessionName,encode({...p,signature}),lifetime),cookie(tokenName,token,lifetime)]);
    return res.json({address:p.address,subject,expires:p.issued+lifetime*1000});
  }catch{return res.status(401).json({address:null,error:"Sign-in expired or declined."});}
}
}
export default loginHandler(privySubject);

export async function verifyOwnerSession(cookieHeader){
  const cookies=Object.fromEntries((cookieHeader||"").split(/; */).map(c=>c.split("=")));
  const p=decode(cookies[sessionName]);
  const subject=await privySubject(cookies[tokenName]).catch(()=>p.subject); // the wallet signature below is the proof
  const age=Date.now()-p.issued;
  if(p.subject!==subject || !Number.isSafeInteger(age) || age<0 || age>lifetime*1000 || !await verifyMessage({address:p.address,message:message("https://perpwake.vercel.app",p),signature:p.signature}))throw Error("Sign in again.");
  return {subject,address:p.address};
}
