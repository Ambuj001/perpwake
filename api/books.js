import { terminalSymbols } from "../src/market-data.js";
import { openMarket } from "../src/terminal-feed.js";

export default async function handler(req, res) {
  const { market } = req.query;
  if (req.method !== "GET" || !Object.hasOwn(terminalSymbols, market))
    return res.status(400).json({ error: "Expected a supported market" });
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.write("retry: 1000\n\n");
  const books = {},
    status = {};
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
