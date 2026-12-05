import { referenceEdges, openConversion } from "./quote-currency.js";
import {
  flatTestAccount,
  testEntry,
  testExit,
  recordTestRisk,
} from "./venue-orders.js";
import { randomUUID } from "node:crypto";
import { verifyMessage } from "viem";
import { initial, step } from "../worker/engine.js";
import { openMarket } from "../src/terminal-feed.js";
import {
  checkGrant,
  clientFor,
  contracts,
  fail,
  getContract,
  quote,
  venueAccess,
  venueBookStream,
  VenueError,
} from "./venues.js";

const runs = new Map(),
  tickets = new Map();
const mapped = new Set(["BTC", "ETH", "SOL", "XRP", "DOGE", "NEAR"]);
const modes = {
  relay: "Cross-venue lead",
  echo: "Copy public fills",
  vector: "Autonomous directional",
};
const fresh = (q, now, max) =>
  q?.valid &&
  now >= q.eventUs / 1000 &&
  now - q.eventUs / 1000 <= max &&
  now - q.receivedAtMs <= max;

function status(j) {
  if (!j) return null;
  return {
    phase: j.phase,
    market: j.pair,
    venue: j.venue,
    provider: j.provider,
    purpose: j.purpose,
    until: j.until,
    posture: j.posture,
    reviews: j.reviews,
    cash: j.state.cash,
    position: j.state.pos,
    events: j.events.slice(-10),
    order: j.order || null,
  };
}
function log(j, message) {
  j.events.push({ time: Date.now(), message });
  if (j.events.length > 50) j.events.shift();
}
function finish(j, reason) {
  j.closeConversion?.();
  j.closeVenue?.();
  j.closeReferences?.();
  clearInterval(j.timer);
  j.abort.abort();
  j.phase = "ended";
  log(j, reason);
}
function ticketText(input) {
  return [
    "PerpWake venue authorization",
    input.purpose === "test"
      ? "Purpose: open and close one Hyperliquid TESTNET position"
      : "Purpose: reduce an existing position",
    "One limit IOC entry or reduction attempt",
    "Owner: " + input.owner,
    "Venue: " + input.venue,
    "Contract: " + input.pair,
    "Harness: " + input.provider,
    "Strategy and limits: " + JSON.stringify(input.plan),
  ].join("\n");
}
async function reduce(j, client, market, side, current) {
  const positions = await client.fetchPositions([market.symbol]);
  const wanted = side === "BUY" ? "short" : "long";
  const position = positions.find(
    (p) => p.symbol === market.symbol && p.side === wanted && +p.contracts > 0,
  );
  if (!position) return;
  const price = Number(
    client.priceToPrecision(
      market.symbol,
      side === "BUY" ? current.ask : current.bid,
    ),
  );
  const depth = side === "BUY" ? current.askSize : current.bidSize;
  const cap = Math.min(+j.plan.size, +j.plan.allocation);
  const amount = Number(
    client.amountToPrecision(
      market.symbol,
      Math.min(
        +position.contracts,
        depth / market.contractSize,
        cap / (price * market.contractSize),
      ),
    ),
  );
  if (
    !(amount > 0 && price > 0 && amount * price * market.contractSize <= cap) ||
    amount < (market.limits?.amount?.min || 0) ||
    amount * price * market.contractSize < (market.limits?.cost?.min || 0)
  )
    return;
  if (
    j.abort.signal.aborted ||
    Date.now() >= j.until ||
    Date.now() >= j.reviewUntil ||
    !fresh(current, Date.now(), j.plan.fresh)
  )
    return;
  j.attempted = true;
  j.phase = "submitting";
  log(j, "Submitting the authorized reduce-only IOC.");
  try {
    const order = await client.createOrder(
      market.symbol,
      "limit",
      side.toLowerCase(),
      amount,
      price,
      { reduceOnly: true, timeInForce: "IOC" },
    );
    j.order = {
      id: order.id || null,
      status: order.status || "submitted",
      filled: order.filled ?? null,
      price: order.average ?? null,
    };
    if (order.id && client.has.fetchOrder) {
      const final = await client
        .fetchOrder(order.id, market.symbol)
        .catch(() => null);
      if (final)
        j.order = {
          id: order.id,
          status: final.status,
          filled: final.filled ?? null,
          price: final.average ?? null,
        };
    }
    finish(
      j,
      "Venue receipt · " +
        j.order.status +
        " · filled contracts " +
        (j.order.filled ?? "unconfirmed"),
    );
  } catch {
    finish(
      j,
      "Submission outcome unknown. Check the exchange order history before authorizing another run.",
    );
  }
}
async function copySide(source, market, j, maxAge) {
  const url = new URL("https://api.arcus.xyz/v1/fills");
  url.search = new URLSearchParams({
    address: source,
    limit: "10",
    accountIndex: "0",
  });
  const r = await fetch(url, {
    signal: AbortSignal.any([j.abort.signal, AbortSignal.timeout(2500)]),
  });
  if (!r.ok) return;
  const f = (await r.json()).fills?.find(
    (f) => f.marketDisplayName === market && ["BUY", "SELL"].includes(f.side),
  );
  const age = Date.now() - f?.createdAt / 1000;
  if (
    !f ||
    !f.tradeId ||
    age < 0 ||
    age > maxAge ||
    f.createdAt / 1000 < j.started ||
    j.lastFill === f.tradeId
  )
    return;
  j.lastFill = f.tradeId;
  return f;
}
async function open(input, owner, id, ask) {
  const { client, allowReduce, allowEntry, sandbox } = await clientFor(
    input.venue,
    owner,
  );
  await client.loadMarkets();
  const market = getContract(client, input.pair);
  if (!mapped.has(market.base))
    fail(
      "The reference identity for this contract is unverified. Select BTC, ETH, SOL, XRP, DOGE or NEAR.",
    );
  const plan = { ...input.plan, market: market.base + "-USD" };
  if (
    plan.strategy !== modes[input.profile] ||
    !["codex", "claude", "compatible"].includes(input.provider)
  )
    fail("Choose a matching strategy and harness.");
  const state = initial(plan);
  if (!["observe", "shadow", "reduce", "test"].includes(input.purpose))
    fail("Unknown deployment purpose.");
  if (
    input.purpose !== "observe" &&
    plan.strategy === modes.relay &&
    market.quote === "USD"
  )
    fail(
      "USD reference conversion is unavailable. Choose USDC, USDT, or a directional strategy.",
    );
  if (
    input.purpose === "reduce" &&
    (!allowReduce || plan.order !== "Limit IOC")
  )
    fail("Enable reduce-only access on this device and select Limit IOC.");
  if (input.purpose === "test" && (!allowEntry || plan.order !== "Limit IOC"))
    fail("Enable local Hyperliquid testnet order access and choose Limit IOC.");
  const orderPurpose = ["reduce", "test"].includes(input.purpose);
  const key = owner + "/" + input.venue;
  if (
    [...runs.values()].some(
      (r) =>
        r.phase !== "ended" &&
        r.accountKey === key &&
        (orderPurpose || ["reduce", "test"].includes(r.purpose)),
    )
  )
    fail("Stop the other session for this venue first.");
  let fee = market;
  if (orderPurpose) {
    if (!client.has.fetchTradingFee)
      fail("Account fee lookup unavailable for this connector.");
    fee = await client.fetchTradingFee(market.symbol);
    if (input.purpose === "test") {
      await flatTestAccount(client);
      const balance = await client.fetchBalance({ type: "swap" });
      await recordTestRisk(owner, plan, Number(balance.total?.[market.settle]));
    } else await client.fetchPositions([market.symbol]);
  }
  if (![fee.maker, fee.taker].every(Number.isFinite))
    fail("Trading fees unavailable for this contract.");
  const maker = fee.maker * 10000,
    taker = fee.taker * 10000;
  const started = Date.now(),
    j = {
      phase: "observing",
      accountKey: key,
      venue: input.venue,
      pair: input.pair,
      provider: input.provider,
      purpose: input.purpose,
      state,
      plan,
      started,
      until: started + 900000,
      abort: new AbortController(),
      reviews: 0,
      posture: "hold",
      events: [],
      attempted: false,
    };
  if (orderPurpose) {
    const ticket = tickets.get(input.ticket);
    tickets.delete(input.ticket);
    if (
      !ticket ||
      ticket.until < Date.now() ||
      ticket.grant !== input.grant ||
      ticket.text !== ticketText(input) ||
      !(await verifyMessage({
        address: owner,
        message: ticket.message,
        signature: input.signature,
      }).catch(() => false))
    )
      fail("Live authorization expired or settings changed.");
  }
  const refs = {};
  let conversion;
  if (market.quote === "USDC" && plan.strategy === modes.relay)
    j.closeConversion = openConversion((q) => {
      conversion = q;
    });
  j.closeReferences = openMarket(
    plan.market,
    (q) => {
      refs[q.venue] = q;
    },
    (v) => {
      delete refs[v];
    },
  );
  runs.set(id, j);
  log(
    j,
    (sandbox ? "Testnet" : "Mainnet") +
      " · " +
      input.pair +
      " · " +
      input.purpose,
  );
  let busy = false,
    prev,
    nextReview = 0,
    reviewing = false;
  let streamed,
    fallback,
    lastFetch = 0;
  j.closeVenue = await venueBookStream(client, market, sandbox, (q) => {
    streamed = q;
  });
  async function latestBook() {
    if (fresh(streamed, Date.now(), plan.fresh)) return streamed;
    if (Date.now() - lastFetch > 700) {
      lastFetch = Date.now();
      fallback = quote(await client.fetchOrderBook(market.symbol), market);
    }
    return fresh(streamed, Date.now(), plan.fresh) ? streamed : fallback;
  }
  const getFresh = async () => {
    const b = await latestBook();
    return fresh(b, Date.now(), plan.fresh) ? b : null;
  };
  const receipt = (o) => ({
    id: o.id || null,
    status: o.status || "submitted",
    filled: o.filled ?? null,
    price: o.average ?? null,
  });
  async function tick() {
    if (busy || j.abort.signal.aborted) return;
    if (Date.now() >= j.until && !state.pos && !j.testExitAt)
      return finish(j, "Session ended.");
    busy = true;
    try {
      if (j.testExitAt) {
        if (Date.now() < j.testExitAt) return;
        try {
          const result = await testExit(client, market, getFresh);
          if (result.flat) {
            finish(j, "Venue confirms the testnet account is flat.");
            return;
          }
          if (result.order) {
            log(
              j,
              "Testnet reduce-only exit · " +
                (result.order.id || "receipt pending"),
            );
            j.testExitAt = Date.now() + 2500;
          }
        } catch {
          finish(
            j,
            "Testnet exit uncertain. Check the position and orders on Hyperliquid testnet.",
          );
        }
        return;
      }
      const b = await latestBook(),
        now = Date.now();
      if (j.abort.signal.aborted) return;
      if (state.pos && j.purpose === "shadow") {
        if (now >= j.until) state.halt ||= "session ended";
        const event = step(plan, state, { now, b, maker, taker });
        if (event) log(j, event);
        if (state.halt && !state.pos) finish(j, state.halt);
        return;
      }
      const mids = [refs.Binance, refs.Bybit].map((q) =>
        fresh(q, now, plan.fresh) ? (q.bid + q.ask) / 2 : null,
      );
      if (!fresh(b, now, plan.fresh) || mids.includes(null)) {
        prev = undefined;
        j.phase = !b
          ? "waiting for timestamped venue book"
          : "waiting for fresh books";
        return;
      }
      j.phase = "observing";
      const fx =
        market.quote === "USDT"
          ? { bid: 1, ask: 1 }
          : fresh(conversion, now, plan.fresh)
            ? conversion
            : null;
      const edges =
        plan.strategy === modes.relay && fx
          ? referenceEdges(b, [refs.Binance, refs.Bybit], fx)
          : null;
      const changes = mids.map((v, i) =>
        prev ? (v / prev[i] - 1) * 10000 : 0,
      );
      prev = mids;
      const costs =
        +plan.edge +
        +plan.slip +
        Math.max(
          +plan.fee,
          (plan.order === "Post only" ? maker : taker) + taker,
        );
      let side, evidence;
      if (plan.strategy === modes.echo) {
        evidence = await copySide(plan.source, plan.market, j, +plan.fresh);
        side = evidence?.side;
      } else {
        for (const sign of [1, -1]) {
          const scores =
            plan.strategy === modes.relay
              ? edges?.map((e) => (sign === 1 ? e.buy : e.sell))
              : changes.map((n) => sign * n);
          if (
            scores?.[
              plan.condition === "Both reference venues" ? "every" : "some"
            ]((n) => n > costs)
          )
            side = sign === 1 ? "BUY" : "SELL";
        }
      }
      if (j.abort.signal.aborted) return;
      if (!reviewing && now >= nextReview && now < j.until && j.reviews < 3) {
        reviewing = true;
        j.reviews++;
        j.posture = "hold";
        nextReview = now + 300000;
        j.reviewUntil = nextReview;
        const context = {
          venue: j.venue,
          contract: j.pair,
          quoteCurrency: market.quote,
          purpose: j.purpose,
          plan,
          book: b,
          referenceBooks: { Binance: refs.Binance, Bybit: refs.Bybit },
          changesBps: changes,
          executableEdgesBps: edges,
          quoteConversion: fx,
          copyFill: evidence,
          makerBps: maker,
          takerBps: taker,
        };
        ask(
          input.provider,
          {
            mode: plan.strategy,
            instructions: input.notes,
            context,
            messages: [
              {
                role: "user",
                content:
                  "Review the evidence and permit long, short or hold until the next review.",
              },
            ],
          },
          AbortSignal.any([j.abort.signal, AbortSignal.timeout(90000)]),
        )
          .then((r) => {
            if (!j.abort.signal.aborted) {
              j.posture = ["long", "short"].includes(r.posture)
                ? r.posture
                : "hold";
              log(j, j.posture + " · " + r.reply);
            }
          })
          .catch(() => {
            if (!j.abort.signal.aborted) log(j, "Hold · harness unavailable.");
          })
          .finally(() => {
            reviewing = false;
          });
      }
      if (
        Date.now() >= nextReview ||
        Date.now() >= j.until ||
        (side === "BUY" &&
          (j.posture !== "long" || plan.direction === "Short only")) ||
        (side === "SELL" &&
          (j.posture !== "short" || plan.direction === "Long only"))
      )
        side = undefined;
      if (j.purpose === "observe") {
        if (side && now - (j.lastSignal || 0) >= plan.cool * 1000) {
          log(j, side + " signal");
          j.lastSignal = now;
        }
      } else if (j.purpose === "test") {
        if (side && !j.attempted) {
          // Recheck the exact target book and reference signal after the private account requests.
          const valid = () =>
            !j.abort.signal.aborted &&
            Date.now() < Math.min(j.until, nextReview) &&
            fresh(b, Date.now(), plan.fresh) &&
            [refs.Binance, refs.Bybit].every((q) =>
              fresh(q, Date.now(), plan.fresh),
            );
          if (valid()) {
            j.attempted = true;
            try {
              const order = await testEntry(
                client,
                market,
                plan,
                side,
                taker,
                async () => {
                  const current = await getFresh();
                  return current &&
                    current.bid === b.bid &&
                    current.ask === b.ask
                    ? current
                    : null;
                },
                valid,
                (equity) => recordTestRisk(owner, plan, equity),
              );
              if (order) {
                j.order = receipt(order);
                log(j, "Testnet entry · " + j.order.status);
                j.testExitAt = Date.now() + 2100;
                j.phase = "reconciling";
              } else j.attempted = false;
            } catch {
              finish(
                j,
                "Testnet order outcome uncertain. Inspect the venue before starting another session.",
              );
            }
          }
        }
      } else if (j.purpose === "reduce") {
        if (side && !j.attempted) await reduce(j, client, market, side, b);
      } else {
        plan.mandate = {
          posture: j.posture,
          provider: j.provider,
          until: Math.min(nextReview, j.until),
        };
        if (now >= j.until) state.halt ||= "session ended";
        let trade;
        if (state.pending?.posted && client.has.fetchTrades) {
          const prints = await client.fetchTrades(
            market.symbol,
            state.pending.posted,
            100,
          );
          const pending = state.pending;
          const qualified = prints.find(
            (t) =>
              t.timestamp > pending.posted &&
              t.timestamp < pending.until &&
              t.side === (pending.sign === 1 ? "sell" : "buy") &&
              pending.sign * (t.price - pending.limit) < 0,
          );
          if (qualified)
            trade = {
              price: qualified.price,
              timestamp: qualified.timestamp * 1000,
              side: qualified.side.toUpperCase(),
            };
        }
        if (j.abort.signal.aborted) return;
        const event = step(plan, state, {
          now: Date.now(),
          b,
          side,
          trade,
          maker,
          taker,
        });
        if (event) log(j, event);
        if (state.halt && !state.pos) finish(j, state.halt);
      }
    } catch {
      if (!j.abort.signal.aborted) j.phase = "waiting for venue data";
    } finally {
      busy = false;
    }
  }
  j.timer = setInterval(tick, 150);
  void tick();
  return status(j);
}
const starting = new Set();
export async function venueAction(action, input, ask) {
  if (["challenge", "unlock"].includes(action))
    return venueAccess(action, input);
  const owner = checkGrant(input);
  if (action === "markets") return contracts(input.venue, owner);
  if (action === "snapshot") {
    const { client, configured } = await clientFor(input.venue, owner);
    await client.loadMarkets();
    const market = getContract(client, input.pair),
      book = quote(await client.fetchOrderBook(input.pair), market);
    const positions = configured
      ? await client
          .fetchPositions([input.pair])
          .then((rows) =>
            rows
              .filter((p) => p.symbol === input.pair)
              .map((p) => ({
                symbol: p.symbol,
                side: p.side,
                contracts: p.contracts,
                entryPrice: p.entryPrice,
                unrealizedPnl: p.unrealizedPnl,
              })),
          )
          .catch(() => null)
      : null;
    return {
      venue: input.venue,
      symbol: input.pair,
      checked: Date.now(),
      book,
      positions,
    };
  }
  if (!Object.hasOwn(modes, input.profile)) fail("Unknown agent.");
  const id = owner + "/" + input.profile;
  if (action === "ticket") {
    const token = randomUUID(),
      text = ticketText(input),
      message = text + "\nAuthorization: " + token;
    tickets.set(token, {
      text,
      message,
      grant: input.grant,
      until: Date.now() + 90000,
    });
    return { ticket: token, message };
  }
  const j = runs.get(id);
  if (action === "status") return { session: status(j) };
  if (action === "stop" && j?.testExitAt) {
    j.testExitAt = Date.now();
    return { session: status(j) };
  }
  if (action === "stop") {
    if (j && j.phase !== "ended" && !j.attempted) {
      if (j.state.pos) {
        j.state.halt = "owner stop";
        j.state.pending = null;
        j.until = Date.now();
      } else finish(j, "Owner stopped session.");
    }
    return { session: status(j) };
  }
  if (action !== "start") fail("Unknown venue action.");
  if (j && j.phase !== "ended")
    fail("This agent already has an active venue session.");
  if (starting.has(owner)) fail("A session is already starting.");
  starting.add(owner);
  try {
    return { session: await open(input, owner, id, ask) };
  } catch (e) {
    if (e instanceof VenueError) throw e;
    fail(
      "Venue preflight failed. Check the contract, risk settings, credentials and venue availability.",
    );
  } finally {
    starting.delete(owner);
  }
}
