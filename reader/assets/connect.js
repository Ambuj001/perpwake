// Connect page: copy buttons, config tabs and a live MCP console that calls /api/mcp.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function copy(text, button) {
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
  catch { button.textContent = "Select and copy"; }
  setTimeout(() => { button.textContent = button.dataset.label || "Copy"; }, 1600);
}
document.querySelectorAll("[data-copy]").forEach((b) => { b.dataset.label = b.textContent; b.addEventListener("click", () => copy($(b.dataset.copy).textContent, b)); });
const tabs = [...document.querySelectorAll(".cx-tabs [data-tab]")];
tabs.forEach((t) => t.addEventListener("click", () => {
  tabs.forEach((x) => x.setAttribute("aria-selected", String(x === t)));
  document.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== t.dataset.tab; });
}));
document.querySelector("[data-copy-active]")?.addEventListener("click", (e) => {
  const panel = [...document.querySelectorAll("[data-panel]")].find((p) => !p.hidden);
  e.currentTarget.dataset.label = "Copy config";
  copy(panel.textContent, e.currentTarget);
});

let id = 0;
async function rpc(method, params) {
  const r = await fetch("/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const body = await r.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

function table(rows) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => rows.some((r) => typeof r[c] !== "object" || r[c] === null || Array.isArray(r[c])));
  const cell = (v) => Array.isArray(v) ? v.map((x) => typeof x === "object" ? JSON.stringify(x) : x).join(", ") || "—" : v === null || v === undefined ? "—" : typeof v === "boolean" ? (v ? "yes" : "no") : v;
  return `<div class="cx-table"><table><thead><tr>${cols.map((c) => `<th>${esc(c.replaceAll("_", " "))}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(cell(r[c]))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function render(result) {
  const data = result.structuredContent;
  let html = "";
  if (result.isError) html = `<p class="cx-error">${esc(result.content?.[0]?.text)}</p>`;
  else if (data) {
    const facts = Object.entries(data).filter(([, v]) => v === null || typeof v !== "object");
    if (facts.length) html += `<dl class="cx-facts">${facts.map(([k, v]) => `<div><dt>${esc(k.replaceAll("_", " "))}</dt><dd>${esc(v === null ? "—" : v)}</dd></div>`).join("")}</dl>`;
    for (const [k, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.length && typeof v[0] === "object") html += `<h3>${esc(k.replaceAll("_", " "))}</h3>` + table(v);
      else if (v && typeof v === "object" && !Array.isArray(v)) {
        const inner = Object.entries(v);
        if (inner.every(([, x]) => x === null || typeof x !== "object")) html += `<h3>${esc(k.replaceAll("_", " "))}</h3><dl class="cx-facts">${inner.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b ?? "—")}</dd></div>`).join("")}</dl>`;
      } else if (typeof v === "string" && v.length > 80) html += `<p class="cx-long">${esc(v)}</p>`;
    }
  }
  html += `<details><summary>Raw MCP response</summary><pre>${esc(JSON.stringify(result, null, 2))}</pre></details>`;
  $("mcpResult").innerHTML = html;
}

function form(tool) {
  const props = tool.inputSchema?.properties || {};
  const required = new Set(tool.inputSchema?.required || []);
  const examples = { coin: "ETH", short_venue: "hyperliquid", long_venue: "lighter" };
  $("mcpArgs").innerHTML = `<p><b>${esc(tool.name)}</b> — ${esc(tool.description)}</p><form id="mcpForm">${Object.entries(props).map(([k, s]) => {
    const value = s.default ?? examples[k] ?? "";
    const input = s.enum ? `<select name="${k}">${s.enum.map((o) => `<option${o === value ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`
      : s.type === "boolean" ? `<select name="${k}"><option value="false"${value ? "" : " selected"}>no</option><option value="true"${value ? " selected" : ""}>yes</option></select>`
      : `<input name="${k}" value="${esc(value)}" ${s.type === "number" || s.type === "integer" ? 'inputmode="decimal"' : ""}${required.has(k) ? " required" : ""}>`;
    return `<label>${esc(k.replaceAll("_", " "))}${required.has(k) ? " *" : ""}${input}</label>`;
  }).join("")}<button type="submit">Run ${esc(tool.name)}</button></form>`;
  $("mcpForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const args = {};
    for (const [k, v] of new FormData(e.target)) {
      if (v === "") continue;
      const t = props[k]?.type;
      args[k] = t === "number" || t === "integer" ? Number(v) : t === "boolean" ? v === "true" : v;
    }
    $("mcpResult").innerHTML = '<p class="cx-muted">Calling the MCP server…</p>';
    try { render(await rpc("tools/call", { name: tool.name, arguments: args })); }
    catch (error) { $("mcpResult").innerHTML = `<p class="cx-error">${esc(error.message)}</p>`; }
  });
}

$("mcpConnect").addEventListener("click", async () => {
  $("mcpStatus").textContent = "Connecting…";
  try {
    const t0 = performance.now();
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "perpwake-web", version: "1" } });
    const { tools } = await rpc("tools/list", {});
    $("mcpStatus").textContent = `Connected to ${init.serverInfo.title} · protocol ${init.protocolVersion} · ${tools.length} tools · ${Math.round(performance.now() - t0)} ms`;
    $("mcpTools").innerHTML = tools.map((t, i) => `<button type="button" data-i="${i}"><b>${esc(t.name)}</b><span>${esc(t.description.split(". ")[0])}</span></button>`).join("");
    $("mcpTools").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      $("mcpTools").querySelectorAll("button").forEach((x) => x.removeAttribute("aria-current"));
      b.setAttribute("aria-current", "true");
      form(tools[Number(b.dataset.i)]);
    }));
    $("mcpTools").querySelector('[data-i="1"]')?.click();
  } catch (error) { $("mcpStatus").textContent = "Connection failed: " + error.message; }
});

// Connect straight away so the console is never empty.
$("mcpConnect").click();
