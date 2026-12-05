import {hostedProvider} from "./hosted-provider.js";
import {modelReview,newModel} from "./model-review.js";
import { arbDefaults, createLedger, validBook } from "../src/arbitrage.js";
import { openArbFeed } from "../src/arb-feed.js";

// All hosted BTC sessions share public subscriptions. Each owns its own ledger.
let stream;
let subscribers = 0;
export function runRelay(config, state, persist) {
  // Standard Lighter marketable orders carry at least 300 ms of venue delay.
  const ledger = createLedger({...config,latency:Math.max(config.latency,300)}, state.ledger);
  stream ??= openArbFeed("BTC", {lighterBtc:true});
  subscribers++;

  let provider;
  let previous = "";
  let savedAt = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    const books = [...stream.books.values()].filter(q => ["Aster","Lighter"].includes(q.venue));
    const paused = state.halt === "owner pause";
    const quotes=books.filter(q=>validBook(q,now,config.fresh)).map(({venue,bid,ask,time})=>({venue,bid,ask,time}));
    const approved=!paused && (state.provider ? provider?.check(quotes,now) : modelReview(state,quotes,now));
    ledger.advance(books, stream.fx, now, "paired", () => approved, false);
    const snapshot = ledger.checkpoint();
    const marker = JSON.stringify([snapshot.entries,snapshot.closes,snapshot.cash,snapshot.halt,snapshot.positions]);
    if (now - savedAt < 5000 && marker === previous) return;
    Object.assign(state,{ledger:snapshot,cash:snapshot.cash,events:snapshot.entries+snapshot.closes,
      halt:snapshot.halt || (paused ? "owner pause" : null),pos:snapshot.positions.length || null,
      observedAt:now,quotes,venues:books.filter(q=>validBook(q,now,config.fresh)).map(q=>q.venue)});
    persist(previous && previous !== marker ? "shadow ledger updated" : null,now);
    previous=marker;
    savedAt=now;
  },100);
  return {detach(){provider?.stop();provider=null;},attach(kind,key){provider?.stop();state.provider=kind==="native"?null:kind;state.review=null;provider=state.provider?hostedProvider(kind,key,state,persist):null;state.model??=newModel();persist("hosted model enabled",Date.now());},stop(){provider?.stop();clearInterval(timer);if (--subscribers === 0){stream.close();stream=null;}}};
}
export function relayConfig(input) {
  const c = {kind:"hosted-relay",market:"BTC",...arbDefaults};
  for (const [field,min,max] of [["size",1,10000],["allocation",1,10000],["drawdown",0.01,100],["loss",0.01,10000]]) {
    const n=Number(input[field]);
    if (!Number.isFinite(n) || n<min || n>max) throw Error("Invalid "+field);
    c[field]=n;
  }
  if(c.size>c.allocation)throw Error("Order size exceeds allocation");
  return c;
}
