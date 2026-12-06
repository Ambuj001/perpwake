// The private TLS key stays on the persistent container volume across restarts.
import {execFileSync} from "node:child_process";
import {existsSync,readFileSync} from "node:fs";
import {X509Certificate} from "node:crypto";
import {join} from "node:path";
const dir=process.env.SERVER_HOME || "/home/container";
const bedrockEnv=join(dir,'.bedrock.env');
if (existsSync(bedrockEnv)) process.loadEnvFile(bedrockEnv);
const key=join(dir,"relay-tls.key"), cert=join(dir,"relay-tls.pem");
if(!existsSync(key) && !existsSync(cert)){
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","365","-keyout",key,"-out",cert,"-subj","/CN=us4.nodaroo.fun","-addext","subjectAltName=DNS:us4.nodaroo.fun"],{stdio:"ignore"});
}
process.env.SHADOW_TLS_CERT=cert;
process.env.SHADOW_TLS_KEY=key;
process.env.REQUIRE_PRIVY="1";
console.log("Relay TLS fingerprint",new X509Certificate(readFileSync(cert)).fingerprint256);
await import("./service.js");
const {recordSpot}=await import("./hedera-session.js");
void recordSpot(join(dir,"hedera-shadow-size-study-01.ndjson")).catch(error=>console.error("Spot session:",error.message));
const {recordCarry}=await import("./hbar-carry.js");
void recordCarry(join(dir,"hbar-carry.ndjson")).catch(error=>console.error("HBAR recorder:",error.message));
