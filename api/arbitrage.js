import {openSpotFeed,spotRoutes} from "../src/spot-routes.js";
import {
  arbDefaults,
  rankRoutes,
  scannerBases,
  validBook,
} from "../src/arbitrage.js";
import { openArbFeed, publicVenues } from "../src/arb-feed.js";
export default async function handler(req, res) {
  const base = req.query.base ?? "BTC";
  if (req.method !== "GET" || !scannerBases.includes(base))
    return res.status(400).json({ error: "Unknown instrument" });
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.write("retry: 1000\n\n");
  const spot = req.query.mode === "spot";
  const feed = spot ? openSpotFeed(base) : openArbFeed(base,{lighterBtc:base==="BTC"});
  // The BTC monitor shows Lighter REST snapshots. Receipt time is not an exchange timestamp.
  const monitor = base === "BTC" && req.query.view === "monitor";
  let lighter, poll, stopped = false;
  async function sampleLighter() {
    try {
      const response = await fetch("https://mainnet.zklighter.elliot.ai/api/v1/orderBookOrders?market_id=1&limit=1", {cache:"no-store", signal:AbortSignal.timeout(3000)});
      if (!response.ok) throw Error();
      const {asks,bids} = await response.json();
      const ask = Number(asks?.[0]?.price), bid = Number(bids?.[0]?.price);
      lighter = Number.isFinite(ask) && bid > 0 && ask >= bid ? {bid,ask,received:Date.now(),currency:"USD"} : null;
    } catch { lighter = null; }
    if (!stopped) poll = setTimeout(sampleLighter,1500);
  }
  if (monitor) void sampleLighter();
  let timer, end;
  try {
    await new Promise((resolve) => {
      res.once("close", resolve);
      function send() {
        if (res.destroyed || res.writableNeedDrain) return;
        const now = Date.now(),
          books = [...feed.books.values()],
          routes = spot ? [] : rankRoutes(books, feed.fx, now);
        res.write(
          "data: " +
            JSON.stringify({
              base,
              now,
              spot: spot ? spotRoutes(books,now,validBook) : [],
              venues: (spot ? ["Coinbase","Kraken"] : base==="BTC" ? [...publicVenues,"Lighter"] : publicVenues).map((venue) => {
                const b = feed.books.get(venue);
                return {
                  name: venue,
                  fresh: Boolean(validBook(b, now, arbDefaults.fresh)),
                  last: b?.time,
                  bid:b?.bid,ask:b?.ask,bidSize:b?.bidSize,askSize:b?.askSize,currency:b?.currency,
                };
              }),
              ...(monitor ? {lighterSnapshot:lighter} : {}),
              paired: routes.filter((r) => r.mode === "paired").slice(0, 5),
              lead: routes.filter((r) => r.mode === "lead").slice(0, 5),
            }) +
            "\n\n",
        );
      }
      send();
      timer = setInterval(send, 400);
      end = setTimeout(resolve, 24000);
    });
  } finally {
    clearInterval(timer);
    stopped = true;
    clearTimeout(poll);
    clearTimeout(end);
    feed.close();
    if (!res.destroyed) res.end();
  }
}
