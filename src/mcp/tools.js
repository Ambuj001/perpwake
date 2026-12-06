// PerpWake MCP tools: market data and opportunity maths for users' own agents.
// Read-only. Execution tools live in harness/mcp.js and only touch testnets.
import { fetchFunding, VENUES } from "../carry/feeds.js";
import { POLICY, candidates, pairCostPct, runCycle } from "../carry/engine.js";
import { findTopic, readHistory } from "../carry/journal.js";

const VENUE_IDS = { hyperliquid: "hl", lighter: "lt", pacifica: "pc", variational: "vr" };
const VENUE_KEYS = Object.fromEntries(Object.entries(VENUE_IDS).map(([k, v]) => [v, k]));
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

// One feed snapshot is shared by tool calls made within a few seconds.
let cache = null;
export async function snapshot(fetcher = fetchFunding) {
  if (cache && Date.now() - cache.at < 15000) return cache;
  cache = await fetcher();
  return cache;
}

const coinArg = { type: "string", description: "Coin symbol such as BTC, ETH, SOL, HYPE or HBAR." };
const venueArg = { type: "string", enum: Object.keys(VENUE_IDS) };

export const GUIDE = `PerpWake gives your agent live perpetual-DEX data and opportunity maths.
Venues: Hyperliquid (hourly funding, taker 0.045%), Lighter (hourly funding, zero fees), Pacifica (hourly funding, taker 0.04%), Variational (read-only for now). Binance is a funding reference only; PerpWake does not trade there.
Funding: a positive rate means longs pay shorts. All rates here are yearly percentages (APR) so venues compare directly.
Funding carry: short the coin where funding is highest and long the same coin where it is lowest, with equal notional. Price moves cancel; you collect the funding difference each settlement. Costs: taker fees on both legs at entry and exit plus slippage. Only enter if the spread repays costs well inside your holding horizon (PerpWake's agent uses 12% APR minimum and a 7-day payback).
Risks: funding can flip within hours; the two legs can be liquidated separately if under-collateralised; marks are not executable prices; thin markets slip.
Workflow for an agent: 1) find_carry_opportunities 2) estimate_carry_trade for the best idea at your size 3) check get_mark_prices for a sane price gap 4) if running the local PerpWake MCP, place testnet orders with testnet_place_order, one leg at a time, and confirm both legs filled 5) re-check funding each hour and exit when the spread falls below ~4% APR.
Everything is testnet or shadow. Never treat these numbers as financial advice.`;

