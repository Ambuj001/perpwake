import test from "node:test";
import assert from "node:assert/strict";
import { initial, step } from "../worker/engine.js";
const cfg = {
  allocation: 20,
  size: 100,
  edge: 1,
  fee: 3,
  slip: 1,
  fresh: 500,
  loss: 1,
  drawdown: 50,
  rest: 100,
  cool: 1,
  market: "ANT-USD",
  order: "Limit IOC",
  strategy: "Cross-venue lead",
  direction: "Long and short",
  condition: "Both reference venues",
};
function frame(now, px = 100) {
  return {
    now,
    maker: 0,
    taker: 2.25,
    b: {
      valid: true,
      bid: px,
      ask: px + 0.01,
      bidSize: 5,
      askSize: 5,
      receivedAtMs: now,
      eventUs: now * 1000,
      sequence: now,
    },
  };
}
for (const [limit, reason] of [
  [{ loss: 1 }, "daily loss"],
  [{ loss: 20, drawdown: 2 }, "drawdown"],
])
  test("IOC and " + reason, () => {
    const c = { ...cfg, ...limit },
      s = initial(c);
    assert.equal(step(c, s, { ...frame(10000), side: "BUY" }), "shadow intent");
    assert.equal(step(c, s, frame(10100)), "shadow entry");
    assert.ok(s.pos.qty * s.pos.entry < 20);
    assert.equal(step(c, s, frame(10300, 90)), "risk halt: " + reason);
    assert.equal(step(c, s, frame(10301, 90)), "shadow exit");
    assert.equal(step(c, s, { ...frame(13000), side: "BUY" }), undefined);
    assert.equal(s.pos, null);
    assert.ok(s.cash < 19);
  });
test("maker requires opposing tape strictly through resting limit", () => {
  const c = { ...cfg, order: "Post only" },
    s = initial(c);
  step(c, s, { ...frame(10000), side: "BUY" });
  assert.equal(step(c, s, frame(10100)), "shadow posted");
  assert.equal(
    step(c, s, {
      ...frame(10200),
      trade: { timestamp: 10150000, price: 100, side: "SELL" },
    }),
    undefined,
  );
  assert.equal(
    step(c, s, {
      ...frame(10250),
      trade: { timestamp: 10150000, price: 99, side: "SELL" },
    }),
    "shadow entry",
  );
  assert.equal(step(c, s, frame(13000)), "shadow exit");
});

test("harness mandate permits only the selected side and expires pending orders", () => {
  const c = {
    ...cfg,
    mandate: { provider: "codex", posture: "long", until: 10110 },
  };
  const s = initial(c);
  assert.equal(step(c, s, { ...frame(10000), side: "SELL" }), undefined);
  assert.equal(step(c, s, { ...frame(10000), side: "BUY" }), "shadow intent");
  assert.equal(step(c, s, frame(10111)), "mandate expired");
  assert.equal(s.pending, null);
  assert.equal(step(c, s, { ...frame(12000), side: "BUY" }), undefined);
});
test("hold blocks entries and allows existing positions to exit", () => {
  const c = {
    ...cfg,
    mandate: { provider: "claude", posture: "hold", until: 30000 },
  };
  const s = initial(c);
  assert.equal(step(c, s, { ...frame(10000), side: "BUY" }), undefined);
  c.mandate.posture = "short";
  assert.equal(step(c, s, { ...frame(10000), side: "SELL" }), "shadow intent");
  assert.equal(step(c, s, frame(10100)), "shadow entry");
  c.mandate.posture = "hold";
  assert.equal(step(c, s, frame(13000)), "shadow exit");
});
