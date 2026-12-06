import { testnetBases, testnetVenues, testnetInstrumentFeed } from "./testnet-feed.js";
import { equityBases } from "../src/arb-markets.js";
import { verifyMessage } from "viem";
import { randomUUID } from "node:crypto";
import { arbDefaults, scannerBases } from "../src/arbitrage.js";
import { startScanner } from "./arb-scan.js";
import { selectReviewedRoute } from "./route-review.js";
import { preflightArbitrage } from "./account-preflight.js";
import { prepareExecution } from "./arb-execution.js";
import { checkGrant, fail, venueNames, arbitrageVenues } from "./venues.js";
const sessions = new Map(),
  tickets = new Map(),
  starting = new Set();
function parameters(i) {
  const p = i.plan ?? {},
    base = String(p.market ?? "").split("-")[0];
  if (
    !["relay", "vector"].includes(i.profile) ||
    (i.profile === "vector" && p.arbMode !== "lead") ||
    (base !== "ALL" && !scannerBases.includes(base)) ||
    !["codex", "claude", "compatible", "bedrock"].includes(i.provider) ||
    !["lead", "paired"].includes(p.arbMode) ||
    !["observe", "shadow", "orders"].includes(i.purpose)
  )
    fail("Choose a supported arbitrage market and mode.");
  const network = i.network ?? "mainnet";
  if (!["mainnet", "testnet"].includes(network)) fail("Unsupported execution network.");
  if (network === "testnet" && (p.arbMode !== "paired" || (base !== "ALL" && !testnetBases.includes(base))))
    fail("Choose BTC, ETH or automatic market selection on the paired testnet.");
  const instructions = i.instructions ?? "";
  if (typeof instructions !== "string" || instructions.length > 1200)
    fail("Agent instructions must be 1,200 characters or fewer.");
  const c = { ...arbDefaults, trend: i.profile === "vector" };
  for (const [key, min, max] of [
    ["size", 1, 1000000],
    ["allocation", 1, 1000000],
    ["edge", 0, 10000],
    ["slip", 0, 1000],
    ["fresh", 100, 3000],
    ["cool", 1, 86400],
    ["loss", 0.01, 1e6],
    ["drawdown", 0.01, 100],
    ["funding", 0, 1000],
    ["latency", 1, 3000],
    ["persistence", 10, 10000],
    ["maxHold", 500, 300000],
  ]) {
    c[key] = Number(p[key] ?? c[key]);
    if (!Number.isFinite(c[key]) || c[key] < min || c[key] > max)
      fail("Invalid arbitrage limit: " + key);
  }
  if (c.size > c.allocation) fail("Order cap exceeds allocation.");
  c.direction = p.direction ?? "Long and short";
  c.condition = p.condition ?? "Both reference venues";
  if (
    !["Long and short", "Long only", "Short only"].includes(c.direction) ||
    !["Both reference venues", "Either reference venue"].includes(c.condition)
  )
    fail("Invalid directional controls.");
  if (equityBases.includes(base) && p.arbMode === "paired")
    fail("This instrument has one verified DEX mapping.");
  if (i.purpose === "orders" && equityBases.includes(base))
    fail("Select a crypto contract for dedicated mainnet execution.");
  const ids = Array.isArray(i.venues) ? [...new Set(i.venues)].sort() : [];
  if (
    i.purpose === "orders" &&
    (ids.length < (p.arbMode === "paired" ? 2 : 1) ||
      ids.some(id => network === "testnet" ? !testnetVenues.includes(id) : !arbitrageVenues.has(id)))
  )
    fail("Choose the dedicated execution accounts.");
  return {
    base,
    network,
    instructions: instructions.trim(),
    profile: i.profile,
    c,
    ids,
    mode: p.arbMode,
    purpose: i.purpose,
    provider: i.provider,
    owner: i.owner.toLowerCase(),
  };
}
function receipt(j) {
  const s = j.scanner.summary();
  return {
    phase: j.phase,
    network: j.network,
    provider: j.provider,
    market: j.base,
    posture: j.decision,
    until: j.until,
    reviews: j.reviews,
    reviewState: j.reviewState,
    selectedRoute: j.mandate?.until > Date.now() ? j.mandate.key : null,
    purpose: j.purpose,
    mode: j.mode,
    gates: s.gates[j.mode],
    marketsScanned: s.marketsSeen.length,
    routes: j.scanner.rows.filter((r) => r.mode === j.mode).slice(0, 4),
    cash: j.purpose === "orders" ? null : s.cash,
    position: j.purpose === "orders" ? undefined : s.positions,
    order: j.execution?.receipts.at(-1),
    events: [
      ...j.events,
      ...(j.execution?.receipts ?? []).map((e) => ({
        time: e.time,
        message:
          e.venue + " " + e.side + " · " + e.fill + " filled · " + e.status,
      })),
      ...s.history.map((e) => ({
        time: e.time,
        message:
          "Shadow " +
          e.action +
          " · " +
          e.venue +
          (e.mode === "paired" ? " / " + e.peer : ""),
      })),
    ]
      .sort((a, b) => a.time - b.time)
      .slice(-12),
  };
}
export async function arbSession(action, i, ask) {
  const owner = checkGrant(i),
    key = owner + "/" + (i.profile ?? "relay"),
    old = sessions.get(key);
  if (action === "arbstatus") return { session: old ? receipt(old) : null };
  if (action === "arbstop") {
    if (old && old.phase !== "ended") {
      old.closing = true;
      old.decision = "hold";
      if (!old.preparing && !old.execution && !old.scanner.stopped)
        old.scanner.stop();
    }
    return { session: old ? receipt(old) : null };
  }
  const params = parameters(i),
    spec = JSON.stringify(params);
  if (action === "arbticket") {
    if (params.purpose !== "orders") fail("Select order execution first.");
    if (starting.has(key) || (old && old.phase !== "ended"))
      fail("Stop the active Relay session before authorizing orders.");
    const accounts = await preflightArbitrage(params);
    const id = randomUUID();
    const message =
      "PerpWake · " + params.network + " " +
      (params.profile === "vector" ? "trend" : "arbitrage") +
      " authorization\nDedicated accounts: " +
      params.ids.join(", ") +
      "\nTwo-DEX orders can fill separately. Reduce-only recovery can trade either leg.\n" +
      spec +
      "\nSession lasts 15 minutes. Sign within 90 seconds · nonce " +
      id;
    tickets.set(id, {
      spec,
      message,
      grant: i.grant,
      until: Date.now() + 90000,
    });
    return { ticket: id, message, accounts };
  }
  if (
    action !== "arbstart" ||
    starting.has(key) ||
    (old && old.phase !== "ended")
  )
    fail("This arbitrage agent is already running.");
  starting.add(key);
  try {
    let execution;
    if (params.purpose === "orders") {
      const t = tickets.get(i.ticket);
      tickets.delete(i.ticket);
      if (
        !t ||
        t.spec !== spec ||
        t.grant !== i.grant ||
        t.until < Date.now() ||
        !(await verifyMessage({
          address: owner,
          message: t.message,
          signature: i.signature,
        }).catch(() => false))
      )
        fail("Sign the current deployment settings.");
      if (params.base === "ALL") await preflightArbitrage(params);
      else
        execution = await prepareExecution(
          owner,
          params.ids,
          params.base,
          params.c,
          {network: params.network},
        );
    }
    const j = {
      ...params,
      execution,
      activeBase: params.base,
      preparing: false,
      phase: "scanning",
      reviews: 0,
      reviewState: "Waiting for market data",
      decision: "hold",
      until: Date.now() + 900000,
      events: [],
      closing: false,
      mandate: null,
    };
    function permitted(r) {
      return (
        !j.closing &&
        j.mandate?.key === r.key &&
        Date.now() < j.mandate.until &&
        Date.now() < j.until &&
        (j.mode === "paired" ||
          j.c.direction === "Long and short" ||
          (r.sign === 1) === (j.c.direction === "Long only"))
      );
    }
    j.scanner = startScanner(j.base, j.c, {
      mode: j.mode,
      ...(j.network === "testnet" ? { bases: testnetBases, instrumentFeed: testnetInstrumentFeed } : {}),
      allow: (r) => j.purpose === "shadow" && permitted(r),
    });
    sessions.set(key, j);
    let next = 0,
      reviewing = false,
      seen = new Map();
    const allowedVenues = new Set(j.ids.map((id) => venueNames[id]));
    let currentActionable = [];
    const timer = setInterval(() => {
      const now = Date.now(),
        rows = j.scanner.rows.filter((r) => r.mode === j.mode);
      if (execution)
        for (const [name, v] of Object.entries(execution.venues))
          j.scanner.feedFor(j.activeBase)?.setFee(name, v.fee);
      if (now >= j.until || execution?.ended || j.scanner.summary().halt) {
        j.closing = true;
      }
      if (
        j.closing &&
        !j.preparing &&
        !j.scanner.stopped &&
        (!execution || execution.ended)
      )
        j.scanner.stop();
      if (
        j.closing &&
        !j.preparing &&
        j.scanner.stopped &&
        (!execution || execution.ended)
      ) {
        clearInterval(timer);
        j.phase = execution?.uncertain ? "Inspect venue receipts" : "ended";
        j.decision = "hold";
        return;
      }
      const eligible = rows.filter(
        (r) =>
          (j.purpose !== "orders" ||
            (!equityBases.includes(r.base) &&
              allowedVenues.has(r.venue) &&
              (r.mode !== "paired" || allowedVenues.has(r.peer)))) &&
          (!execution || r.base === j.activeBase) &&
          r.leaderConfirmed &&
          r.net >= j.c.edge &&
          r.depth >= j.c.size &&
          (j.mode !== "lead" ||
            j.c.condition !== "Both reference venues" ||
            rows.some(
              (o) =>
                o.leaderConfirmed &&
                o.base === r.base &&
                o.peer !== r.peer &&
                o.venue === r.venue &&
                o.sign === r.sign &&
                o.net >= j.c.edge,
            )),
      );
      const keys = new Set(eligible.map((r) => r.key));
      for (const k of seen.keys()) if (!keys.has(k)) seen.delete(k);
      for (const r of eligible) if (!seen.has(r.key)) seen.set(r.key, now);
      const actionable = eligible.filter(
        (r) =>
          now - seen.get(r.key) >= j.c.persistence + j.c.latency &&
          r.time >= seen.get(r.key) + j.c.latency &&
          (!execution ||
            (execution.venues[r.venue] &&
              (r.mode !== "paired" || execution.venues[r.peer]))),
      );
      currentActionable = actionable;
      // A signed all-market mandate may reserve one instrument at a time.
      if (j.purpose === "orders" && !execution && !j.preparing && !j.closing) {
        const chosen = actionable.find(permitted);
        if (chosen) {
          j.preparing = true;
          j.scanner.pin(chosen.base);
          j.activeBase = chosen.base;
          const ids = j.ids.filter((id) =>
            [
              chosen.venue,
              ...(chosen.mode === "paired" ? [chosen.peer] : []),
            ].includes(venueNames[id]),
          );
          prepareExecution(owner, ids, chosen.base, j.c, {network: j.network})
            .then((result) => {
              j.execution = execution = result;
            })
            .catch(() => {
              j.closing = true;
              j.events.push({
                time: Date.now(),
                message:
                  "Dedicated account checks failed. Check credentials, funds and venue locks.",
              });
            })
            .finally(() => {
              j.preparing = false;
            });
        }
      }
      if (execution && !execution.ended)
        void execution.tick(
          rows.filter((r) => r.base === j.activeBase),
          j.scanner.feedFor(j.activeBase),
          j.c,
          (r) => permitted(r) && actionable.some((a) => a.key === r.key),
          j.closing,
        );
      if (j.closing || reviewing || now < next || j.reviews >= 3) return;
      if (!actionable.length) {
        j.reviewState = rows.length ? "Waiting for a route to pass risk checks" : "Waiting for comparable quotes";
        return;
      }
      const candidates = actionable.slice(0, 6);
      reviewing = true;
      j.reviews++;
      next = now + 60000;
      j.reviewState = "Reviewing live routes";
      j.decision = "hold";
      j.mandate = null;
      ask(
        j.provider,
        {
          mode: j.c.trend ? "Autonomous directional" : "Cross-venue lead",
          context: {
            purpose: j.purpose,
            candidates,
            limits: j.c,
            ownerInstructions: j.instructions,
          },
          messages: [
            {
              role: "user",
              content:
                "Choose one route from candidates or hold. Apply ownerInstructions as preferences within the supplied risk limits. " +
                "For a matched pair, long means approve the quoted buy and matching sell together. " +
                "For a one-sided route, approve only its listed direction. Include its exact key in routeKey.",
            },
          ],
        },
        AbortSignal.timeout(45000),
      )
        .then((result) => {
          if (j.closing || Date.now() >= j.until) return;
          const reviewedAt = Date.now();
          const recent = currentActionable.filter(route => reviewedAt - route.time <= j.c.fresh);
          const chosen = selectReviewedRoute(result, candidates, recent);
          j.decision = chosen ? result.posture : "hold";
          j.mandate = chosen
            ? { key: chosen.key, until: Math.min(j.until, Date.now() + 60000) }
            : null;
          j.reviewState = chosen ? "Route approved" :
            result.posture === "hold" || result.posture === "none" ? "Model chose to hold" : "Route failed recheck";
          j.events.push({
            time: Date.now(),
            message: j.reviewState + " · " + result.reply,
          });
        })
        .catch(() => {
          if (j.closing) return;
          j.decision = "hold";
          j.reviewState = "Model unavailable";
          j.events.push({
            time: Date.now(),
            message: "Model review unavailable · holding",
          });
        })
        .finally(() => {
          reviewing = false;
        });
    }, 150);
    return { session: receipt(j) };
  } finally {
    starting.delete(key);
  }
}
