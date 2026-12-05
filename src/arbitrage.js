// All price comparisons are in the buy venue's quote currency, for one unit of underlying.
export { scannerBases } from "./arb-markets.js";
export const arbDefaults = Object.freeze({
  size: 50,
  allocation: 250,
  fresh: 1500,
  skew: 750,
  latency: 200,
  persistence: 400,
  edge: 2,
  slip: 1,
  funding: 1,
  cool: 10,
  drawdown: 5,
  loss: 25,
  maxHold: 60000,
  direction: "Long and short",
  condition: "Either reference venue",
});

export function validBook(q, now, age) {
  return (
    q &&
    [q.bid, q.ask, q.bidSize, q.askSize, q.time, q.received].every(
      (v) => Number.isFinite(v) && v > 0,
    ) &&
    q.ask >= q.bid &&
    now >= q.time &&
    now - q.time <= age &&
    now >= q.received &&
    now - q.received <= age
  );
}
export function conversion(from, to, fx, now, c) {
  if (from === to) return { bid: 1, ask: 1 };
  const direct = fx[from + "/" + to],
    inverse = fx[to + "/" + from];
  // FX freshness is independent of the derivative book. An old stablecoin peg is never assumed.
  if (validBook(direct, now, c.fresh)) return direct;
  if (validBook(inverse, now, c.fresh))
    return { bid: 1 / inverse.ask, ask: 1 / inverse.bid };
  if (from !== "USDT" && to !== "USDT") {
    const first = conversion(from, "USDT", fx, now, c),
      second = conversion("USDT", to, fx, now, c);
    if (first && second)
      return { bid: first.bid * second.bid, ask: first.ask * second.ask };
  }
  return null;
}
export function rankRoutes(books, fx, now, c = arbDefaults) {
  const rows = [];
  for (const dex of books) {
    if (
      dex.kind !== "dex" ||
      !validBook(dex, now, c.fresh) ||
      !Number.isFinite(dex.fee)
    )
      continue;
    for (const other of books) {
      if (
        !["dex", "reference"].includes(other.kind) ||
        other === dex ||
        other.venue === dex.venue ||
        other.base !== dex.base ||
        !validBook(other, now, c.fresh) ||
        Math.abs(other.time - dex.time) > c.skew ||
        (other.kind === "dex" && !Number.isFinite(other.fee))
      )
        continue;
      const rate = conversion(other.currency, dex.currency, fx, now, c);
      if (!rate) continue;
      if (c.trend && other.kind !== "reference") continue;
      for (const sign of [1, -1]) {
        if (other.kind === "dex" && sign < 0) continue; // Each ordered DEX pair already supplies one direction.
        const paired = other.kind === "dex";
        const value =
          sign > 0
            ? other.bid * rate.bid - dex.ask
            : dex.bid - other.ask * rate.ask;
        const entry = sign > 0 ? dex.ask : dex.bid;
        // Directional sessions measure observed momentum against the execution budget.
        const observedTrend =
          Number.isFinite(other.motion) && Number.isFinite(dex.motion)
            ? Math.min(sign * other.motion, sign * dex.motion)
            : 0;
        const gross = c.trend ? observedTrend : (10000 * value) / entry;
        const fees = 2 * (dex.fee + (paired ? other.fee : 0));
        const closingSpread =
          5000 *
          ((dex.ask - dex.bid) / entry +
            (paired ? (other.ask - other.bid) / other.bid : 0));
        const cost =
          fees + closingSpread + (paired ? 4 : 2) * c.slip + c.funding;
        const maxQty = paired
          ? Math.min(dex.askSize, other.bidSize)
          : sign > 0
            ? dex.askSize
            : dex.bidSize;
        rows.push({
          key: [dex.base, dex.venue, other.venue, sign].join("/"),
          base: dex.base,
          mode: paired ? "paired" : "lead",
          venue: dex.venue,
          peer: other.venue,
          sign,
          currency: dex.currency,
          entry,
          reference: sign > 0 ? other.bid * rate.bid : other.ask * rate.ask,
          peerCurrency: other.currency,
          peerPrice: sign > 0 ? other.bid : other.ask,
          quoteSkewMs: Math.abs(other.time - dex.time),
          receiptLagMs: {
            venue: dex.received - dex.time,
            peer: other.received - other.time,
          },
          referenceMove: other.motion ?? null,
          dexMove: dex.motion ?? null,
          leaderConfirmed:
            paired ||
            (c.trend
              ? observedTrend > 0
              : Number.isFinite(other.motion) &&
                Number.isFinite(dex.motion) &&
                sign * other.motion > 0 &&
                sign * (other.motion - dex.motion) > 0),
          gross,
          fees,
          cost,
          net: gross - cost,
          depth: maxQty * entry,
          time: Math.min(dex.time, other.time),
        });
      }
    }
  }
  return rows.sort((a, b) => b.net - a.net);
}

