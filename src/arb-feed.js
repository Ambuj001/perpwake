import {edgeBook} from "./edgex-market.js";
import { openMarket } from "./terminal-feed.js";
import { openConversion } from "../harness/quote-currency.js";
import { scannerBases, equityBases } from "./arb-markets.js";

export const publicVenues = [
  "Arcus",
  "edgeX",
  "Hyperliquid",
  "Aster",
  "Paradex",
  "GRVT",
  "Binance",
  "Bybit",
];
function stream(url, subscribe, read, clear) {
  let socket,
    timer,
    stopped = false;
  function connect() {
    if (stopped) return;
    socket = new WebSocket(url);
    socket.onopen = () => {
      if (subscribe) socket.send(JSON.stringify(subscribe));
    };
    socket.onmessage = (e) => {
      if (!stopped) {
        try {
          read(JSON.parse(e.data), socket);
        } catch {
          clear();
        }
      }
    };
    socket.onerror = clear;
    socket.onclose = () => {
      clear();
      if (!stopped) timer = setTimeout(connect, 1400);
    };
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket.onclose = null;
    socket.close();
  };
}
export function openArbFeed(base, { feeFloor = 6, lighterBtc = false } = {}) {
  if (!scannerBases.includes(base)) throw Error("Unmapped underlying");
  const books = new Map(),
    fx = {},
    stops = [],
    venueFees = {},
    histories = new Map();
  const set = (venue, currency, bid, ask, bidSize, askSize, time) => {
    const fields = [bid, ask, bidSize, askSize, time].map(Number);
    if (fields.some((x) => !Number.isFinite(x) || x <= 0) || +ask < +bid) {
      books.delete(venue);
      return;
    }
    const previous = books.get(venue);
    if (previous && +time < previous.time) return;
    const history = histories.get(venue) ?? [];
    while (history.length && history[0].time < fields[4] - 2500)
      history.shift();
    const mid = (fields[0] + fields[1]) / 2,
      anchor = history.find(
        (point) =>
          point.time >= fields[4] - 2000 && point.time <= fields[4] - 1000,
      );
    if (!history.length || fields[4] - history.at(-1).time >= 50)
      history.push({ time: fields[4], mid });
    histories.set(venue, history);
    books.set(venue, {
      venue,
      base,
      currency,
      motion: anchor ? 10000 * (mid / anchor.mid - 1) : null,
      bid: +bid,
      ask: +ask,
      bidSize: +bidSize,
      askSize: +askSize,
      time: +time,
      received: Date.now(),
      kind: ["Binance", "Bybit"].includes(venue) ? "reference" : "dex",
      fee: Math.max(feeFloor, venueFees[venue] ?? 0),
    });
  };
  const market = base + "-USD";
  const stopArc = openMarket(
    market,
    (q) => {
      if (q.valid)
        set(
          q.venue,
          q.venue === "Arcus" ? "USD" : "USDT",
          q.bid,
          q.ask,
          q.bidSize,
          q.askSize,
          q.eventUs / 1000,
        );
      else books.delete(q.venue);
    },
    (venue) => books.delete(venue),
  );
  stops.push(stopArc);
  let genericStops = false;
  fetch("https://api.arcus.xyz/v1/markets/feeSchedules", {
    signal: AbortSignal.timeout(4000),
  })
    .then((r) => r.json())
    .then((j) => {
      const ppm = j.feeSchedules.find((f) => f.marketDisplayName === market)
        ?.tiers[0]?.takerFeePpm;
      if (!genericStops && Number.isFinite(ppm)) venueFees.Arcus = ppm / 100;
    })
    .catch(() => {});
  const connect = (venue, url, sub, read) =>
    stops.push(stream(url, sub, read, () => books.delete(venue)));
  if (!equityBases.includes(base)) {
    if (lighterBtc && base === "BTC") {
      connect("Lighter", "wss://mainnet.zklighter.elliot.ai/stream",
        { type: "subscribe", channel: "ticker/1" }, (message, socket) => {
          if (message.type === "ping") {
            socket.send(JSON.stringify({ type: "pong" }));
            return;
          }
          if (message.channel !== "ticker:1" ||
              !["subscribed/ticker", "update/ticker"].includes(message.type)) return;
          const tick = message.ticker;
          if (tick?.s !== "BTC" || !Number.isSafeInteger(tick.last_updated_at)) {
            books.delete("Lighter");
            return;
          }
          set("Lighter", "USDC", tick.b?.price, tick.a?.price, tick.b?.size,
            tick.a?.size, tick.last_updated_at / 1000);
        });
    }
    stops.push(edgeBook(base,set,()=>books.delete("edgeX")));
    connect(
      "Hyperliquid",
      "wss://api.hyperliquid.xyz/ws",
      { method: "subscribe", subscription: { type: "l2Book", coin: base } },
      (m) => {
        const d = m.data;
        if (m.channel !== "l2Book" || d?.coin !== base) return;
        const b = d.levels?.[0]?.[0],
          a = d.levels?.[1]?.[0];
        set("Hyperliquid", "USDC", b?.px, a?.px, b?.sz, a?.sz, d.time);
      },
    );
    connect(
      "Aster",
      "wss://fstream.asterdex.com/ws/" + base.toLowerCase() + "usdt@bookTicker",
      null,
      (m) => {
        if (m.e === "bookTicker" && m.s === base + "USDT")
          set("Aster", "USDT", m.b, m.a, m.B, m.A, m.T);
      },
    );
    const paradex = base + "-USD-PERP";
    const updateParadex = (book) => {
      if (book?.market === paradex)
        set("Paradex", "USD", book.bid, book.ask, book.bid_size, book.ask_size, book.last_updated_at);
    };
    connect(
      "Paradex",
      "wss://ws.api.prod.paradex.trade/v1",
      {
        jsonrpc: "2.0",
        method: "subscribe",
        params: { channel: "bbo." + paradex },
        id: 1,
      },
      (message) => updateParadex(message.params?.data),
    );
    // Quiet markets can go a whole session without a BBO event. Preserve the venue timestamp.
    let snapshotTimer;
    async function refreshParadex() {
      if (!books.has("Paradex") || Date.now() - books.get("Paradex").time > 2000) {
        try {
          const response = await fetch("https://api.prod.paradex.trade/v1/bbo/" + encodeURIComponent(paradex), {
            signal: AbortSignal.timeout(3000), cache: "no-store",
          });
          if (response.ok && !genericStops) updateParadex(await response.json());
        } catch { /* An unavailable snapshot cannot qualify a route. */ }
      }
      if (!genericStops) snapshotTimer = setTimeout(refreshParadex, 2500);
    }
    void refreshParadex();
    stops.push(() => clearTimeout(snapshotTimer));
    const grvt = base + "_USDT_Perp";
    connect(
      "GRVT",
      "wss://market-data.grvt.io/ws/full",
      {
        jsonrpc: "2.0",
        id: 1,
        method: "subscribe",
        params: { stream: "v1.book.s", selectors: [grvt + "@500-100"] },
      },
      (m) => {
        const d = m.feed;
        if (d?.instrument !== grvt) return;
        const b = d.bids?.[0],
          a = d.asks?.[0];
        set(
          "GRVT",
          "USDT",
          b?.price,
          a?.price,
          b?.size,
          a?.size,
          Number(BigInt(d.event_time) / 1000000n),
        );
      },
    );
  }
  stops.push(
    openConversion((q) => {
      if (q)
        fx["USDC/USDT"] = {
          ...q,
          time: q.eventUs / 1000,
          received: q.receivedAtMs,
        };
      else delete fx["USDC/USDT"];
    }),
  );
  const stablePairs = ["USDT-USD"];
  stops.push(
    stream(
      "wss://ws-feed.exchange.coinbase.com",
      { type: "subscribe", product_ids: stablePairs, channels: ["ticker"] },
      (m) => {
        if (m.type !== "ticker" || m.product_id !== "USDT-USD") return;
        fx["USDT/USD"] = {
          bid: +m.best_bid,
          ask: +m.best_ask,
          bidSize: +m.best_bid_size,
          askSize: +m.best_ask_size,
          time: Date.parse(m.time),
          received: Date.now(),
        };
      },
      () => {
        delete fx["USDT/USD"];
      },
    ),
  );
  return {
    books,
    fx,
    set,
    setFee(venue, fee) {
      if (Number.isFinite(fee)) {
        venueFees[venue] = fee;
        const b = books.get(venue);
        if (b) b.fee = Math.max(feeFloor, fee);
      }
    },
    close() {
      genericStops = true;
      for (const stop of stops) stop();
    },
  };
}
