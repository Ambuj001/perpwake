// Live funding-carry agent: a pure decision cycle over normalised funding rows.
// It runs in shadow with virtual capital; the state it returns is small enough to
// publish as one Hedera Consensus Service message, which also makes HCS its journal.
import { VENUES } from "./feeds.js";

export const POLICY = Object.freeze({
  budgetUsd: 10000,      // virtual capital
  slotUsd: 2000,         // notional per hedged pair
  maxPositions: 4,
  minEntryApr: 12,       // yearly % spread needed to open
  exitApr: 4,            // close when the spread falls below this
  maxHoldDays: 14,
  horizonDays: 7,        // costs must be recovered within this many days
  slipPct: 0.02,         // allowance per fill
  minOiUsd: 10_000_000,  // liquidity floor, measured on Hyperliquid open interest
  maxAbsApr: 150,        // skip legs with extreme funding (squeezes, broken or delisted markets)
  maxGapHours: 6,        // longest interval credited between two cycles
});

const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export function pairCostPct(shortVenue, longVenue, policy = POLICY) {
  const fees = VENUES[shortVenue].takerPct + VENUES[longVenue].takerPct;
  return fees * 2 + policy.slipPct * 4; // entry + exit on both legs
}

export function candidates(feed, policy = POLICY) {
  const byCoin = new Map();
  for (const row of feed.rows) {
    if (!VENUES[row.venue] || !Number.isFinite(row.apr) || Math.abs(row.apr) > policy.maxAbsApr) continue;
    if (!byCoin.has(row.coin)) byCoin.set(row.coin, {});
    byCoin.get(row.coin)[row.venue] = row;
  }
  const out = [];
  for (const [coin, venues] of byCoin) {
    const tradeable = Object.values(venues).filter((r) => VENUES[r.venue].tradeable);
    if (tradeable.length < 2) continue;
    tradeable.sort((a, b) => b.apr - a.apr);
    const short = tradeable[0], long = tradeable[tradeable.length - 1];
    const spread = short.apr - long.apr;
    const cost = pairCostPct(short.venue, long.venue, policy);
    const net7 = (spread * policy.horizonDays) / 365 - cost;
    const oi = venues.hl?.oiUsd ?? 0;
    const reasons = [];
    if (spread < policy.minEntryApr) reasons.push("SPREAD_BELOW_" + policy.minEntryApr);
    if (net7 <= 0) reasons.push("COSTS_NOT_RECOVERED");
    if (!(oi >= policy.minOiUsd)) reasons.push("THIN_MARKET");
    out.push({ id: coin + ":" + short.venue + ":" + long.venue, coin, short: short.venue, long: long.venue,
      shortApr: round(short.apr), longApr: round(long.apr), spread: round(spread), costPct: round(cost, 3),
      net7Pct: round(net7, 3), oiUsd: Math.round(oi), ref: feed.reference?.[coin] != null ? round(feed.reference[coin]) : null, reasons });
  }
  return out.sort((a, b) => b.net7Pct - a.net7Pct);
}

export function emptyState(policy = POLICY) {
  return { v: 1, n: 0, at: 0, rz: 0, eq: policy.budgetUsd, pos: [], act: [], top: [] };
}

function currentSpread(feed, coin, shortVenue, longVenue) {
  const pick = (v) => feed.rows.find((r) => r.coin === coin && r.venue === v)?.apr;
  const s = pick(shortVenue), l = pick(longVenue);
  return Number.isFinite(s) && Number.isFinite(l) ? s - l : null;
}

// review(eligible) may return { approve: string[] | null, note: string } — the model
// can only narrow the risk-gated list, never widen it.
export async function runCycle({ feed, state, now = Date.now(), policy = POLICY, review }) {
  const prev = state && state.v === 1 ? state : emptyState(policy);
  const nowSec = Math.floor(now / 1000);
  const dtYears = prev.at ? Math.min(nowSec - prev.at, policy.maxGapHours * 3600) / (365 * 24 * 3600) : 0;
  const actions = [];
  let realized = prev.rz;
  const kept = [];
  for (const [coin, s, l, notional, entryApr, opened, accrued, lastSpread] of prev.pos) {
    const earned = notional * (lastSpread / 100) * Math.max(0, dtYears);
    const total = accrued + earned;
    const spread = currentSpread(feed, coin, s, l);
    const heldDays = (nowSec - opened) / 86400;
    const reason = spread === null ? null : spread < policy.exitApr ? "SPREAD_FADED" : heldDays > policy.maxHoldDays ? "MAX_HOLD" : null;
    if (reason) {
      const exitCost = notional * ((VENUES[s].takerPct + VENUES[l].takerPct + policy.slipPct * 2) / 100);
      realized += total - exitCost;
      actions.push(["EXIT", coin, s, l, round(spread), reason, round(total - exitCost)]);
    } else {
      kept.push([coin, s, l, notional, entryApr, opened, round(total, 4), round(spread ?? lastSpread)]);
      actions.push(["HOLD", coin, s, l, round(spread ?? lastSpread)]);
    }
  }
  const list = candidates(feed, policy);
  const held = new Set(kept.map((p) => p[0]));
  const eligible = list.filter((c) => !c.reasons.length && !held.has(c.coin));
  let approved = eligible, note = "rules";
  if (review && eligible.length) {
    try {
      const verdict = await review(eligible.slice(0, 6), { positions: kept.length, policy });
      if (verdict?.approve) approved = eligible.filter((c) => verdict.approve.includes(c.id));
      note = verdict?.note || note;
    } catch (error) { note = "model unavailable · rules"; }
  }
  for (const c of approved.slice(0, Math.max(0, policy.maxPositions - kept.length))) {
    const entryCost = policy.slotUsd * ((VENUES[c.short].takerPct + VENUES[c.long].takerPct + policy.slipPct * 2) / 100);
    kept.push([c.coin, c.short, c.long, policy.slotUsd, c.spread, nowSec, round(-entryCost, 4), c.spread]);
    actions.push(["ENTER", c.coin, c.short, c.long, c.spread]);
  }
  if (!actions.length) actions.push(["WAIT", list[0]?.coin ?? "-", list[0]?.short ?? "-", list[0]?.long ?? "-", list[0]?.spread ?? 0]);
  const open = kept.reduce((sum, p) => sum + p[6], 0);
  const next = { v: 1, n: prev.n + 1, at: nowSec, rz: round(realized, 4), eq: round(policy.budgetUsd + realized + open, 2),
    pos: kept, act: actions, top: list.slice(0, 3).map((c) => [c.coin, c.short, c.long, c.spread, c.net7Pct]), rv: String(note).slice(0, 90) };
  return { state: next, candidates: list.slice(0, 12), eligible: eligible.length, pairs: list.length, coins: new Set(feed.rows.map((r) => r.coin)).size };
}
