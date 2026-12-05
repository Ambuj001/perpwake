import { openMarket } from "../src/terminal-feed.js";
import { step } from "./engine.js";
export function runMarket(c, s, schedules, persist) {
  const fee = schedules.feeSchedules.find(
    (x) => x.marketDisplayName === c.market,
  )?.tiers[0];
  if (!fee) throw Error("Fee schedule unavailable");
  const books = {},
    prev = {},
    maker = fee.makerFeePpm / 100,
    taker = fee.takerFeePpm / 100;
  let copySince = Date.now() * 1000,
    active = true;
  function update(side, trade) {
    if (!active) return;
    const now = Date.now(),
      day = s.day,
      peak = s.peak;
    if (c.purpose === "observe") {
      const permit = !c.mandate || (c.mandate.until > now && c.mandate.posture === (side === "BUY" ? "long":"short"));
      if (side && permit && !(side==="BUY" && c.direction==="Short only") && !(side==="SELL" && c.direction==="Long only") && now-s.last>=1000*c.cool) {
        s.last=now; s.events++;persist(side+" signal",now);
      }
      return;
    }
    const event = step(c, s, {
      now,
      b: books.Arcus,
      side,
      trade,
      maker,
      taker,
    });
    if (event || day !== s.day || peak !== s.peak) {
      if (event) s.events++;
      persist(event, now);
    }
  }
  const close = openMarket(
    c.market,
    (q) => {
      books[q.venue] = q;
    },
    (v) => {
      delete books[v];
    },
  );
  const tick = setInterval(() => {
    const now = Date.now(),
      qs = ["Arcus", "Binance", "Bybit"].map((v) => books[v]);
    let side;
    if (
      qs.every(
        (q) =>
          q?.valid &&
          now - q.receivedAtMs <= c.fresh &&
          now >= q.eventUs / 1000 &&
          now - q.eventUs / 1000 <= c.fresh,
      )
    ) {
      const mids = qs.map((q) => (q.bid + q.ask) / 2),
        changes = mids
          .slice(1)
          .map(
            (p, i) =>
              10000 *
              (p /
                (c.strategy === "Cross-venue lead" ? mids[0] : prev[i] || p) -
                1),
          );
      [prev[0], prev[1]] = mids.slice(1);
      if (c.strategy !== "Copy public fills") {
        const threshold =
          +c.edge +
          Number(c.slip) +
          Math.max(+c.fee, (c.order === "Post only" ? maker : taker) + taker);
        for (const sign of [1, -1])
          if (
            changes[c.condition === "Both reference venues" ? "every" : "some"](
              (x) => sign * x > threshold,
            )
          )
            side = sign === 1 ? "BUY" : "SELL";
      }
    } else {
      delete prev[0];
      delete prev[1];
    }
    update(side);
  }, 50);
  let busy = false;
  const poll = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (s.pending?.posted) {
        const o = s.pending;
        const u = new URL("https://api.arcus.xyz/v1/trades");
        u.search = new URLSearchParams({
          market: c.market,
          from: o.posted * 1000,
          to: Math.min(Date.now(), o.until) * 1000,
          limit: 500,
        });
        const { trades } = await fetch(u, {
          signal: AbortSignal.timeout(2000),
        }).then((r) => r.json());
        if (s.pending === o)
          for (const t of trades.sort((a, b) => a.timestamp - b.timestamp)) {
            if (s.pending !== o) break;
            update(null, t);
          }
      }
      if (c.strategy === "Copy public fills") {
        const { fills } = await fetch(
          "https://api.arcus.xyz/v1/fills?address=" + c.source + "&limit=100",
          { signal: AbortSignal.timeout(2000) },
        ).then((r) => r.json());
        for (const f of fills.sort((a, b) => a.createdAt - b.createdAt)) {
          if (f.createdAt <= copySince) continue;
          copySince = f.createdAt;
          if (
            f.marketDisplayName === c.market &&
            Date.now() - f.createdAt / 1000 < c.fresh
          )
            update(f.side);
        }
      }
    } catch {
    } finally {
      busy = false;
    }
  }, 500);
  return {
    books,
    stop() {
      active = false;
      clearInterval(tick);
      clearInterval(poll);
      close();
    },
  };
}
