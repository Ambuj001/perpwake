import { terminalSymbols } from "../src/market-data.js";
export function validate(c) {
  if (
    !Object.hasOwn(terminalSymbols, c.market) ||
    !["Post only", "Limit IOC"].includes(c.order) ||
    ![
      "Copy public fills",
      "Cross-venue lead",
      "Autonomous directional",
    ].includes(c.strategy) ||
    !["Both reference venues", "Either reference venue"].includes(
      c.condition,
    ) ||
    !["Long only", "Short only", "Long and short"].includes(c.direction)
  )
    throw Error("Unsupported configuration");
  if (
    c.mandate &&
    (!["long", "short", "hold"].includes(c.mandate.posture) ||
      !Number.isSafeInteger(c.mandate.until) ||
      !["claude", "codex", "compatible"].includes(c.mandate.provider))
  )
    throw Error("Invalid harness mandate");
  for (const [k, min, max] of [
    ["allocation", 1, 1e7],
    ["size", 1, 1e7],
    ["drawdown", 0.01, 100],
    ["loss", 0.01, 1e7],
    ["cool", 1, 86400],
    ["rest", 1, 60000],
    ["fresh", 1, 3000],
    ["edge", 0, 10000],
    ["slip", 0, 10000],
    ["fee", 0, 10000],
  ])
    if (!Number.isFinite(+c[k]) || +c[k] < min || +c[k] > max)
      throw Error("Invalid " + k);
  if (c.strategy === "Copy public fills" && !/^0x[0-9a-f]{40}$/i.test(c.source))
    throw Error("Invalid source");
}
export function initial(c) {
  validate(c);
  return {
    cash: +c.allocation,
    peak: +c.allocation,
    dayEquity: +c.allocation,
    day: new Date().toISOString().slice(0, 10),
    pending: null,
    pos: null,
    halt: null,
    last: 0,
    events: 0,
  };
}
export function step(c, s, { now, b, side, trade, maker, taker }) {
  const ok =
    b?.valid &&
    now >= b.receivedAtMs &&
    now - b.receivedAtMs <= +c.fresh &&
    now >= b.eventUs / 1000 &&
    now - b.eventUs / 1000 <= +c.fresh;
  const p = s.pos,
    mark = p && ok ? (p.sign === 1 ? b.bid : b.ask) : 0;
  if (p && !ok) return;
  const equity =
    s.cash +
    (p ? p.qty * (p.sign * (mark - p.entry) - (mark * taker) / 10000) : 0);
  const day = new Date(now).toISOString().slice(0, 10);
  if (day !== s.day) {
    s.day = day;
    s.dayEquity = equity;
  }
  s.peak = Math.max(s.peak, equity);
  const reason =
    s.dayEquity - equity >= +c.loss
      ? "daily loss"
      : (s.peak - equity) * 100 >= s.peak * c.drawdown
        ? "drawdown"
        : null;
  if (reason && !s.halt) {
    s.halt = reason;
    s.pending = null;
    return "risk halt: " + reason;
  }
  if (p && (s.halt || now >= p.exit)) {
    const qty = Math.min(p.qty, p.sign === 1 ? b.bidSize : b.askSize);
    if (p.lastSeq === b.sequence || qty <= 0) return;
    s.cash += qty * (p.sign * (mark - p.entry) - (mark * taker) / 10000);
    p.qty -= qty;
    p.lastSeq = b.sequence;
    if (p.qty < 1e-12) s.pos = null;
    return "shadow exit";
  }
  if (p || s.halt) return;
  const o = s.pending;
  if (o) {
    if (c.mandate && now >= c.mandate.until) {
      s.pending = null;
      return "mandate expired";
    }
    if (now < o.arrival) return;
    if (!o.posted) {
      if (!ok || now > o.arrival + 250) {
        s.pending = null;
        return "stale arrival";
      }
      const buy = o.sign === 1,
        px = buy ? b.ask : b.bid;
      if (c.order === "Post only") {
        if (buy ? px <= o.limit : px >= o.limit) {
          s.pending = null;
          return "post-only rejected";
        }
        o.posted = now;
        o.until = now + Number(c.rest);
        return "shadow posted";
      }
      if (buy ? px > o.limit : px < o.limit) {
        s.pending = null;
        return "IOC expired";
      }
      o.fill = px;
      o.qty = Math.min(o.qty, buy ? b.askSize : b.bidSize);
    } else {
      // Strict opposing trade-through during the resting window. Same-price prints never guarantee queue priority.
      if (
        trade &&
        trade.timestamp / 1000 > o.posted &&
        trade.timestamp / 1000 < o.until &&
        trade.side === (o.sign === 1 ? "SELL" : "BUY") &&
        o.sign * (+trade.price - o.limit) < 0
      )
        o.fill = o.limit;
      if (!o.fill) {
        if (now > o.until + 5000) {
          s.pending = null;
          return "shadow expired";
        }
        return;
      }
    }
    const rate = c.order === "Post only" ? maker : taker;
    o.qty = Math.min(
      o.qty,
      Math.min(+c.size, +c.allocation, s.cash) /
        (o.fill * (1 + Math.max(0, rate) / 10000)),
    );
    s.cash -= (o.qty * o.fill * rate) / 10000;
    s.pos = { entry: o.fill, qty: o.qty, sign: o.sign, exit: now + 2100 };
    s.pending = null;
    return "shadow entry";
  }
  if (
    c.mandate &&
    (now >= c.mandate.until ||
      c.mandate.posture === "hold" ||
      (c.mandate.posture === "long" ? side !== "BUY" : side !== "SELL"))
  )
    return;
  if (!ok || !side || now - s.last < 1000 * c.cool || s.cash <= 0) return;
  if (
    (side === "BUY" && c.direction === "Short only") ||
    (side === "SELL" && c.direction === "Long only")
  )
    return;
  const sign = side === "BUY" ? 1 : -1,
    limit =
      c.order === "Post only"
        ? sign === 1
          ? b.bid
          : b.ask
        : sign === 1
          ? b.ask
          : b.bid;
  s.last = now;
  s.pending = {
    sign,
    limit,
    qty:
      Math.min(+c.size, +c.allocation, s.cash) /
      (limit * (1 + Math.max(0, maker, taker) / 10000)),
    arrival: now + 100,
  };
  return "shadow intent";
}
