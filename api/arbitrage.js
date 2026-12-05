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
  const feed = openArbFeed(base);
  let timer, end;
  try {
    await new Promise((resolve) => {
      res.once("close", resolve);
      function send() {
        if (res.destroyed || res.writableNeedDrain) return;
        const now = Date.now(),
          books = [...feed.books.values()],
          routes = rankRoutes(books, feed.fx, now);
        res.write(
          "data: " +
            JSON.stringify({
              base,
              now,
              venues: publicVenues.map((venue) => {
                const b = feed.books.get(venue);
                return {
                  name: venue,
                  fresh: Boolean(validBook(b, now, arbDefaults.fresh)),
                  last: b?.time,
                  bid:b?.bid,ask:b?.ask,bidSize:b?.bidSize,askSize:b?.askSize,currency:b?.currency,
                };
              }),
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
    clearTimeout(end);
    feed.close();
    if (!res.destroyed) res.end();
  }
}
