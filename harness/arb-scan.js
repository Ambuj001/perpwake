import { equityBases } from "../src/arb-markets.js";
import { openArbFeed } from "../src/arb-feed.js";
import {
  arbDefaults,
  createLedger,
  rankRoutes,
  scannerBases,
} from "../src/arbitrage.js";
import { venueNames, venueBookStream } from "./venues.js";
import { pathToFileURL } from "node:url";
const extraVenues = ["apex", "dydx", "lighter"];
let marketsReady;
async function publicClients() {
  if (!marketsReady) {
    marketsReady = import("ccxt").then(async ({ default: ccxt }) => {
      const results = await Promise.allSettled(
        extraVenues.map(async (id) => {
          const client = new ccxt[id]({ enableRateLimit: true, timeout: 5500 });
          await client.loadMarkets();
          return client;
        }),
      );
      const available = results
        .filter((r) => r.status === "fulfilled")
        .map((r) => r.value);
      if (available.length < extraVenues.length) marketsReady = undefined;
      return available;
    });
  }
  return marketsReady;
}
export function instrumentFeed(base) {
  const feed = openArbFeed(base),
    closes = [];
  let stopped = false;
  if (!equityBases.includes(base))
    void publicClients()
      .then(async (clients) => {
        for (const client of clients) {
          if (stopped) return;
          const m = Object.values(client.markets).find(
            (m) =>
              m.active !== false &&
              m.swap &&
              m.linear &&
              m.base === base &&
              ["USDC", "USDT", "USD"].includes(m.quote) &&
              !m.expiry,
          );
          if (!m) continue;
          const name = venueNames[client.id];
          const close = await venueBookStream(client, m, false, (q) => {
            if (!stopped && q)
              feed.set(
                name,
                m.quote,
                q.bid,
                q.ask,
                q.bidSize,
                q.askSize,
                q.eventUs / 1000,
              );
            else feed.books.delete(name);
          });
          if (stopped) close();
          else closes.push(close);
        }
      })
      .catch(() => {});
  return {
    feed,
    close() {
      stopped = true;
      feed.close();
      closes.forEach((fn) => fn());
    },
  };
}

export function startScanner(base, config = {}, options = {}) {
  const c = { ...arbDefaults, ...config };
  const ledger = createLedger(c),
    seen = new Set(),
    best = { paired: null, lead: null };
  let stopped = false,
    stopping = false,
    samples = 0,
    positive = 0,
    ageMax = 0,
    last = [],
    timer,
    frames = { paired: 0, lead: 0 };
  const universe =
    base === "ALL"
      ? (options.bases || scannerBases).filter(
          (b) => options.mode !== "paired" || !equityBases.includes(b),
        )
      : [base];
  const feeds = new Map();
  let cursor = 0,
    nextRotation = 0,
    pinned = null;
  const visited = new Set();
  function rotate(now) {
    if (now < nextRotation || stopping) return;
    nextRotation = now + 15000;
    const keep = new Set(ledger.summary().positions.map((p) => p.base));
    if (pinned) keep.add(pinned);
    for (let i = 0; i < Math.min(4, universe.length); i++)
      keep.add(universe[(cursor + i) % universe.length]);
    cursor = (cursor + 4) % universe.length;
    for (const [b, stream] of feeds)
      if (!keep.has(b)) {
        stream.close();
        feeds.delete(b);
      }
    for (const b of keep)
      if (!feeds.has(b)) {
        feeds.set(b, (options.instrumentFeed || instrumentFeed)(b));
        visited.add(b);
      }
  }
  rotate(Date.now());
  function tick() {
    const now = Date.now();
    rotate(now);
    const books = [],
      fx = {};
    for (const { feed } of feeds.values()) {
      books.push(...feed.books.values());
      for (const [pair, q] of Object.entries(feed.fx))
        if (!fx[pair] || fx[pair].time < q.time) fx[pair] = q;
    }
    for (const q of books) seen.add(q.venue);
    last = ledger.advance(
      books,
      fx,
      now,
      options.mode ?? "both",
      options.allow ?? (() => true),
      stopping,
    );
    samples++;
    if (last.some((r) => r.net >= c.edge && r.depth >= c.size)) positive++;
    for (const mode of ["paired", "lead"]) {
      const row = last.find((r) => r.mode === mode);
      if (row) {
        frames[mode]++;
        ageMax = Math.max(ageMax, now - row.time);
        if (!best[mode] || best[mode].net < row.net) best[mode] = { ...row };
      }
    }
    if (stopping && !ledger.summary().positions.length) close();
  }
  function close() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    for (const stream of feeds.values()) stream.close();
  }
  timer = setInterval(tick, 100);
  return {
    feedFor(b) {
      return feeds.get(b)?.feed;
    },
    pin(b) {
      pinned = b;
    },
    get rows() {
      return last;
    },
    get stopped() {
      return stopped;
    },
    stop() {
      stopping = true;
      tick();
    },
    close,
    summary() {
      return {
        base,
        samples,
        marketsSeen: [...visited],
        frames,
        positive,
        venues: [...seen],
        best,
        ageMax,
        ...ledger.summary(),
      };
    },
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const base = (process.argv[2] || "BTC").toUpperCase(),
    seconds = Number(process.argv[3] || 120);
  if (
    (base !== "ALL" && !scannerBases.includes(base)) ||
    !Number.isInteger(seconds) ||
    seconds < 5 ||
    seconds > 86400
  )
    throw Error("Use a supported symbol or ALL and 5–86400 seconds.");
  const start = new Date().toISOString(),
    runs = [startScanner(base)];
  const finish = () => {
    runs.forEach((r) => r.close());
    console.log(
      JSON.stringify(
        {
          start,
          end: new Date().toISOString(),
          model: arbDefaults,
          feeFloorBps: 6,
          runs: runs.map((r) => r.summary()),
        },
        null,
        2,
      ),
    );
    process.exit(0);
  };
  process.once("SIGINT", finish);
  setTimeout(finish, seconds * 1000);
}
