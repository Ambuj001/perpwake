import test from "node:test";
import assert from "node:assert/strict";
import { createServer, snapshot } from "../src/mcp/tools.js";

await snapshot(async () => ({ at: Date.now(), health: { hl: "ok", lt: "ok" }, reference: {}, rows: [
  { venue: "hl", coin: "ETH", apr: 30, mark: 3000, oiUsd: 5e7 }, { venue: "lt", coin: "ETH", apr: 5 } ] }));
const handle = createServer();

test("speaks MCP: initialize, notifications, tools/list and errors", async () => {
  const init = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.serverInfo.name, "perpwake");
  assert.ok(init.result.capabilities.tools);
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const list = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.ok(list.result.tools.some((t) => t.name === "find_carry_opportunities" && t.inputSchema.type === "object"));
  assert.equal((await handle({ jsonrpc: "2.0", id: 3, method: "nope" })).error.code, -32601);
  assert.equal((await handle({ id: 4 })).error.code, -32600);
});

test("tool calls return structured results and report errors in-band", async () => {
  const ok = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "estimate_carry_trade", arguments: { coin: "ETH", short_venue: "hyperliquid", long_venue: "lighter", size_usd: 1000, days: 7 } } });
  assert.equal(ok.result.isError, false);
  assert.equal(ok.result.structuredContent.spread_apr, 25);
  assert.ok(ok.result.structuredContent.net_usd > 0);
  const bad = await handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "estimate_carry_trade", arguments: { coin: "ETH", short_venue: "hyperliquid", long_venue: "hyperliquid" } } });
  assert.equal(bad.result.isError, true);
});
