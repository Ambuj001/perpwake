// PerpWake Terminal — live testnet trading with the agent, by hand, or via MCP.
const $ = (id) => document.getElementById(id);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const px = (v) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : v >= 1 ? v.toFixed(3) : v.toPrecision(4));
const signed = (v) => (v >= 0 ? "+" : "−") + usd.format(Math.abs(v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const age = (ms) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 90 ? s + "s" : s < 5400 ? Math.round(s / 60) + "m" : (s / 3600).toFixed(1) + "h"; };
const VENUE = { hl: "Hyperliquid", lt: "Lighter", pc: "Pacifica", vr: "Variational" };
const BY = { web: "You", agent: "Agent", mcp: "Your AI" };

let state = null, marks = {}, side = "long", busy = false, pending = new Map(), sparks = new Map(), lastSeq = 0;
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

// ---------- PnL (same maths as the server) ----------
function pnl(t) {
  const fees = state?.fees || { hl: 0.045, lt: 0, pc: 0.04, vr: 0 };
  const hours = Math.max(0, (Date.now() - t.openedAt) / 3600000);
  if (t.kind === "carry") {
    const [s, l] = t.venues || ["hl", "lt"];
    const spread = Number.isFinite(t.apr) ? (t.entryApr + t.apr) / 2 : t.entryApr;
    const funding = t.size * (spread / 100) * (hours / 8760);
    const fee = t.size * ((fees[s] + fees[l]) / 100);
    return { price: 0, funding, fees: fee, total: funding - fee };
  }
  const dir = t.side === "long" ? 1 : -1;
  const mark = marks[t.coin] ?? t.mark ?? t.entry;
  const price = (dir * (mark - t.entry) / t.entry) * t.size;
  const funding = -dir * t.size * ((t.apr || 0) / 100) * (hours / 8760);
  const fee = t.size * (fees.hl / 100);
  return { price, funding, fees: fee, total: price + funding - fee, mark };
}

function openTrades() {
  const list = (state?.trades || []).filter((t) => t.status === "open");
  for (const [id, t] of pending) if (!list.some((x) => x.id === id) && !(state?.trades || []).some((x) => x.id === id)) list.unshift(t);
  return list;
}

// ---------- rendering ----------
function spark(id, value) {
  const s = sparks.get(id) || [];
  s.push(value); if (s.length > 80) s.shift(); sparks.set(id, s);
  if (s.length < 2) return "";
  const min = Math.min(...s), max = Math.max(...s), span = max - min || 1;
  const pts = s.map((v, i) => `${(i / (s.length - 1)) * 80},${22 - ((v - min) / span) * 20}`).join(" ");
  return `<svg viewBox="0 0 80 24" class="tx-spark ${value >= 0 ? "up" : "down"}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}

function renderLive() {
  if (!state) return;
  const open = openTrades();
  let unreal = 0;
  const rows = open.map((t) => {
    const p = pnl(t); unreal += p.total;
    const pct = (p.total / t.size) * 100;
    const market = t.kind === "carry" ? `${esc(t.coin)} <em>pair</em>` : `${esc(t.coin)} <em class="${t.side}">${t.side}</em>`;
    const detail = t.kind === "carry" ? `short ${VENUE[t.venues?.[0]] || ""} · long ${VENUE[t.venues?.[1]] || ""}` : `entry ${px(t.entry)} → ${px(p.mark)}`;
    const tx = t.openTx?.txUrl ? `<a href="${esc(t.openTx.txUrl)}" target="_blank" rel="noopener noreferrer">tx ↗</a>` : '<span class="tx-wait">recording…</span>';
    return `<tr><td><b>${market}</b><small>${detail}</small></td><td class="n">${usd.format(t.size)}</td>
      <td class="n ${p.total >= 0 ? "pos" : "neg"}"><b>${signed(p.total)}</b><small>${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% · funding ${signed(p.funding)}</small></td>
      <td>${spark(t.id, p.total)}</td><td><small>${BY[t.src] || t.src} · ${age(t.openedAt)}</small>${tx}</td>
      <td class="n"><button type="button" class="tx-close" data-close="${esc(t.id)}" ${pending.has(t.id) && !t.openTx ? "disabled" : ""}>Close</button></td></tr>`;
  });
  $("openTrades").innerHTML = rows.length ? `<table class="tx-table"><thead><tr><th>Market</th><th class="n">Size</th><th class="n">PnL</th><th>Trend</th><th>Opened</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table>`
    : `<p class="tx-empty">No open trades. Start the agent or place an order.</p>`;
  $("closeAll").hidden = open.length < 2;
  const equity = state.budget + state.realized + unreal;
  const total = state.realized + unreal;
  $("kEquity").textContent = usd.format(equity);
  $("kPnl").textContent = signed(total);
  $("kPnl").className = total >= 0 ? "pos" : "neg";
  $("kOpen").textContent = open.length + " · " + usd.format(open.reduce((s, t) => s + t.size, 0));
  chartPoint(equity);
  const coin = new FormData($("orderForm")).get("coin");
  if (marks[coin]) $("orderQuote").textContent = `${coin} ${px(marks[coin])} · fee ${usd.format((Number($("orderForm").size.value) || 0) * 0.00045)}`;
}

function renderState() {
  const cfg = state.cfg;
  $("kAgent").textContent = cfg.running ? "Running · " + (cfg.strategy === "carry" ? "carry" : "harvest") : "Stopped";
  $("kAgent").className = cfg.running ? "pos" : "";
  if (state.topicUrl) { $("kTopic").href = state.topicUrl; $("kTopic").hidden = false; }
  const f = $("agentForm");
  if (!f.dataset.touched) for (const k of ["strategy", "size", "maxOpen", "minApr", "tp", "sl"]) f[k].value = cfg[k];
  $("agentBtn").textContent = cfg.running ? "Stop agent" : "Start agent";
  $("agentBtn").classList.toggle("tx-stop", cfg.running);
  const sel = $("orderForm").coin;
  if (!sel.options.length) sel.innerHTML = state.coins.map((c) => `<option>${c}</option>`).join("");
  if (state.mcpUrl) $("mcpUrl").textContent = state.mcpUrl;

  $("ideas").innerHTML = state.ideas.length ? `<ul class="tx-ideas">${state.ideas.map((a, i) => `<li><b>${esc(a.coin)}</b><span>${a.kind === "carry" ? "hedged pair" : esc(a.side)}</span><small>${esc(a.why)}</small><button type="button" data-idea="${i}">Open</button></li>`).join("")}</ul>`
    : `<p class="tx-empty">Nothing clears your rules right now. Lower “Min funding” to see more.</p>`;

  const closed = state.trades.filter((t) => t.status === "closed").slice(0, 12);
  $("closedTrades").innerHTML = closed.length ? `<table class="tx-table"><thead><tr><th>Market</th><th class="n">Size</th><th class="n">PnL</th><th>Why</th><th>Records</th></tr></thead><tbody>${closed.map((t) =>
    `<tr><td><b>${esc(t.coin)} <em class="${t.side || ""}">${t.kind === "carry" ? "pair" : esc(t.side)}</em></b></td><td class="n">${usd.format(t.size)}</td><td class="n ${t.pnl >= 0 ? "pos" : "neg"}"><b>${signed(t.pnl)}</b></td><td><small>${esc(t.reason)} · ${BY[t.closedBy] || ""}</small></td><td>${t.openTx ? `<a href="${esc(t.openTx.txUrl)}" target="_blank" rel="noopener noreferrer">open ↗</a> ` : ""}${t.closeTx ? `<a href="${esc(t.closeTx.txUrl)}" target="_blank" rel="noopener noreferrer">close ↗</a>` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="tx-empty">Closed trades and their realized PnL appear here.</p>`;

  const label = (e) => e.type === "open" ? `Open ${esc(e.coin)} ${e.kind === "carry" ? "pair" : esc(e.side)}` : e.type === "close" ? `Close ${esc(e.coin)} · ${signed(e.pnl ?? 0)}` : e.type === "skip" ? `Skipped ${esc(e.coin)} · ${e.reason === "duplicate" ? "already held" : "over limit"}` : e.running ? `Agent started · ${esc(e.strategy)}` : "Agent stopped";
  $("txFeed").innerHTML = state.events.length ? state.events.slice(0, 25).map((e) => `<li class="${e.sequence > lastSeq && lastSeq ? "new" : ""} t-${e.type}"><span class="tx-dot"></span><b>${label(e)}</b><small>${BY[e.src] || e.src} · ${new Date(Number(String(e.time).split(".")[0]) * 1000).toLocaleTimeString()}</small><a href="${esc(e.txUrl)}" target="_blank" rel="noopener noreferrer">#${e.sequence} ↗</a></li>`).join("")
    : `<li class="tx-empty">Your Hedera transactions appear here.</li>`;
  lastSeq = Math.max(lastSeq, ...state.events.map((e) => e.sequence), 0);
  renderLive();
}

// ---------- chart ----------
let points = [];
function chartPoint(equity) {
  const now = Date.now();
  if (!points.length || now - points[points.length - 1].t > 4000) { points.push({ t: now, v: equity }); if (points.length > 900) points.shift(); store.set("pw.eq." + state.owner, points); }
  else points[points.length - 1].v = equity;
  drawChart();
}
function drawChart() {
  const c = $("equityChart"), ctx = c.getContext("2d");
  const w = c.clientWidth, h = c.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
  if (!w) return;
  c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const css = getComputedStyle(document.documentElement);
  const up = css.getPropertyValue("--violet").trim() || "#5df22c", down = css.getPropertyValue("--danger").trim() || "#ff6b5b", line = css.getPropertyValue("--line").trim(), muted = css.getPropertyValue("--muted").trim();
  const base = state.budget;
  const vals = points.map((p) => p.v).concat(base);
  let min = Math.min(...vals), max = Math.max(...vals);
  const pad = Math.max((max - min) * 0.15, 1); min -= pad; max += pad;
  const y = (v) => h - 18 - ((v - min) / (max - min)) * (h - 30);
  ctx.strokeStyle = line; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, y(base)); ctx.lineTo(w, y(base)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = muted; ctx.font = "11px JB Mono, monospace"; ctx.fillText(usd.format(base), 6, y(base) - 4);
  if (points.length < 2) { ctx.textAlign = "center"; ctx.fillText("Collecting live prices…", w / 2, h / 2 + 22); ctx.textAlign = "left"; return; }
  const t0 = points[0].t, t1 = points[points.length - 1].t, x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * (w - 70);
  const last = points[points.length - 1].v, color = last >= base ? up : down;
  const grad = ctx.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, color + "55"); grad.addColorStop(1, color + "00");
  ctx.beginPath(); points.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.v)) : ctx.moveTo(x(p.t), y(p.v))));
  ctx.lineTo(x(t1), h); ctx.lineTo(0, h); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); points.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.v)) : ctx.moveTo(x(p.t), y(p.v)))); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x(t1), y(last), 4, 0, 7); ctx.fill();
  ctx.fillText(usd.format(last), Math.min(x(t1) + 8, w - 66), y(last) + 4);
  $("chartLabel").textContent = `${signed(last - base)} since start`;
}

