// Live carry agent endpoint.
// GET  → live preview of the next cycle (rules only, never publishes).
// GET with the Vercel cron secret, or POST from a signed-in user → runs a cycle,
// asks the configured model, and journals the result to Hedera testnet HCS.
import { fetchFunding, VENUES } from "../carry/feeds.js";
import { POLICY, runCycle } from "../carry/engine.js";
import { createTopic, findTopic, fingerprint, publish, readHistory, signerFromEnv } from "../carry/journal.js";
import { modelLabel, modelReviewer } from "../carry/review.js";
import { sessionOwner, tickRunning } from "./agent-trade.js";

const MIN_INTERVAL_S = 240;

export function compact(body) {
  const out = structuredClone(body);
  const size = () => Buffer.byteLength(JSON.stringify(out));
  while (size() > 1000 && out.act.some((a) => a[0] === "HOLD")) out.act.splice(out.act.findIndex((a) => a[0] === "HOLD"), 1);
  while (size() > 1000 && out.top.length) out.top.pop();
  while (size() > 1000 && out.act.length > 1) out.act.pop();
  return out;
}

const tsSeconds = (consensus) => Number(String(consensus).split(".")[0]);

async function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.authorization === "Bearer " + secret) return "cron";
  if (req.method !== "POST") return null;
  const origin = "https://" + req.headers.host;
  if (req.headers.origin !== origin) return null;
  try { const owner = await sessionOwner(req); return owner ? "owner:" + owner : null; } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "Use GET or POST." });
  const signer = signerFromEnv();
  const payer = signer?.account || process.env.HEDERA_AGENT_ACCOUNT_ID || "0.0.11717182";
  const actor = await authorized(req);
  if (req.method === "POST" && !actor) return res.status(401).json({ error: "Sign in to run the agent." });
  try {
    const [feed, topic] = await Promise.all([fetchFunding(), findTopic(payer).catch(() => null)]);
    const history = await readHistory(topic, payer).catch(() => []);
    const latest = history.find((h) => h.body?.v === 1);
    const base = { network: "hedera-testnet", payer, topic, topicUrl: topic ? "https://hashscan.io/testnet/topic/" + topic : null,
      policy: POLICY, venues: VENUES, health: feed.health, model: modelLabel(), journaling: Boolean(signer),
      lastCycle: latest ? { sequence: latest.sequence, time: latest.time, txId: latest.txId, txUrl: latest.txUrl, state: latest.body } : null,
      history: history.slice(0, 20).map((h) => ({ sequence: h.sequence, time: h.time, txId: h.txId, txUrl: h.txUrl, body: h.body })) };
    if (!feed.rows.length) return res.status(503).json({ ...base, error: "All funding feeds are unavailable." });

    if (!actor) {
      const preview = await runCycle({ feed, state: latest?.body });
      return res.json({ ...base, mode: "preview", state: { ...preview.state, rv: "preview · rules" }, candidates: preview.candidates,
        stats: { coins: preview.coins, pairs: preview.pairs, eligible: preview.eligible, rows: feed.rows.length } });
    }
    if (!signer) {
      const preview = await runCycle({ feed, state: latest?.body });
      return res.status(409).json({ ...base, mode: "preview", state: preview.state, candidates: preview.candidates,
        error: "Journaling is off: set HEDERA_AGENT_ACCOUNT_ID and HEDERA_AGENT_KEY on Vercel." });
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (latest && nowSec - tsSeconds(latest.time) < MIN_INTERVAL_S) {
      return res.json({ ...base, mode: "recent", published: false, retryInSeconds: MIN_INTERVAL_S - (nowSec - tsSeconds(latest.time)),
        state: latest.body, candidates: (await runCycle({ feed, state: latest.body })).candidates });
    }
    const liveTopic = topic || (await createTopic(signer));
    const cycle = await runCycle({ feed, state: latest?.body, review: modelReviewer() || undefined });
    const body = compact({ ...cycle.state, by: actor.startsWith("owner:") ? "owner" : "cron" });
    body.fp = fingerprint({ state: body, candidates: cycle.candidates, health: feed.health }).slice(0, 16);
    const receipt = await publish(signer, liveTopic, body);
    const users = actor === "cron" ? await tickRunning().catch((e) => [{ error: e.message }]) : [];
    return res.json({ ...base, topic: liveTopic, topicUrl: "https://hashscan.io/testnet/topic/" + liveTopic, mode: "published",
      published: true, receipt, state: body, candidates: cycle.candidates, userAgents: users });
  } catch (error) {
    return res.status(503).json({ error: "Agent cycle failed: " + (error.message || "unknown").slice(0, 120) });
  }
}