export const tools = [
  {
    name: "get_funding_rates",
    description: "Live funding rates (yearly %) for each coin on Hyperliquid, Lighter, Pacifica and Variational, plus the Binance reference rate.",
    inputSchema: { type: "object", properties: { coin: coinArg, min_abs_apr: { type: "number", description: "Hide coins whose largest absolute rate is below this yearly %." }, limit: { type: "integer", minimum: 1, maximum: 200, default: 30 } } },
    async handler({ coin, min_abs_apr = 0, limit = 30 } = {}) {
      const feed = await snapshot();
      const byCoin = new Map();
      for (const row of feed.rows) {
        if (coin && row.coin.toUpperCase() !== coin.toUpperCase()) continue;
        const entry = byCoin.get(row.coin) || { coin: row.coin };
        entry[VENUE_KEYS[row.venue]] = r2(row.apr);
        byCoin.set(row.coin, entry);
      }
      let rows = [...byCoin.values()].map((e) => ({ ...e, binance_ref: r2(feed.reference[e.coin]) }));
      rows = rows.filter((e) => Math.max(...Object.keys(VENUE_IDS).map((v) => Math.abs(e[v] ?? 0))) >= min_abs_apr);
      rows.sort((a, b) => Math.max(...Object.keys(VENUE_IDS).map((v) => Math.abs(b[v] ?? 0))) - Math.max(...Object.keys(VENUE_IDS).map((v) => Math.abs(a[v] ?? 0))));
      return { units: "yearly % (positive = longs pay shorts)", feeds: feed.health, at: new Date(feed.at).toISOString(), coins: rows.slice(0, limit) };
    },
  },
  {
    name: "find_carry_opportunities",
    description: "Rank delta-neutral funding-carry pairs (short the highest-funding venue, long the lowest) after fees and slippage, with PerpWake's risk-gate verdict for each.",
    inputSchema: { type: "object", properties: { min_spread_apr: { type: "number", default: POLICY.minEntryApr }, size_usd: { type: "number", default: POLICY.slotUsd, description: "Notional per leg in USD." }, horizon_days: { type: "number", default: POLICY.horizonDays }, only_eligible: { type: "boolean", default: false }, limit: { type: "integer", minimum: 1, maximum: 50, default: 10 } } },
    async handler({ min_spread_apr = POLICY.minEntryApr, size_usd = POLICY.slotUsd, horizon_days = POLICY.horizonDays, only_eligible = false, limit = 10 } = {}) {
      const feed = await snapshot();
      const policy = { ...POLICY, minEntryApr: min_spread_apr, horizonDays: horizon_days };
      let list = candidates(feed, policy);
      if (only_eligible) list = list.filter((c) => !c.reasons.length);
      list = [...list.filter((c) => !c.reasons.length), ...list.filter((c) => c.reasons.length)];
      return { policy: { min_spread_apr, horizon_days, size_usd, min_open_interest_usd: POLICY.minOiUsd }, feeds: feed.health,
        opportunities: list.slice(0, limit).map((c) => ({
          coin: c.coin, short: VENUE_KEYS[c.short], long: VENUE_KEYS[c.long], short_apr: c.shortApr, long_apr: c.longApr,
          spread_apr: c.spread, round_trip_cost_pct: c.costPct, net_pct_over_horizon: c.net7Pct,
          est_funding_usd_per_day: r2((size_usd * c.spread) / 100 / 365), est_costs_usd: r2((size_usd * c.costPct) / 100),
          hyperliquid_open_interest_usd: c.oiUsd, binance_ref_apr: c.ref, eligible: !c.reasons.length, blocked_by: c.reasons })) };
    },
  },
  {
    name: "estimate_carry_trade",
    description: "Profit and cost estimate for one carry pair at a given size and holding period, using live funding.",
    inputSchema: { type: "object", required: ["coin", "short_venue", "long_venue"], properties: { coin: coinArg, short_venue: venueArg, long_venue: venueArg, size_usd: { type: "number", default: 1000 }, days: { type: "number", default: 7 } } },
    async handler({ coin, short_venue, long_venue, size_usd = 1000, days = 7 }) {
      const s = VENUE_IDS[short_venue], l = VENUE_IDS[long_venue];
      if (!s || !l || s === l) throw new Error("Choose two different venues.");
      const feed = await snapshot();
      const pick = (v) => feed.rows.find((r) => r.coin.toUpperCase() === String(coin).toUpperCase() && r.venue === v)?.apr;
      const shortApr = pick(s), longApr = pick(l);
      if (!Number.isFinite(shortApr) || !Number.isFinite(longApr)) throw new Error(`${coin} is not listed on both ${short_venue} and ${long_venue}.`);
      const spread = shortApr - longApr, cost = pairCostPct(s, l);
      const funding = (size_usd * spread / 100) * (days / 365), costs = size_usd * cost / 100;
      return { coin, short_venue, long_venue, size_usd, days, short_apr: r2(shortApr), long_apr: r2(longApr), spread_apr: r2(spread),
        gross_funding_usd: r2(funding), costs_usd: r2(costs), net_usd: r2(funding - costs),
        breakeven_hours: spread > 0 ? r2((costs / (size_usd * spread / 100)) * 365 * 24) : null,
        tradeable_now: VENUES[s].tradeable && VENUES[l].tradeable,
        note: spread <= 0 ? "Negative spread: swap the legs or skip." : "Assumes today's rates hold; funding changes hourly." };
    },
  },
  {
    name: "get_mark_prices",
    description: "Mark prices for a coin on each venue and the largest gap between them in basis points (marks are not executable quotes).",
    inputSchema: { type: "object", required: ["coin"], properties: { coin: coinArg } },
    async handler({ coin }) {
      const feed = await snapshot();
      const marks = feed.rows.filter((r) => r.coin.toUpperCase() === String(coin).toUpperCase() && Number.isFinite(r.mark))
        .map((r) => ({ venue: VENUE_KEYS[r.venue], mark: r.mark }));
      if (marks.length < 1) throw new Error("No mark prices for " + coin + ".");
      const hi = Math.max(...marks.map((m) => m.mark)), lo = Math.min(...marks.map((m) => m.mark));
      return { coin, marks, max_gap_bps: r2(((hi - lo) / lo) * 10000), at: new Date(feed.at).toISOString() };
    },
  },
  {
    name: "get_agent_status",
    description: "State of PerpWake's own live carry agent: virtual equity, open pairs, its next decision and its recent Hedera testnet journal.",
    inputSchema: { type: "object", properties: {} },
    async handler() {
      const payer = process.env.HEDERA_AGENT_ACCOUNT_ID || "0.0.11717182";
      const [feed, topic] = await Promise.all([snapshot(), findTopic(payer).catch(() => null)]);
      const history = await readHistory(topic, payer, { limit: 10 }).catch(() => []);
      const latest = history.find((h) => h.body?.v === 1);
      const next = await runCycle({ feed, state: latest?.body });
      return { network: "hedera-testnet", payer, topic, topic_url: topic ? "https://hashscan.io/testnet/topic/" + topic : null,
        journaled_cycles: latest?.body?.n ?? 0, last_journal: latest ? { sequence: latest.sequence, time: latest.time, transaction_id: latest.txId, transaction_url: latest.txUrl, equity_usd: latest.body.eq, actions: latest.body.act } : null,
        recent_transactions: history.filter((h) => h.body?.v === 1).slice(0, 10).map((h) => ({ sequence: h.sequence, transaction_id: h.txId, transaction_url: h.txUrl, actions: (h.body.act || []).map((a) => a.slice(0, 2).join(" ")) })),
        next_cycle_preview: { equity_usd: next.state.eq, open_pairs: next.state.pos.map(([c, s, l, n, entry, opened, earned, spread]) => ({ coin: c, short: VENUE_KEYS[s], long: VENUE_KEYS[l], notional_usd: n, spread_apr: spread, earned_usd: earned })), actions: next.state.act } };
    },
  },
  {
    name: "get_platform_guide",
    description: "How PerpWake data maps to trades: venues, fees, funding conventions, risks and a step-by-step workflow for agents. Call this first.",
    inputSchema: { type: "object", properties: {} },
    async handler() { return { guide: GUIDE, venues: Object.fromEntries(Object.entries(VENUE_IDS).map(([k, v]) => [k, VENUES[v]])) }; },
  },
];