// ---------- data ----------
async function api(body) {
  const r = await fetch("/api/agent/trade", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { showGate(); throw new Error(data.error || "Sign in"); }
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}
function showGate() { $("txLoading").hidden = true; $("txApp").hidden = true; $("txGate").hidden = false; }
async function load() {
  try {
    const next = await api();
    for (const t of next.trades) if (pending.has(t.id) && t.openTx) pending.delete(t.id);
    if (!state) { points = store.get("pw.eq." + next.owner, []); }
    state = next;
    $("txLoading").hidden = true; $("txGate").hidden = true; $("txApp").hidden = false;
    renderState();
  } catch (e) { if (!state && $("txGate").hidden) $("txLoading").textContent = "Could not load your Terminal: " + e.message + ". Retrying…"; }
}
async function prices() {
  try {
    const r = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "allMids" }) });
    const m = await r.json();
    for (const [k, v] of Object.entries(m)) marks[k] = Number(v);
    renderLive();
  } catch {}
}
const txLink = (r) => r?.hashscanUrl ? ` <a href="${esc(r.hashscanUrl)}" target="_blank" rel="noopener noreferrer">View on HashScan ↗</a>` : "";

// ---------- actions ----------
$("orderForm").addEventListener("submit", async (e) => {
  e.preventDefault(); if (busy) return; busy = true;
  const f = e.currentTarget; $("orderBtn").disabled = true; $("orderNote").textContent = "Recording on Hedera…";
  try {
    const r = await api({ action: "open", coin: f.coin.value, side, size: Number(f.size.value) });
    pending.set(r.trade.id, { ...r.trade, apr: r.trade.entryApr });
    $("orderNote").innerHTML = `Opened ${esc(r.trade.coin)} ${side} at ${px(r.trade.entry)}.` + txLink(r.receipt);
    renderLive(); setTimeout(load, 5000);
  } catch (err) { $("orderNote").textContent = err.message; }
  finally { busy = false; $("orderBtn").disabled = false; }
});
document.querySelectorAll(".tx-seg [data-side]").forEach((b) => b.addEventListener("click", () => {
  side = b.dataset.side; document.querySelectorAll(".tx-seg [data-side]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  $("orderBtn").textContent = `Place testnet ${side}`; $("orderBtn").className = "tx-btn " + (side === "long" ? "tx-long" : "tx-short");
}));
$("agentForm").addEventListener("input", (e) => { e.currentTarget.dataset.touched = "1"; });
$("agentForm").addEventListener("submit", async (e) => {
  e.preventDefault(); const f = e.currentTarget; const running = !state.cfg.running;
  $("agentBtn").disabled = true; $("agentNote").textContent = running ? "Starting agent and recording on Hedera…" : "Stopping…";
  try {
    const r = await api({ action: "config", running, strategy: f.strategy.value, size: f.size.value, maxOpen: f.maxOpen.value, minApr: f.minApr.value, tp: f.tp.value, sl: f.sl.value });
    state.cfg = r.cfg; delete f.dataset.touched;
    const opened = (r.firstTick?.actions || []).filter((a) => a.type === "open" && a.trade);
    for (const a of opened) pending.set(a.trade.id, { ...a.trade, apr: a.trade.entryApr });
    $("agentNote").innerHTML = (running ? `Agent running. ${opened.length ? "Opened " + opened.map((a) => a.trade.coin).join(", ") + "." : "Waiting for a trade that fits your rules."}` : "Agent stopped. Open trades stay open.") + txLink(r.receipt);
    renderState(); setTimeout(load, 5000);
  } catch (err) { $("agentNote").textContent = err.message; }
  finally { $("agentBtn").disabled = false; }
});
document.addEventListener("click", async (e) => {
  const close = e.target.closest("[data-close]");
  if (close) {
    close.disabled = true; close.textContent = "Closing…";
    try { const r = await api({ action: "close", id: close.dataset.close });
      $("orderNote").innerHTML = `Closed ${esc(r.coin)} · ${signed(r.pnl)}.` + txLink(r.receipt);
      state.trades = state.trades.map((t) => (t.id === r.id ? { ...t, status: "closed", pnl: r.pnl, reason: r.reason, closedBy: "web" } : t)); pending.delete(r.id);
      state.realized += r.pnl; renderState(); setTimeout(load, 5000);
    } catch (err) { close.textContent = "Retry"; close.disabled = false; $("orderNote").textContent = err.message; }
  }
  const idea = e.target.closest("[data-idea]");
  if (idea) {
    const a = state.ideas[Number(idea.dataset.idea)]; idea.disabled = true;
    try { const r = await api({ action: "open", coin: a.coin, side: a.side, kind: a.kind, size: state.cfg.size });
      pending.set(r.trade.id, { ...r.trade, apr: r.trade.entryApr }); $("orderNote").innerHTML = `Opened ${esc(a.coin)}.` + txLink(r.receipt); renderLive(); setTimeout(load, 5000);
    } catch (err) { $("orderNote").textContent = err.message; idea.disabled = false; }
  }
  const min = e.target.closest(".tx-min");
  if (min) { const card = min.closest(".tx-card"); card.classList.toggle("is-min"); min.textContent = card.classList.contains("is-min") ? "+" : "–";
    const m = store.get("pw.min", {}); m[card.dataset.card] = card.classList.contains("is-min"); store.set("pw.min", m); if (card.dataset.card === "chart") drawChart(); }
});
$("closeAll").addEventListener("click", async () => {
  $("closeAll").disabled = true;
  try { const r = await api({ action: "close-all" }); $("orderNote").textContent = `Closed ${r.closed.filter((x) => !x.error).length} trades.`; setTimeout(load, 5000); }
  catch (err) { $("orderNote").textContent = err.message; } finally { $("closeAll").disabled = false; }
});
$("mcpCopy").addEventListener("click", async () => { try { await navigator.clipboard.writeText($("mcpUrl").textContent); $("mcpCopy").textContent = "Copied"; } catch { $("mcpCopy").textContent = "Select it"; } setTimeout(() => ($("mcpCopy").textContent = "Copy"), 1500); });
$("txSignIn").addEventListener("click", () => { try { sessionStorage.setItem("pw.return", "./app.html"); } catch {} });
for (const [k, v] of Object.entries(store.get("pw.min", {}))) if (v) { const card = document.querySelector(`[data-card="${k}"]`); if (card) { card.classList.add("is-min"); card.querySelector(".tx-min").textContent = "+"; } }
addEventListener("resize", () => state && drawChart());

load();
prices();
setInterval(() => { if (!document.hidden) prices(); }, 3000);
setInterval(() => { if (!document.hidden) load(); }, 10000);
// While the page is open, a running agent checks the market every minute (the cron covers closed tabs).
setInterval(async () => { if (!document.hidden && state?.cfg.running) { try { const r = await api({ action: "tick" }); if (r.ran) setTimeout(load, 5000); } catch {} } }, 60000);
