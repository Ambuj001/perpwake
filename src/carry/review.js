// Optional model review for the carry agent. The model may only approve a subset
// of risk-gated candidates; it cannot add markets, change size or skip the gate.
import { askBedrock, bedrockConfigured } from "../../agent/bedrock.js";

const INSTRUCTIONS = "You review delta-neutral funding-carry candidates for a shadow agent. Each candidate shorts the venue paying the higher funding and longs the lower one. Approve only candidates whose spread looks persistent and whose costs are recovered quickly; prefer liquid majors. Reply only with JSON {\"approve\":[ids],\"reason\":\"<=120 chars\"}. Never invent ids.";

export function modelLabel(env = process.env) {
  if (env.PERPWAKE_MODEL_BASE_URL && env.PERPWAKE_MODEL) return env.PERPWAKE_MODEL;
  if (bedrockConfigured()) return "bedrock";
  return null;
}

async function askCompatible(context, env) {
  const url = new URL(env.PERPWAKE_MODEL_BASE_URL);
  if (url.protocol !== "https:") throw new Error("MODEL_URL_NOT_HTTPS");
  url.pathname = url.pathname.replace(/\/$/, "") + "/chat/completions";
  const response = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json", ...(env.PERPWAKE_MODEL_API_KEY ? { Authorization: "Bearer " + env.PERPWAKE_MODEL_API_KEY } : {}) },
    body: JSON.stringify({ model: env.PERPWAKE_MODEL, temperature: 0, max_tokens: 300,
      messages: [{ role: "system", content: INSTRUCTIONS }, { role: "user", content: JSON.stringify(context) }] }) });
  if (!response.ok) throw new Error("MODEL_HTTP_" + response.status);
  return (await response.json()).choices?.[0]?.message?.content ?? "";
}

export function parseVerdict(text, eligible) {
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) throw new Error("INVALID_MODEL_REPLY");
  const reply = JSON.parse(match[0]);
  if (!Array.isArray(reply.approve)) throw new Error("INVALID_MODEL_REPLY");
  const ids = new Set(eligible.map((c) => c.id));
  return { approve: reply.approve.filter((id) => ids.has(id)), reason: String(reply.reason || "").slice(0, 120) };
}

export function modelReviewer(env = process.env) {
  const label = modelLabel(env);
  if (!label) return null;
  return async (eligible, { positions }) => {
    const context = { openPositions: positions, candidates: eligible.map(({ id, coin, short, long, shortApr, longApr, spread, costPct, net7Pct, oiUsd, ref }) =>
      ({ id, coin, short, long, shortApr, longApr, spread, costPct, net7Pct, oiUsd, binanceRef: ref })) };
    const text = label === "bedrock" ? await askBedrock(INSTRUCTIONS, context, AbortSignal.timeout(12000)) : await askCompatible(context, env);
    const verdict = parseVerdict(text, eligible);
    return { approve: verdict.approve, note: (label + ": " + (verdict.reason || "reviewed")).slice(0, 90) };
  };
}
