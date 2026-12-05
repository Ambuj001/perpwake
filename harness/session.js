import { mkdtemp, appendFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initial } from "../worker/engine.js";
import { runMarket } from "../worker/run-market.js";
const jobs = new Map();
const period = 5 * 60000;
function identity(input) {
  if (
    !["relay", "echo", "vector"].includes(input.profile) ||
    !/^(guest|0x[0-9a-f]{40})$/i.test(input.owner)
  )
    throw Error("Unknown profile");
  return input.owner.toLowerCase() + "/" + input.profile;
}
function status(j) {
  if (!j) return null;
  return {
    phase: j.phase,
    market: j.config.market,
    provider: j.provider,
    purpose: j.config.purpose || "shadow",
    until: j.until,
    reviews: j.reviews,
    posture: j.config.mandate.posture,
    cash: j.state.cash,
    position: j.state.pos,
    events: j.log.slice(-10),
  };
}
function record(j, message) {
  const entry = { time: Date.now(), message };
  j.log.push(entry);
  if (j.log.length > 50) j.log.shift();
  const line = JSON.stringify({ ...entry, state: j.state }) + "\n";
  j.writes = j.writes
    .then(() =>
      appendFile(j.file, line, {
        mode: 0o600,
      }),
    )
    .catch(() => {
      j.state.halt = "journal unavailable";
    });
}
function end(j, reason) {
  if (j.phase === "ended" || j.phase === "closing") return;
  j.phase = "closing";
  j.state.halt = reason;
  j.state.pending = null;
  j.controller.abort();
  record(j, reason);
  if (!j.state.pos) finish(j);
}
function finish(j) {
  clearInterval(j.timer);
  j.runner?.stop();
  j.phase = "ended";
  record(j, "Session ended");
}
async function arcusSnapshot(address) {
  if (!/^0x[a-f\d]{40}$/i.test(address)) return null;
  const [account, fills, orders] = await Promise.all(
    ["account", "fills", "orders"].map(async (name) => {
      try {
        const r = await fetch(
          "https://api.arcus.xyz/v1/" +
            name +
            "?address=" +
            address +
            "&accountIndex=0&limit=12",
          { signal: AbortSignal.timeout(4000) },
        );
        return r.ok ? await r.json() : null;
      } catch {
        return null;
      }
    }),
  );
  return {
    address,
    checked: Date.now(),
    equity: account?.equity,
    collateral: account?.freeCollateral,
    positions: account?.positions,
    fills: fills?.fills?.slice(0, 12),
    orders: orders?.orders?.slice(0, 12),
  };
}
export async function sessionAction(action, input, ask) {
  const id = identity(input),
    previous = jobs.get(id);
  if (action === "status") return status(previous);
  if (action === "stop") {
    if (previous) end(previous, "Owner stopped session");
    return status(previous);
  }
  if (action !== "start") throw Error("Unknown action");
  if (previous && previous.phase !== "ended") throw Error("An agent session is already active.");
  const config = {
    ...input.plan,
    mandate: { posture: "hold", provider: input.provider, until: Date.now() },
  };
  const expected = {
    relay: "Cross-venue lead",
    echo: "Copy public fills",
    vector: "Autonomous directional",
  };
  if (
    (config.venue && config.venue !== "arcus") ||
    (config.purpose && !["shadow","observe"].includes(config.purpose)) ||
    config.strategy !== expected[input.profile] ||
    !["codex", "claude", "compatible"].includes(input.provider) ||
    !/^0x[0-9a-f]{40}$/i.test(input.tracked) ||
    !(Number(config.allocation) <= 10000)
  )
    throw Error("Invalid session settings");
  const state = initial(config),
    controller = new AbortController();
  const j = {
    phase: "starting",
    config,
    state,
    provider: input.provider,
    controller,
    log: [],
    reviews: 0,
    until: Date.now() + 3 * period,
    writes: Promise.resolve(),
  };
  jobs.set(id, j);
  try {
    const dir = await mkdtemp(join(tmpdir(), "perpwake-paper-"));
    j.file = join(dir, "journal.ndjson");
    const fee = await fetch("https://api.arcus.xyz/v1/markets/feeSchedules", {
      signal: AbortSignal.timeout(5000),
    }).then((r) => r.json());
    if (controller.signal.aborted) return status(j);
    j.runner = runMarket(config, state, fee, (event) => {
      if (event) record(j, event);
    });
    j.phase = "observing";
    record(j, config.purpose === "observe" ? "Started signal monitor" : "Started local shadow session");
    const recentMids = [];
    let next = Date.now() + 3000,
      reviewing = false;
    j.timer = setInterval(async () => {
      const sampledAt = Date.now();
      const mids = {};
      for (const [venue, book] of Object.entries(j.runner.books)) {
        const age = sampledAt - book.eventUs / 1000;
        if (book.valid && age >= 0 && age <= config.fresh)
          mids[venue] = (book.bid + book.ask) / 2;
      }
      recentMids.push({ sampledAt, mids });
      if (recentMids.length > 30) recentMids.shift();
      if (j.phase === "closing") {
        if (!state.pos) finish(j);
        return;
      }
      if (Date.now() >= j.until || state.halt) {
        end(j, state.halt || "Session time elapsed");
        return;
      }
      if (reviewing || Date.now() < next || j.reviews >= 3) return;
      reviewing = true;
      j.reviews++;
      next = Date.now() + period;
      // Hold entries during review. Existing positions retain their exit rules.
      config.mandate = { posture: "hold", provider: j.provider, until: next };
      state.pending = null;
      try {
        const tracked = await arcusSnapshot(input.tracked);
        const owner =
          input.owner.toLowerCase() === input.tracked.toLowerCase()
            ? tracked
            : await arcusSnapshot(input.owner);
        const source =
          config.strategy === "Copy public fills" &&
          config.source !== input.tracked
            ? await arcusSnapshot(config.source)
            : tracked;
        // Reference books change asynchronously. Sample a jointly fresh frame
        // rather than requiring the account HTTP response to land on one.
        let books, now;
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          now = Date.now();
          const frame = { ...j.runner.books };
          if (
            ["Arcus", "Bybit", "Binance"].every(
              (v) =>
                frame[v]?.valid &&
                now - frame[v].receivedAtMs <= config.fresh &&
                now - frame[v].eventUs / 1000 >= 0 &&
                now - frame[v].eventUs / 1000 <= config.fresh,
            )
          ) {
            books = frame;
            break;
          }
          await delay(60, undefined, { signal: controller.signal });
        }
        if (!books) {
          record(j, "Hold · no jointly fresh three-venue snapshot");
          return;
        }
        const response = await ask(
          j.provider,
          {
            mode: config.strategy,
            instructions: input.notes,
            messages: [
              {
                role: "user",
                content:
                  "Decide whether to allow long entries, short entries, or hold until the next review. Explain using the evidence.",
              },
            ],
            context: {
              dashboardAtStart: input.context,
              plan: config,
              tracked,
              owner,
              copySource: source,
              books,
              recentMidpoints: recentMids.slice(),
              reviewedAt: now,
              shadow: state,
            },
          },
          AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
        );
        if (controller.signal.aborted) return;
        config.mandate = {
          provider: j.provider,
          posture: ["long", "short"].includes(response.posture)
            ? response.posture
            : "hold",
          until: Math.min(next, j.until),
        };
        record(j, config.mandate.posture + " · " + response.reply);
      } catch {
        if (!controller.signal.aborted)
          record(j, "Hold · current evidence or harness unavailable");
      } finally {
        reviewing = false;
      }
    }, 1000);
    return status(j);
  } catch (error) {
    jobs.delete(id);
    j.runner?.stop();
    throw error;
  }
}
