import {openArbFeed} from "../src/arb-feed.js";
import {scannerBases} from "../src/arb-markets.js";
import { terminalSymbols } from "../src/market-data.js";
import { openMarket } from "../src/terminal-feed.js";

export default async function handler(req, res) {
  const { market } = req.query;
  if (req.method !== "GET" || typeof market !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(market))
    return res.status(400).json({ error: "Expected a supported market" });
  const mapped=Object.hasOwn(terminalSymbols,market);
  if(!mapped) {
    try {
      const r=await fetch("https://api.arcus.xyz/v1/markets",{signal:AbortSignal.timeout(5000)});
      if(!r.ok) throw Error();
      if(!(await r.json()).markets.some(m=>m.marketDisplayName===market)) return res.status(404).end();
    } catch {return res.status(502).json({error:"Catalog unavailable"});}
  }
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.write("retry: 1000\n\n");
  const books = {},
    status = mapped ? {} : {Binance:"Unmapped",Bybit:"Unmapped"};
  let next, blocked = false, dirty = true, ended = false;
  const schedule = () => {
    dirty = true;
    if (!next && !blocked && !ended) next = setTimeout(send, 50);
  };
  function send() {
    next = undefined;
    if (ended || blocked || !dirty || res.destroyed) return;
    dirty = false;
    blocked = !res.write("data: " + JSON.stringify({ market, time: Date.now(), books, status }) + "\n\n");
  }
  const drain = () => {
    blocked = false;
    if (dirty) schedule();
  };
  res.on("drain", drain);
  const base=market.replace(/-USD$/,"");
  const feed=scannerBases.includes(base) && market===base+"-USD" ? openArbFeed(base) : null;
  const sample=feed && setInterval(()=>{
    for(const venue of ["Arcus","Binance","Bybit","Aster","Hyperliquid"]){
      const q=feed.books.get(venue);
      books[venue]=q ? {...q,eventUs:q.time*1000,receivedAtMs:q.received,valid:true} : null;
    }
    schedule();
  },200);
  const close = feed ? ()=>{clearInterval(sample);feed.close();} : openMarket(market, q => {
    books[q.venue] = q.valid ? q : null;
    status[q.venue] = q.valid ? "receiving" : "invalid quote";
    schedule();
  }, (venue, message) => {
    books[venue] = null;
    status[venue] = message;
    schedule();
  }, !mapped);
  schedule();
  const heartbeat = setInterval(schedule, 2000);
  let timeout;
  try {
    await new Promise(resolve => {
      res.once("close", resolve);
      timeout = setTimeout(resolve, 24000);
    });
  } finally {
    ended = true;
    res.off("drain", drain);
    clearTimeout(next);
    clearInterval(heartbeat);
    clearTimeout(timeout);
    close();
    if (!res.destroyed) res.end();
  }
}
