import test from "node:test";
import assert from "node:assert/strict";
import {generatePrivateKey,privateKeyToAccount} from "viem/accounts";
import {loginHandler} from "../api/login.js";
test("wallet login issues an owner-bound session and clears it on logout",async()=>{
 const login=loginHandler(async t=>{if(t!=="test")throw Error();return "did:privy:unit"});
 const origin="https://perpwake.vercel.app";
 const wallet=privateKeyToAccount(generatePrivateKey());
 async function request(body,cookie="",source=origin){
  const res={headers:{},code:200,setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},json(v){this.value=v},end(){}};
  await login({method:body?"POST":"GET",headers:{host:"perpwake.vercel.app",origin:source,authorization:"Bearer test",cookie},body},res);
  return res;
 }
 assert.equal((await request({action:"challenge",address:wallet.address},"","https://example.org")).code,403);
 const c=await request({action:"challenge",address:wallet.address});
 const cc=c.headers["Set-Cookie"].split(";")[0];
 const signature=await wallet.signMessage({message:c.value.message});
 assert.equal((await request({action:"verify",signature})).code,401);
 const ok=await request({action:"verify",signature},cc);
 const sc=ok.headers["Set-Cookie"].map(c=>c.split(";")[0]).join("; ");
 assert.equal((await request(null,sc)).value.address,wallet.address.toLowerCase());
 assert.ok((await request({action:"logout"},sc)).headers["Set-Cookie"].every(c=>c.includes("Max-Age=0")));
});
