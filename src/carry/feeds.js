// Public funding feeds for the live carry agent. Read-only: no keys, no orders.
// Every venue is normalised to a yearly percentage so legs can be compared.
export const VENUES = {
  hl: { name: "Hyperliquid", takerPct: 0.045, tradeable: true },
  lt: { name: "Lighter", takerPct: 0, tradeable: true },
  pc: { name: "Pacifica", takerPct: 0.04, tradeable: true },
  vr: { name: "Variational", takerPct: 0, tradeable: false },
};
const YEAR_H = 24 * 365;

async function getJson(url, init = {}, timeout = 8000) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(url.split("/")[2] + " HTTP " + response.status);
  return response.json();
}

const num = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

export function parseHyperliquid([meta, ctxs]) {
  const rows = [];
  meta.universe.forEach((asset, i) => {
    const ctx = ctxs[i];
    if (!ctx || asset.isDelisted) return;
    const rate = num(ctx.funding), mark = num(ctx.markPx);
    if (!Number.isFinite(rate) || !Number.isFinite(mark)) return;
    rows.push({ venue: "hl", coin: asset.name, apr: rate * YEAR_H * 100, mark,
      oiUsd: num(ctx.openInterest) * mark, volUsd: num(ctx.dayNtlVlm) });
  });
  return rows;
}

export function parseLighter(body) {
  // Lighter reports an eight-hour equivalent rate for every exchange it tracks.
  return (body.funding_rates || []).filter((r) => r.exchange === "lighter" && Number.isFinite(num(r.rate)))
    .map((r) => ({ venue: "lt", coin: r.symbol, apr: num(r.rate) * 3 * 365 * 100 }));
}

export function parsePacifica(body) {
  return (body.data || []).map((r) => {
    const rate = num(r.next_funding ?? r.funding), mark = num(r.mark);
    return { venue: "pc", coin: r.symbol, apr: rate * YEAR_H * 100, mark, oiUsd: num(r.open_interest) * mark };
  }).filter((r) => Number.isFinite(r.apr));
}

export function parseVariational(body) {
  // Variational publishes funding_rate as a yearly fraction (e.g. 0.045 = 4.5%).
  return (body.listings || []).map((r) => ({ venue: "vr", coin: r.ticker, apr: num(r.funding_rate) * 100, mark: num(r.mark_price) }))
    .filter((r) => Number.isFinite(r.apr) && Math.abs(r.apr) < 1000);
}

export function parseBinanceReference(predicted) {
  const out = {};
  for (const [coin, venues] of predicted || []) {
    const bin = Object.fromEntries((venues || []).filter(Boolean)).BinPerp;
    if (bin?.fundingRate != null) out[coin] = (num(bin.fundingRate) / (num(bin.fundingIntervalHours) || 8)) * YEAR_H * 100;
  }
  return out;
}

export async function fetchFunding() {
  const hlInfo = (type) => getJson("https://api.hyperliquid.xyz/info", { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type }) });
  const jobs = {
    hl: hlInfo("metaAndAssetCtxs").then(parseHyperliquid),
    lt: getJson("https://mainnet.zklighter.elliot.ai/api/v1/funding-rates").then(parseLighter),
    pc: getJson("https://api.pacifica.fi/api/v1/info/prices").then(parsePacifica),
    vr: getJson("https://omni-client-api.prod.ap-northeast-1.variational.io/metadata/stats").then(parseVariational),
    ref: hlInfo("predictedFundings").then(parseBinanceReference),
  };
  const names = Object.keys(jobs);
  const settled = await Promise.allSettled(Object.values(jobs));
  const rows = [], health = {};
  let reference = {};
  settled.forEach((result, i) => {
    const key = names[i];
    health[key] = result.status === "fulfilled" ? "ok" : "down";
    if (result.status !== "fulfilled") return;
    if (key === "ref") reference = result.value;
    else rows.push(...result.value);
  });
  return { at: Date.now(), rows, reference, health };
}