// One portfolio per run. Both legs are marked at executable exit prices on every update.
// No liquidity on the other leg means no paired simulated entry. Fees are charged per fill.
export function createLedger(config = {}, saved) {
  const c = { ...arbDefaults, ...config },
    positions = new Map(saved?.positions),
    streak = new Map(),
    lastAction = new Map(saved?.lastAction),
    history = saved?.history ?? [];
  let cash = +c.allocation,
    peak = cash,
    dayStart = cash,
    day = "",
    halt = "",
    qualified = 0,
    entries = 0,
    closes = 0,
    lastEquity = cash;
  // Frame counts identify the gates a quote passed. Adjacent frames can describe the same price gap.
  const gates = {
    paired: { aboveCost: 0, signal: 0, persisted: 0 },
    lead: { aboveCost: 0, signal: 0, persisted: 0 },
  };
  if (saved) {
    ({cash, peak, dayStart, day, halt, qualified, entries, closes, lastEquity} = saved);
    Object.assign(gates, saved.gates);
  }
  function record(now, action, r, qty, amount) {
    history.push({
      time: now,
      action,
      base: r.base,
      venue: r.venue,
      peer: r.peer,
      mode: r.mode,
      qty,
      amount,
    });
    if (history.length > 80) history.shift();
  }
  function advance(
    books,
    fx,
    now,
    mode = "both",
    allow = () => true,
    stop = false,
  ) {
    const rows = rankRoutes(books, fx, now, c);
    const consensus = (r) =>
      r.mode === "paired" ||
      c.condition !== "Both reference venues" ||
      rows.some(
        (o) =>
          o.mode === "lead" &&
          o.leaderConfirmed &&
          o.venue === r.venue &&
          o.base === r.base &&
          o.peer !== r.peer &&
          o.sign === r.sign &&
          o.net >= c.edge,
      );
    const active = new Set(
      rows
        .filter(
          (r) =>
            r.leaderConfirmed &&
            consensus(r) &&
            (mode === "both" || r.mode === mode) &&
            r.net >= c.edge &&
            r.depth >= c.size &&
            (r.mode === "paired" ||
              ((c.direction !== "Long only" || r.sign === 1) &&
                (c.direction !== "Short only" || r.sign === -1))),
        )
        .map((r) => r.key),
    );
    for (const k of streak.keys()) if (!active.has(k)) streak.delete(k);
    for (const k of active) if (!streak.has(k)) streak.set(k, now);
    for (const type of ["paired", "lead"]) {
      if (mode !== "both" && mode !== type) continue;
      const meets = rows.filter(
        (r) => r.mode === type && r.net >= c.edge && r.depth >= c.size,
      );
      if (meets.length) gates[type].aboveCost++;
      const candidates = meets.filter((r) => active.has(r.key));
      if (candidates.length) gates[type].signal++;
      if (
        candidates.some(
          (r) =>
            now - streak.get(r.key) >= c.persistence + c.latency &&
            r.time >= streak.get(r.key) + c.latency,
        )
      )
        gates[type].persisted++;
    }
    let equity = cash,
      known = true;
    const marks = new Map();
    for (const [key, p] of positions) {
      const b = books.find((q) => q.venue === p.venue && q.base === p.base),
        peer = books.find((q) => q.venue === p.peer && q.base === p.base);
      if (!validBook(b, now, c.fresh)) {
        known = false;
        continue;
      }
      const paired = p.mode === "paired",
        rate =
          paired && peer
            ? conversion(peer.currency, b.currency, fx, now, c)
            : null;
      if (
        paired &&
        (!validBook(peer, now, c.fresh) ||
          !rate ||
          Math.abs(b.time - peer.time) > c.skew)
      ) {
        known = false;
        continue;
      }
      const settle = conversion(p.currency, "USDT", fx, now, c);
      if (!settle) {
        known = false;
        continue;
      }
      const exit = p.sign > 0 ? b.bid : b.ask;
      const peerDiff = paired ? p.peerEntry - peer.ask : 0;
      const delta =
        p.sign * (exit - p.entry) +
        (paired ? peerDiff * (peerDiff >= 0 ? rate.bid : rate.ask) : 0);
      const exitCost =
        (exit * (b.fee + c.slip) +
          (paired ? peer.ask * rate.ask * (peer.fee + c.slip) : 0)) /
        10000;
      const native = delta - exitCost;
      const unit = native * (native > 0 ? settle.bid : settle.ask);
      const depth = Math.min(
        p.sign > 0 ? b.bidSize : b.askSize,
        paired ? peer.askSize : Infinity,
      );
      marks.set(key, {
        unit,
        depth,
        sequence: Math.min(b.time, paired ? peer.time : Infinity),
      });
      equity += unit * p.qty;
    }
    if (known) {
      lastEquity = equity;
      peak = Math.max(peak, equity);
      const today = new Date(now).toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        dayStart = equity;
      }
      if (
        peak - equity >= (peak * c.drawdown) / 100 ||
        dayStart - equity >= c.loss
      )
        halt = "Risk limit";
    }
    if (stop) halt = "Stopped";
    for (const [key, p] of positions) {
      const mark = marks.get(key);
      if (!mark) continue;
      const row = rows.find((r) => r.key === p.key);
      const signalGone = row && (row.gross <= 0 || row.net < c.edge / 2);
      const taper =
        p.mode === "lead" &&
        row &&
        row.net < c.edge &&
        now - (lastAction.get(key) ?? 0) >= 1000 * c.cool;
      if (halt || now - p.start >= c.maxHold || signalGone || taper || !row) {
        const reduceOnly =
          taper && !signalGone && !halt && now - p.start < c.maxHold;
        const qty = Math.min(reduceOnly ? p.qty / 2 : p.qty, mark.depth);
        if (!(qty > 0) || p.lastExitBook === mark.sequence) continue;
        p.lastExitBook = mark.sequence;
        const pnl = mark.unit * qty;
        cash += pnl;
        p.qty -= qty;
        record(now, p.qty > 1e-10 ? "Reduce" : "Close", p, qty, pnl);
        lastAction.set(key, now);
        if (p.qty <= 1e-10) {
          positions.delete(key);
          closes++;
        }
      }
    }
    if (!known || halt) return rows;
    const cashBeforeEntries = cash;
    let openingMark = 0;
    let used = [...positions.values()].reduce(
      (sum, p) => sum + p.qty * p.unitBudget,
      0,
    );
    for (const r of rows) {
      const since = streak.get(r.key);
      if (
        since === undefined ||
        now - since < c.persistence + c.latency ||
        r.time < since + c.latency
      )
        continue;
      const key = r.base,
        p = positions.get(key);
      if (p && (p.key !== r.key || p.lastBook === r.time)) continue;
      if (now - (lastAction.get(key) ?? -Infinity) < 1000 * c.cool || !allow(r))
        continue;
      const settle = conversion(r.currency, "USDT", fx, now, c);
      if (!settle) continue;
      const peer = books.find((b) => b.base === r.base && b.venue === r.peer);
      const peerFX =
        r.mode === "paired"
          ? conversion(peer.currency, "USDT", fx, now, c)
          : null;
      if (r.mode === "paired" && !peerFX) continue;
      const priceA = r.entry * settle.ask,
        priceB = peerFX ? peer.bid * peerFX.ask : 0,
        unitBudget = priceA + priceB;
      const notional = Math.min(
        (c.size * priceA) / Math.max(priceA, priceB),
        ((Math.min(c.allocation, equity) - used) * priceA) / unitBudget,
      );
      if (
        !(notional >= Math.min(10, c.size)) ||
        notional > r.depth * settle.bid
      )
        continue;
      qualified++;
      const qty = notional / priceA,
        other = books.find((b) => b.venue === r.peer && b.base === r.base),
        b = books.find((b) => b.base === r.base && b.venue === r.venue);
      const fee =
        (qty *
          (r.entry * (b.fee + c.slip + c.funding) +
            (r.mode === "paired" ? r.reference * (other.fee + c.slip) : 0))) /
        10000;
      const exit = r.sign === 1 ? b.bid : b.ask;
      const peerRate =
        r.mode === "paired"
          ? conversion(other.currency, b.currency, fx, now, c)
          : { ask: 1 };
      const nativeMark =
        r.sign * (exit - r.entry) -
        (exit * (b.fee + c.slip)) / 10000 +
        (r.mode === "paired"
          ? (other.bid -
              other.ask -
              (other.ask * (other.fee + c.slip)) / 10000) *
            peerRate.ask
          : 0);
      openingMark +=
        qty * nativeMark * (nativeMark > 0 ? settle.bid : settle.ask);
      cash -= fee * settle.ask;
      const leg = other.bid;
      if (p) {
        const total = p.qty + qty;
        p.entry = (p.entry * p.qty + r.entry * qty) / total;
        p.peerEntry = (p.peerEntry * p.qty + leg * qty) / total;
        p.unitBudget = (p.unitBudget * p.qty + unitBudget * qty) / total;
        p.qty = total;
        p.lastBook = r.time;
      } else
        positions.set(key, {
          ...r,
          entry: r.entry,
          peerEntry: leg,
          qty,
          unitBudget,
          start: now,
          lastBook: r.time,
        });
      lastAction.set(key, now);
      used += qty * unitBudget;
      entries++;
      record(
        now,
        p ? "Add" : r.sign > 0 ? "Open long" : "Open short",
        r,
        qty,
        -fee * settle.ask,
      );
    }
    lastEquity = equity + cash - cashBeforeEntries + openingMark;
    return rows;
  }
  return {
    advance,
    checkpoint: () => ({
      cash, peak, dayStart, day, halt, qualified, entries, closes, lastEquity, gates,
      positions: [...positions], lastAction: [...lastAction], history,
    }),
    summary: () => ({
      cash,
      equity: lastEquity,
      halt,
      gates,
      qualified,
      entries,
      closes,
      positions: [...positions.values()].map((p) => ({ ...p })),
      history: [...history],
    }),
  };
}
