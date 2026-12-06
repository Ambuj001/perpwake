// PerpWake remote MCP server (Streamable HTTP, stateless, read-only tools).
// Connect any MCP client to https://perpwake.vercel.app/api/mcp
import { createServer, tools } from "../src/mcp/tools.js";
import { ownerFromKey } from "../src/routes/agent-trade.js";

const handle = createServer();

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({ name: "PerpWake MCP", transport: "streamable-http", endpoint: "/api/mcp",
      tools: tools.map((t) => t.name), help: "POST JSON-RPC 2.0 MCP messages here, or add this URL as a custom connector in your agent." });
  }
  let body = req.body;
  try { if (typeof body === "string") body = JSON.parse(body); }
  catch { return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  const batch = Array.isArray(body);
  const ctx = { owner: ownerFromKey(req.query?.key || (req.headers.authorization || "").replace(/^Bearer /, "")) };
  const replies = (await Promise.all((batch ? body : [body]).map((m) => handle(m, ctx)))).filter(Boolean);
  if (!replies.length) return res.status(202).end();
  return res.status(200).json(batch ? replies : replies[0]);
}
