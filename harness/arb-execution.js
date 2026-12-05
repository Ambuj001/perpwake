// A signed deployment reserves a dedicated venue account. A lost acknowledgement keeps its journal locked.
import { open, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { clientFor, venueNames, fail } from "./venues.js";
import { flatTestAccount, riskSnapshot } from "./venue-orders.js";
import { validBook, conversion, rankRoutes } from "../src/arbitrage.js";
import { readFile, writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
export async function prepareExecution(
  owner,
  ids,
  base,
  plan,
  {
    root = join(homedir(), ".config", "perpwake", "arbitrage"),
    connect = clientFor,
  } = {},
) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const venues = {},
    locks = [];
  async function release() {
    for (const entry of locks.splice(0)) await unlink(entry).catch(() => {});
  }
  try {
    for (const id of [...new Set(ids)].sort()) {
      const { client, allowArbitrage, sandbox } = await connect(id, owner);
      if (!allowArbitrage || sandbox)
        fail(
          "Use dedicated mainnet API accounts with allowArbitrage enabled. Testnet books cannot authorize mainnet orders.",
        );
      const path = join(root, id + ".lock");
      const file = await open(path, "wx", 0o600).catch(() =>
        fail(
          "Venue reserved. Inspect its orders and local arbitrage journal before reusing it.",
        ),
      );
      locks.push(path);
      try {
        await file.writeFile(
          JSON.stringify({ owner, base, time: new Date().toISOString() }),
        );
        await file.sync();
      } finally {
        await file.close();
      }
      await client.loadMarkets();
      const market = Object.values(client.markets).find(
        (m) =>
          m.active !== false &&
          m.swap &&
          m.linear &&
          m.base === base &&
          !m.expiry &&
          ["USD", "USDT", "USDC"].includes(m.quote),
      );
      if (
        !market ||
        !(market.contractSize > 0) ||
        !["USD", "USDC", "USDT"].includes(market.settle) ||
        !client.has.fetchOrder ||
        !client.has.fetchTradingFee ||
        !client.features?.swap?.linear?.createOrder?.timeInForce?.IOC
      )
        fail("This account lacks a verifiable IOC or fee route.");
      await flatTestAccount(client);
      const fee = await client.fetchTradingFee(market.symbol);
      if (!Number.isFinite(fee.taker)) fail("Account trading fee unavailable.");
      const v = { id, client, market, fee: fee.taker * 10000, path };
      venues[venueNames[id]] = v;
      // Persist the equity baseline across launches. The dedicated account cannot be shared with other strategies.
      const balance = await client.fetchBalance({ type: "swap" }),
        eq = Number(balance.total?.[market.settle]),
        riskPath = path + ".risk";
      const prior = await readFile(riskPath, "utf8")
        .then(JSON.parse)
        .catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
      const risk = riskSnapshot(
        prior,
        eq,
        +plan.allocation,
        new Date().toISOString().slice(0, 10),
      );
      const temp = riskPath + "." + randomUUID();
      await writeFile(temp, JSON.stringify(risk), { mode: 0o600 });
      await rename(temp, riskPath);
      if (risk.loss >= plan.loss || risk.drawdownPercent >= plan.drawdown)
        fail("Account risk limit reached.");
      v.riskPath = riskPath;
      v.risk = risk;
      v.free = Number(balance.free?.[market.settle]);
      if (!(v.free > 0)) fail("Dedicated venue collateral unavailable.");
    }
  } catch (e) {
    await release();
    throw e;
  }
  const journal = await open(
    join(root, randomUUID() + ".ndjson"),
    "ax",
    0o600,
  ).catch(async (e) => {
    await release();
    throw e;
  });
  let stopped = false,
    uncertain = false,
    busy = false,
    position = 0,
    peerPosition = 0,
    route = null,
    lastAction = 0,
    opened = 0,
    invested = 0,
    lastRisk = 0,
    riskStop = false,
    exiting = false;
  const receipts = [];
  async function log(event) {
    await journal.writeFile(
      JSON.stringify({ time: Date.now(), ...event }) + "\n",
    );
    await journal.sync();
  }
  async function submit(v, side, qty, book, reduceOnly, valid) {
    const m = v.market,
      client = v.client;
    const px = Number(
      client.priceToPrecision(m.symbol, side === "buy" ? book.ask : book.bid),
    );
    const units = Number(
      client.amountToPrecision(m.symbol, qty / m.contractSize),
    );
    if (
      !(px > 0 && units > 0 && units * m.contractSize <= qty * (1 + 1e-12)) ||
      units < (m.limits?.amount?.min ?? 0) ||
      px * units * m.contractSize < (m.limits?.cost?.min ?? 0)
    )
      return 0;
    await log({
      intent: true,
      venue: v.id,
      symbol: m.symbol,
      side,
      units,
      px,
      reduceOnly,
    });
    if (!valid()) return 0;
    const order = await client.createOrder(m.symbol, "limit", side, units, px, {
      timeInForce: "IOC",
      reduceOnly,
    });
    if (!order.id) throw Error("Missing venue receipt");
    let final = order;
    for (
      let i = 0;
      i < 5 &&
      !["closed", "canceled", "expired", "rejected"].includes(final.status);
      i++
    ) {
      await new Promise((r) => setTimeout(r, 200));
      final = await client.fetchOrder(order.id, m.symbol);
    }
    if (
      !["closed", "canceled", "expired", "rejected"].includes(final.status) ||
      !Number.isFinite(final.filled) ||
      final.filled < 0 ||
      final.filled > units * (1 + 1e-10)
    )
      throw Error("Unconfirmed order");
    const fill = final.filled * m.contractSize;
    const receipt = {
      time: Date.now(),
      venue: v.id,
      id: final.id,
      status: final.status,
      side,
      fill,
      average: final.average ?? null,
      reduceOnly,
    };
    await log(receipt);
    receipts.push(receipt);
    return fill;
  }
  async function qtyAt(v) {
    const rows = await v.client.fetchPositions([v.market.symbol]);
    if(!Array.isArray(rows) || rows.some(p=>p.symbol===v.market.symbol && (p.contracts==null || !Number.isFinite(Number(p.contracts)) || Number(p.contracts)<0)))throw Error("Ambiguous position size");
    return rows
      .filter((p) => p.symbol === v.market.symbol && Number(p.contracts) > 0)
      .map((p) => ({ side: p.side, qty: p.contracts * v.market.contractSize }));
  }
  async function flatten(v, feed, c, target) {
    if (target <= 1e-12) return 0;
    const book = feed.books.get(venueNames[v.id]);
    if (!validBook(book, Date.now(), c.fresh)) return 0;
    for (const p of await qtyAt(v)) {
      if (!["long", "short"].includes(p.side))
        throw Error("Ambiguous position");
      const buy = p.side === "short",
        qty = Math.min(target, p.qty, buy ? book.askSize : book.bidSize);
      return await submit(v, buy ? "buy" : "sell", qty, book, true, () =>
        validBook(book, Date.now(), c.fresh),
      );
    }
    return 0;
  }
  async function end() {
    if (stopped) return;
    stopped = true;
    await journal.close();
    if (!uncertain) await release();
  }
  return {
    venues,
    receipts,
    get busy() {
      return busy;
    },
    get ended() {
      return stopped;
    },
    get uncertain() {
      return uncertain;
    },
    async tick(rows, feed, c, enabled, closing) {
      if (stopped || busy) return;
      busy = true;
      try {
        const now = Date.now();
        if (!riskStop && now - lastRisk >= 2000) {
          lastRisk = now;
          let loss = 0,
            drawdown = 0,
            fxReady = true;
          try {
            for (const v of Object.values(venues)) {
              const bal = await v.client.fetchBalance({ type: "swap" }),
                eq = Number(bal.total?.[v.market.settle]);
              const next = riskSnapshot(
                v.risk,
                eq,
                c.allocation,
                new Date().toISOString().slice(0, 10),
              );
              v.free = Number(bal.free?.[v.market.settle]);
              if (!Number.isFinite(v.free)) throw Error("Missing collateral");
              if (JSON.stringify(next) !== JSON.stringify(v.risk)) {
                const tmp = v.riskPath + "." + randomUUID();
                await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
                await rename(tmp, v.riskPath);
              }
              v.risk = next;
              if (next.loss || next.drawdownPercent) {
                const rate = conversion(
                  v.market.settle,
                  "USDT",
                  feed.fx,
                  Date.now(),
                  c,
                );
                if (!rate) {
                  fxReady = false;
                  continue;
                }
                loss += next.loss * rate.ask;
                drawdown += (next.peak - eq) * rate.ask;
              }
            }
            if (
              loss >= c.loss ||
              drawdown >= (c.allocation * c.drawdown) / 100 ||
              !fxReady
            )
              riskStop = true;
          } catch {
            riskStop = true;
          }
        }
        const current = route && rows.find((r) => r.key === route.key);
        if (route) {
          const unmatched =
            route.mode === "paired" &&
            Math.abs(position - peerPosition) > 1e-10 * Math.max(1, position);
          exiting ||=
            closing ||
            riskStop ||
            unmatched ||
            Date.now() - opened >= c.maxHold ||
            !current ||
            current.net < c.edge / 2;
          if (exiting) {
            const a = venues[route.venue],
              b = route.mode === "paired" ? venues[route.peer] : null;
            const results = await Promise.allSettled([
              flatten(a, feed, c, position),
              ...(b ? [flatten(b, feed, c, peerPosition)] : []),
            ]);
            if (results.some((f) => f.status === "rejected"))
              throw Error("Uncertain close");
            position -= results[0].value;
            if (b) peerPosition -= results[1].value;
            if (position <= 1e-12 && peerPosition <= 1e-12) {
              // The private position endpoint must agree with the final IOC receipts.
              if ((await qtyAt(a)).length || (b && (await qtyAt(b)).length))
                return;
              await log({ flat: true });
              route = null;
              invested = 0;
              exiting = false;
              lastAction = Date.now();
              if (closing || riskStop || unmatched) await end();
            }
            return;
          }
          // Scale down a fading one-sided signal while it is still above the exit floor.
          if (
            route.mode === "lead" &&
            current.net < c.edge &&
            now - lastAction >= c.cool * 1000
          ) {
            const reduced = await flatten(
              venues[route.venue],
              feed,
              c,
              position / 2,
            );
            if (reduced > 0) {
              invested *= 1 - reduced / position;
              position -= reduced;
              lastAction = now;
            }
            return;
          }
          if (route.mode === "paired") return;
        }
        if (closing || riskStop) {
          await end();
          return;
        }
        if (Date.now() - lastAction < c.cool * 1000) return;
        const r = rows.find(
          (r) =>
            (!route || r.key === route.key) &&
            venues[r.venue] &&
            (r.mode !== "paired" || venues[r.peer]) &&
            enabled(r),
        );
        if (!r) return;
        const a = venues[r.venue],
          b = r.mode === "paired" ? venues[r.peer] : null;
        const qa = feed.books.get(r.venue),
          qb = feed.books.get(r.peer);
        const fx = conversion(r.currency, "USDT", feed.fx, Date.now(), c);
        const secondFx =
          b && qb
            ? conversion(qb.currency, "USDT", feed.fx, Date.now(), c)
            : null;
        const collateralA = conversion(
          a.market.settle,
          "USDT",
          feed.fx,
          Date.now(),
          c,
        );
        const collateralB = b
          ? conversion(b.market.settle, "USDT", feed.fx, Date.now(), c)
          : null;
        if (
          !fx ||
          !qa ||
          !qb ||
          !collateralA ||
          (b && (!secondFx || !collateralB)) ||
          a.market.quote !== qa.currency ||
          (b && b.market.quote !== qb.currency)
        )
          return;
        const priceA = (r.sign > 0 ? qa.ask : qa.bid) * fx.ask,
          priceB = b ? qb.bid * secondFx.ask : 0;
        const qty = Math.min(
          c.size / Math.max(priceA, priceB),
          (c.allocation - invested) / (priceA + priceB),
          (a.free * collateralA.bid) / (priceA * 1.02),
          b ? (b.free * collateralB.bid) / (priceB * 1.02) : Infinity,
        );
        if (
          !(qty > 0) ||
          qty > (r.sign > 0 ? qa.askSize : qa.bidSize) ||
          (b && qty > qb.bidSize)
        )
          return;
        const live = () => {
          const at = Date.now();
          if (
            closing ||
            !enabled(r) ||
            feed.books.get(r.venue) !== qa ||
            feed.books.get(r.peer) !== qb ||
            !conversion(r.currency, "USDT", feed.fx, at, c)
          )
            return false;
          const fresh = rankRoutes([...feed.books.values()], feed.fx, at, c);
          const candidate = fresh.find(
            (n) =>
              n.key === r.key &&
              n.net >= c.edge &&
              n.leaderConfirmed &&
              n.depth >= qty * n.entry,
          );
          if (!candidate) return false;
          return (
            candidate.mode === "paired" ||
            c.condition !== "Both reference venues" ||
            fresh.some(
              (n) =>
                n.mode === "lead" &&
                n.venue === r.venue &&
                n.peer !== r.peer &&
                n.sign === r.sign &&
                n.net >= c.edge &&
                n.leaderConfirmed,
            )
          );
        };
        if (!live()) return;
        if (!route) {
          opened = now;
          route = r;
        }
        lastAction = now;
        const fill = await Promise.allSettled([
          submit(a, r.sign > 0 ? "buy" : "sell", qty, qa, false, live),
          ...(b ? [submit(b, "sell", qty, qb, false, live)] : []),
        ]);
        if (fill.some((f) => f.status === "rejected"))
          throw Error("Uncertain entry");
        position += fill[0].value;
        peerPosition += b ? fill[1].value : 0;
        invested += fill[0].value * priceA + (b ? fill[1].value * priceB : 0);
        await log({ position, peerPosition, invested });
        if (!position && !peerPosition) route = null;
      } catch (e) {
        uncertain = true;
        try {
          await log({
            halt: "Unknown order outcome; inspect both venue accounts.",
          });
        } finally {
          await end();
        }
      } finally {
        busy = false;
      }
    },
  };
}
