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
  const close = openMarket(
    market,
    (q) => {
      books[q.venue] = q.valid ? q : null;
      status[q.venue] = q.valid ? "receiving" : "invalid quote";
    },
    (v, msg) => {
      books[v] = null;
      status[v] = msg;
    },
    !mapped,
  );
  let timer, timeout;
  try {
    await new Promise((resolve) => {
      res.once("close", resolve);
      timer = setInterval(
        () =>
          res.write(
            "data: " +
              JSON.stringify({ market, time: Date.now(), books, status }) +
              "\n\n",
          ),
        500,
      );
      timeout = setTimeout(resolve, 24000);
    });
  } finally {
    close();
    clearInterval(timer);
    clearTimeout(timeout);
    if (!res.destroyed) res.end();
  }
}