// Minimal MCP (JSON-RPC 2.0) dispatcher shared by the HTTP endpoint and the stdio server.
export const PROTOCOL = "2025-06-18";
export function createServer({ name = "perpwake", extraTools = [], instructions = GUIDE } = {}) {
  const all = [...tools, ...extraTools];
  const byName = new Map(all.map((t) => [t.name, t]));
  return async function handle(message) {
    const { id, method, params } = message || {};
    const reply = (result) => ({ jsonrpc: "2.0", id, result });
    const error = (code, text) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message: text } });
    if (message?.jsonrpc !== "2.0" || typeof method !== "string") return error(-32600, "Invalid request");
    if (id === undefined) return null; // notifications need no reply
    switch (method) {
      case "initialize":
        return reply({ protocolVersion: params?.protocolVersion === "2025-03-26" ? "2025-03-26" : PROTOCOL,
          capabilities: { tools: { listChanged: false } }, serverInfo: { name, title: "PerpWake", version: "0.2.0" }, instructions });
      case "ping": return reply({});
      case "tools/list":
        return reply({ tools: all.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, ...(annotations ? { annotations } : {}) })) });
      case "tools/call": {
        const tool = byName.get(params?.name);
        if (!tool) return error(-32602, "Unknown tool: " + params?.name);
        try {
          const result = await tool.handler(params.arguments || {});
          return reply({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
        } catch (e) {
          return reply({ content: [{ type: "text", text: "Error: " + (e.message || "failed") }], isError: true });
        }
      }
      default: return error(-32601, "Method not found: " + method);
    }
  };
}
