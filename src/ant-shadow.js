// Prospective post-only order intents. A public tape audit determines hypothetical fills.
import { openSync, writeSync, closeSync } from "node:fs";
import { openMarket } from "./terminal-feed.js";
import { fresh } from "./market-data.js";
const [file, secondsArg = "360"] = process.argv.slice(2);
const seconds = Number(secondsArg);
if (!file || !(seconds >= 5 && seconds <= 86400))
  throw Error("Expected a new journal filename and session duration");
const wallet = "0x00cb7b8d4b50061677c170b8c69a7ea2eb25aad1";
const schedules = await fetch("https://api.arcus.xyz/v1/markets/feeSchedules", {
  signal: AbortSignal.timeout(8000),
}).then((r) => r.json());
const tier = schedules.feeSchedules.find(
  (m) => m.marketDisplayName === "ANT-USD",
).tiers[0];
const maker = tier.makerFeePpm / 100,
  taker = tier.takerFeePpm / 100;
const fd = openSync(file, "wx"),
  log = (type, values) =>
    writeSync(fd, JSON.stringify({ type, time: Date.now(), ...values }) + "\n");
const venues = ["Arcus", "Binance", "Bybit"],
  history = new Map(venues.map((v) => [v, []]));
const start = Date.now(),
  end = start + seconds * 1000;
const config = { maxQuoteAgeMs: 200, maxEventAgeMs: 500 };
let pending = false,
  busyUntil = 0,
  id = 0,
  closed = false,
  polling = false;
const seen = new Set();
function quote(venue, at) {
  const q = history.get(venue).findLast((q) => q.receivedAtMs <= at);
  return fresh(q, at, config) ? q : null;
}
const mid = (q) => (q.ask + q.bid) / 2;
function evaluate() {
  pending = false;
  const now = Date.now();
  if (now < busyUntil || now > end - 2500) return;
  const current = venues.map((v) => quote(v, now)),
    past = venues.map((v) => quote(v, now - 300));
  if (![...current, ...past].every(Boolean)) return;
  const [arc, bin, by] = current,
    [oldArc, oldBin, oldBy] = past;
  const move = mid(bin) - mid(oldBin),
    sign = Math.sign(move);
  if (sign * (mid(by) - mid(oldBy)) <= 0) return;
  const px = sign > 0 ? arc.bid : arc.ask;
  const score =
    ((sign * (mid(oldArc) + move - px) - (arc.ask - arc.bid) / 2) / px) *
      10000 -
    maker -
    taker -
    2;
  if (score <= 1) return;
  const order = ++id;
  busyUntil = now + 200;
  log("signal", {
    order,
    side: sign > 0 ? "BUY" : "SELL",
    px,
    score,
    inputs: current,
    lookback: past,
  });
  setTimeout(() => {
    const arrival = Date.now(),
      q = quote("Arcus", arrival);
    if (!q || (sign > 0 ? q.ask <= px : q.bid >= px)) {
      log("reject", { order });
      return;
    }
    const touch = sign > 0 ? q.bid : q.ask;
    const ahead =
      px === touch
        ? sign > 0
          ? q.bidSize
          : q.askSize
        : sign * (px - touch) > 0
          ? 0
          : null;
    // Reserve the full position lifecycle prospectively; never count overlapping exposure.
    busyUntil = arrival + 100 + 2100;
    log("post", {
      order,
      side: sign > 0 ? "BUY" : "SELL",
      px,
      ahead,
      arrival,
      expiry: arrival + 100,
      decision: now,
    });
  }, 100);
}
log("start", {
  wallet,
  maker,
  taker,
  market: "ANT-USD",
  ttlMs: 100,
  entryDelayMs: 100,
  exitDelayMs: 100,
  holdMs: 2000,
});
const close = openMarket(
  "ANT-USD",
  (q) => {
    const h = history.get(q.venue);
    h.push(q);
    while (h.length && h[0].receivedAtMs < q.receivedAtMs - 1500) h.shift();
    log("book", { q });
    if (!pending) {
      pending = true;
      setTimeout(evaluate, 1);
    }
  },
  (v, status) => {
    history.get(v).length = 0;
    log("feed", { venue: v, status });
  },
);
async function poll() {
  if (polling || closed) return;
  polling = true;
  try {
    const r = await fetch(
      "https://api.arcus.xyz/v1/fills?address=" +
        wallet +
        "&market=ANT-USD&limit=100",
      { signal: AbortSignal.timeout(5000) },
    );
    if (!r.ok) throw Error(String(r.status));
    for (const f of (await r.json()).fills) {
      if (
        f.marketDisplayName === "ANT-USD" &&
        f.createdAt >= start * 1000 &&
        f.createdAt <= end * 1000 &&
        !seen.has(f.tradeId)
      ) {
        seen.add(f.tradeId);
        log("wallet", { f });
      }
    }
  } catch (e) {
    log("pollError", { message: String(e) });
  } finally {
    polling = false;
  }
}
const pollingTimer = setInterval(poll, 3000);
await poll();
await new Promise((resolve) =>
  setTimeout(resolve, Math.max(0, end - Date.now())),
);
close();
clearInterval(pollingTimer);
while (polling) await new Promise((r) => setTimeout(r, 50));
await poll();
closed = true;
log("end", { end });
closeSync(fd);
