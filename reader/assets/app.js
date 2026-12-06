// PerpWake Terminal — live testnet trading with the agent, by hand, or via MCP.
const $ = (id) => document.getElementById(id);
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const px = (v) => (v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 1 }) : v >= 1 ? v.toFixed(3) : v.toPrecision(4));
const signed = (v) => (v >= 0 ? "+" : "−") + usd.format(Math.abs(v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const age = (ms) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 90 ? s + "s" : s < 5400 ? Math.round(s / 60) + "m" : (s / 3600).toFixed(1) + "h"; };
const VENUE = { hl: "Hyperliquid", lt: "Lighter", pc: "Pacifica", vr: "Variational" };
const BY = { web: "You", agent: "Agent", mcp: "Your AI", system: "PerpWake" };
const STRAT = { carry: "Two-Sided Funding", harvest: "One-Sided Funding" };
const RULES = { carry: "Same size short + long on two exchanges · price moves cancel · exits when the funding gap closes",
  harvest: "One exchange, side that receives funding · locks profit once a trade is up 0.2% · sizes by signal" };
const WHY = { "grab-profit": "profit grabbed", protect: "protected", "take-profit": "take profit", "stop-loss": "stop loss", "funding-faded": "funding faded", "spread-faded": "spread faded",
  "close-all": "close all", manual: "manual", "ai-agent": "your AI", stopped: "agent stopped", "loss-limit": "loss limit" };
const dur = (min) => (min < 60 ? Math.max(1, Math.round(min)) + "m" : (min / 60).toFixed(1) + "h");
const when = (ms) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const pct2 = (v) => (v >= 0 ? "+" : "") + Number(v).toFixed(2) + "%";

let state = null, marks = {}, side = "long", busy = false, pending = new Map(), sparks = new Map(), lastSeq = 0, peaks = new Map(), awaitReceipt = 0;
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

// Funding the trade earns (+) or pays (−) per day at the current rate.
const perDay = (t) => { const apr = Number.isFinite(t.apr) ? t.apr : t.entryApr || 0; return t.kind === "carry" ? (t.size * apr) / 36500 : ((t.side === "long" ? 1 : -1) * -t.size * apr) / 36500; };
const sideFee = (t) => { const fees = state?.fees || { hl: 0.045, lt: 0 }; return t.kind === "carry" ? t.size * (((fees[t.venues?.[0]] ?? 0) + (fees[t.venues?.[1]] ?? 0)) / 100) : t.size * (fees.hl / 100); };
function track(t, p) {
  const net = ((p.total - sideFee(t)) / t.size) * 100;
  const peak = Math.max(net, peaks.get(t.id) ?? -Infinity, t.peak ?? -Infinity);
  peaks.set(t.id, peak);
  return { net, peak };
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
    const { peak } = track(t, p);
    const armed = t.src === "agent" && peak >= (state.grab?.arm ?? 0.2);
    const market = t.kind === "carry" ? `${esc(t.coin)} <em>2-sided</em>` : `${esc(t.coin)} <em class="${t.side}">${t.side}</em>`;
    const detail = t.kind === "carry" ? `short ${VENUE[t.venues?.[0]] || ""} · long ${VENUE[t.venues?.[1]] || ""} · gap ${Number(t.entryApr).toFixed(1)}% → ${Number.isFinite(t.apr) ? t.apr.toFixed(1) : "–"}%/yr` : `entry ${px(t.entry)} → ${px(p.mark)}`;
    const tx = t.openTx?.txUrl ? `<a href="${esc(t.openTx.txUrl)}" target="_blank" rel="noopener noreferrer">tx ↗</a>` : '<span class="tx-wait">recording…</span>';
    return `<tr><td><b>${market}</b><small>${detail}</small></td><td class="n">${usd.format(t.size)}</td>
      <td class="n ${p.total >= 0 ? "pos" : "neg"}"><b>${signed(p.total)}</b><small>${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% · funding ${signed(p.funding)} · ${signed(perDay(t))}/day</small>${armed ? `<small class="tx-trail">profit lock on · best ${pct2(peak)}</small>` : ""}</td>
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
  $("kAgent").textContent = cfg.running ? "Running · " + (cfg.strategy === "carry" ? "2-sided" : "1-sided") : "Stopped";
  $("kAgent").className = cfg.running ? "pos" : "";
  if (state.topicUrl) { $("kTopic").href = state.topicUrl; $("kTopic").hidden = false; }
  const f = $("agentForm");
  if (!f.dataset.touched) for (const k of ["strategy", "size", "maxOpen", "minApr", "tp", "sl", "maxLoss"]) f[k].value = cfg[k] ?? (k === "maxLoss" ? 150 : "");
  $("agentBtn").textContent = cfg.running ? "Stop & close trades" : "Start agent";
  $("agentBtn").classList.toggle("tx-stop", cfg.running);
  $("pauseBtn").hidden = !cfg.running;
  showRules();
  const sel = $("orderForm").coin;
  if (!sel.options.length) sel.innerHTML = state.coins.map((c) => `<option>${c}</option>`).join("");
  if (state.mcpUrl) $("mcpUrl").textContent = state.mcpUrl;

  renderIdeas();
  renderRest();
}
function currentIdeas() { const k = $("agentForm").strategy.value; return state.ideasBy?.[k] || state.ideas || []; }
function renderIdeas() {
  const ideas = currentIdeas();
  const full = state.slotsFull ? `<p class="tx-note">All ${state.cfg.maxOpen} slots are in use: the agent opens these when a trade closes.</p>` : "";
  $("ideas").innerHTML = ideas.length ? full + `<ul class="tx-ideas">${ideas.map((a, i) => `<li><b>${esc(a.coin)}</b><span>${a.kind === "carry" ? "2-sided" : esc(a.side)}</span><small>${esc(a.why)}${a.size ? ` · ${usd.format(a.size)} · ~${usd.format((a.size * Math.abs(a.apr)) / 36500)}/day` : ""}</small><button type="button" data-idea="${i}">Open</button></li>`).join("")}</ul>`
    : `<p class="tx-empty">Nothing clears your rules right now. Lower “Min funding” to see more.</p>`;
}
function renderRest() {

  const closed = state.trades.filter((t) => t.status === "closed").slice(0, 30);
  $("closedTrades").innerHTML = closed.length ? `<table class="tx-table"><thead><tr><th>Market</th><th class="n">Size</th><th class="n">PnL</th><th>Why</th><th>Records</th></tr></thead><tbody>${closed.map((t) =>
    `<tr><td><b>${esc(t.coin)} <em class="${t.side || ""}">${t.kind === "carry" ? "2-sided" : esc(t.side)}</em></b><small>${BY[t.src] || ""}${t.sid ? " · session #" + t.sid : ""}</small></td><td class="n">${usd.format(t.size)}</td><td class="n ${t.pnl >= 0 ? "pos" : "neg"}"><b>${signed(t.pnl)}</b></td><td><small>${esc(WHY[t.reason] || t.reason)} · ${BY[t.closedBy] || ""}</small></td><td>${t.openTx ? `<a href="${esc(t.openTx.txUrl)}" target="_blank" rel="noopener noreferrer">open ↗</a> ` : ""}${t.closeTx ? `<a href="${esc(t.closeTx.txUrl)}" target="_blank" rel="noopener noreferrer">close ↗</a>` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="tx-empty">Closed trades and their realized PnL appear here.</p>`;

  const label = (e) => e.type === "open" ? `Open ${esc(e.coin)} ${e.kind === "carry" ? "pair" : esc(e.side)}`
    : e.type === "close" ? `Close ${esc(e.coin)} · ${signed(e.pnl ?? 0)}${e.reason === "grab-profit" || e.reason === "protect" ? " · " + WHY[e.reason] : ""}`
    : e.type === "skip" ? `Skipped ${esc(e.coin)} · ${e.reason === "duplicate" ? "already held" : "over limit"}`
    : e.type === "rcpt" ? `Receipt · ${STRAT[e.strategy] || ""} session · ${signed(e.pnl ?? 0)}`
    : e.running ? `Agent started · ${STRAT[e.strategy] || esc(e.strategy)}` : e.reason === "loss-limit" ? "Agent stopped · loss limit hit" : "Agent stopped";
  $("txFeed").innerHTML = state.events.length ? state.events.slice(0, 25).map((e) => `<li class="${e.sequence > lastSeq && lastSeq ? "new" : ""} t-${e.type}"><span class="tx-dot"></span><b>${label(e)}</b><small>${BY[e.src] || e.src} · ${new Date(Number(String(e.time).split(".")[0]) * 1000).toLocaleTimeString()}</small><a href="${esc(e.txUrl)}" target="_blank" rel="noopener noreferrer">#${e.sequence} ↗</a></li>`).join("")
    : `<li class="tx-empty">Your Hedera transactions appear here.</li>`;
  lastSeq = Math.max(lastSeq, ...state.events.map((e) => e.sequence), 0);
  renderSessions();
  renderLive();
}

// ---------- sessions & receipts ----------
const chip = (s) => s.status === "running" ? '<span class="tx-st live">Live</span>' : s.status === "closing" ? `<span class="tx-st">Closing · ${s.open} open</span>`
  : s.receipt && !s.receipt.pending ? '<span class="tx-st ok">Receipt ✓</span>' : '<span class="tx-st">Recording…</span>';
function renderSessions() {
  const list = state.sessions || [];
  $("agentTotals").innerHTML = ["carry", "harvest"].map((k) => {
    const xs = list.filter((s) => s.strategy === k), sum = xs.reduce((a, s) => a + s.total, 0), closed = xs.reduce((a, s) => a + s.closed, 0), wins = xs.reduce((a, s) => a + s.wins, 0);
    return `<div><span>${STRAT[k]} agent</span><strong class="${sum >= 0 ? "pos" : "neg"}">${signed(sum)}</strong><small>${xs.length} session${xs.length === 1 ? "" : "s"} · ${xs.reduce((a, s) => a + s.trades, 0)} trades${closed ? " · win " + Math.round((wins / closed) * 100) + "%" : ""}</small></div>`;
  }).join("");
  $("sessions").innerHTML = list.length ? `<table class="tx-table tx-sessions"><thead><tr><th>Session</th><th>Started</th><th class="n">Trades</th><th class="n">Win rate</th><th class="n">PnL</th><th></th></tr></thead><tbody>${list.map((s) =>
    `<tr><td><b>${STRAT[s.strategy]}</b><small>#${s.sid} · ${dur(s.durationMin)}</small></td><td><small>${when(s.from)}</small></td><td class="n">${s.trades}<small>${s.wins}W · ${s.losses}L</small></td>
      <td class="n">${s.winRate != null ? s.winRate + "%" : "–"}</td><td class="n ${s.total >= 0 ? "pos" : "neg"}"><b>${signed(s.total)}</b><small>${pct2(s.returnPct)}</small></td>
      <td class="n">${chip(s)}<button type="button" class="tx-close" data-session="${s.sid}">View</button></td></tr>`).join("")}</tbody></table>`
    : `<p class="tx-empty">Start the agent to begin a session. Stop it and close its trades to get a receipt on Hedera.</p>`;
  // A new receipt: open it if this tab just stopped the agent, otherwise show a toast.
  const key = "pw.rc." + state.owner, seen = new Set(store.get(key, []));
  const fresh = list.filter((s) => s.receipt && !seen.has(s.sid) && Date.now() - (s.endAt || 0) < 30 * 60000);
  if (fresh.length) {
    if (Date.now() < awaitReceipt) { openReceipt(fresh[0].sid); awaitReceipt = 0; }
    else { $("rcptToastText").textContent = fresh.length > 1 ? `${fresh.length} session receipts recorded on Hedera` : `Receipt recorded on Hedera · ${STRAT[fresh[0].strategy]} · ${signed(fresh[0].total)}`; $("rcptToastView").dataset.session = fresh[0].sid; $("rcptToast").hidden = false; }
  }
  store.set(key, list.filter((s) => s.receipt).map((s) => s.sid));
  if (!$("rcptModal").hidden && $("rcptModal").dataset.sid) openReceipt($("rcptModal").dataset.sid, true);
}
function openReceipt(sid, refresh) {
  const s = (state.sessions || []).find((x) => x.sid === Number(sid));
  if (!s) return;
  const L = (u, t) => (u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t} ↗</a>` : "");
  const cell = (k, v, cls = "") => `<div><span>${k}</span><b class="${cls}">${v}</b></div>`;
  const c = s.cfg || {};
  const title = s.status === "complete" ? "Session receipt" : s.status === "closing" ? "Session · closing" : "Session · live";
  const why = { stopped: "stopped", "loss-limit": "loss limit hit", switched: "strategy switched" }[s.stopWhy];
  const rows = s.tradeList.map((t) => `<tr><td><b>${esc(t.coin)} <em class="${t.side || ""}">${t.kind === "carry" ? "2-sided" : esc(t.side)}</em></b></td><td class="n">${usd.format(t.size)}</td>
    <td><small>${px(t.entry)} → ${t.exit ? px(t.exit) : "–"}</small></td><td class="n ${t.pnl >= 0 ? "pos" : "neg"}"><b>${signed(t.pnl)}</b></td>
    <td><small>${t.status === "open" ? "open" : esc(WHY[t.reason] || t.reason || "")}</small></td><td>${L(t.openTx, "open")} ${L(t.closeTx, "close")}</td></tr>`).join("");
  $("rcptBody").innerHTML = `
    <div class="rc-head"><div><p class="rc-kicker">${STRAT[s.strategy]} agent · session #${s.sid}</p><h2 id="rcptTitle">${title}</h2>
      <p class="rc-when">${when(s.from)} → ${s.endAt ? when(s.endAt) : s.to ? when(s.to) + " (closing)" : "now"} · ${dur(s.durationMin)}${why ? " · " + why : ""}</p></div>
      <button type="button" class="tx-x" data-rc-close aria-label="Close">×</button></div>
    <div class="rc-hero ${s.total >= 0 ? "pos" : "neg"}"><span>Net PnL</span><strong>${signed(s.total)}</strong><small>${pct2(s.returnPct)} on ${usd.format(state.budget)} · ${s.status === "complete" ? "all realized" : "includes " + signed(s.unrealized) + " still open"}</small></div>
    <div class="rc-grid">${cell("Trades", s.trades)}${cell("Win rate", s.winRate != null ? s.winRate + "%" : "–")}${cell("Wins / losses", s.wins + " / " + s.losses)}${cell("Volume", usd.format(s.volume))}${cell("Avg hold", s.avgHoldMin != null ? dur(s.avgHoldMin) : "–")}
      ${cell("Funding earned", signed(s.funding), s.funding >= 0 ? "pos" : "neg")}${cell("Price PnL", signed(s.price), s.price >= 0 ? "pos" : "neg")}${cell("Fees paid", "−" + usd.format(s.fees))}${cell("Best trade", s.best ? `${esc(s.best.coin)} ${signed(s.best.pnl)}` : "–", s.best ? (s.best.pnl >= 0 ? "pos" : "neg") : "")}${cell("Worst trade", s.worst ? `${esc(s.worst.coin)} ${signed(s.worst.pnl)}` : "–", s.worst ? (s.worst.pnl >= 0 ? "pos" : "neg") : "")}</div>
    <p class="rc-set">Rules: ${usd.format(c.size)} base size · max ${c.maxOpen} open · min funding ${c.minApr}%/yr · take profit ${c.tp}% · stop loss ${c.sl}% · loss limit ${usd.format(c.maxLoss ?? 150)} · started by ${BY[s.startedBy] || s.startedBy}${s.stoppedBy ? ", stopped by " + (BY[s.stoppedBy] || s.stoppedBy) : ""}</p>
    ${rows ? `<div class="rc-scroll"><table class="tx-table"><thead><tr><th>Trade</th><th class="n">Size</th><th>Entry → exit</th><th class="n">PnL</th><th>Why</th><th>Hedera</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="tx-empty">The agent did not trade in this session.</p>'}
    <div class="rc-proof"><b>Hedera testnet</b>${L(s.startTx?.txUrl, "Start")}${L(s.stopTx?.txUrl, "Stop")}${s.receipt?.txUrl ? L(s.receipt.txUrl, s.receipt.pending ? "Receipt (confirming)" : "Receipt #" + s.receipt.sequence)
      : `<span class="tx-wait">${s.status === "complete" ? "Recording receipt…" : "The receipt is recorded when the agent is stopped and its trades are closed."}</span>`}${L(state.topicUrl, "All records")}</div>
    <div class="rc-foot"><button type="button" class="tx-btn" data-rc-print>Print / save PDF</button><button type="button" class="tx-btn tx-ghost" data-rc-close>Close</button></div>`;
  $("rcptModal").dataset.sid = s.sid;
  if (!refresh) { $("rcptModal").hidden = false; $("rcptToast").hidden = true; $("rcptModal").querySelector("[data-rc-close]").focus(); }
}
function showRules() {
  const f = $("agentForm"), k = f.strategy.value || state?.cfg.strategy || "carry";
  $("agentRules").textContent = `${RULES[k] || ""} · stops itself at −${usd.format(Number(f.maxLoss.value) || state?.cfg.maxLoss || 150)}`;
  // Advisor: a losing one-sided session while a strong hedged gap exists → suggest switching.
  const live = (state?.sessions || []).find((s) => s.status === "running"), best = state?.ideasBy?.carry?.[0];
  const tip = k === "harvest" && best && (!live || live.total < 0)
    ? `Tip: Two-Sided Funding removes price risk. Best gap now: ${best.coin} ${Math.abs(best.apr).toFixed(0)}%/yr (${best.why.split(" · gap")[0]}).` : "";
  $("agentTip").textContent = tip; $("agentTip").hidden = !tip;
}
function closeReceipt() { $("rcptModal").hidden = true; delete $("rcptModal").dataset.sid; }

// ---------- chart ----------
let points = [];
function chartPoint(equity) {
  const now = Date.now();
  if (!points.length || now - points[points.length - 1].t > 4000) { points.push({ t: now, v: equity }); if (points.length > 900) points.shift(); store.set("pw.eq." + state.owner, points); }
  else points[points.length - 1].v = equity;
  drawChart();
}
// The browser only samples equity while the Terminal is open. A closed-tab gap is squeezed into a short
// dotted break (instead of a long fake straight line), with dots where trades closed while away (from Hedera).
const GAP_MS = 60000, GAP_PX = 26;
function chartSeries() {
  if (points.length >= 2) return points;
  // New device or cleared storage: seed from realized PnL recorded on Hedera.
  let eq = state.budget;
  const hist = state.trades.filter((t) => t.status === "closed" && t.closedAt).sort((a, b) => a.closedAt - b.closedAt)
    .map((t) => ({ t: t.closedAt, v: (eq += t.pnl ?? 0) }));
  return hist.length ? [{ t: hist[0].t - 2 * GAP_MS, v: state.budget }, ...hist, ...points] : points;
}
function drawChart() {
  const c = $("equityChart"), ctx = c.getContext("2d");
  const w = c.clientWidth, h = c.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
  if (!w) return;
  c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const css = getComputedStyle(document.documentElement);
  const up = css.getPropertyValue("--violet").trim() || "#5df22c", down = css.getPropertyValue("--danger").trim() || "#ff6b5b", line = css.getPropertyValue("--line").trim(), muted = css.getPropertyValue("--muted").trim();
  const base = state.budget, pts = chartSeries();
  const vals = pts.map((p) => p.v).concat(base);
  let min = Math.min(...vals), max = Math.max(...vals);
  const pad = Math.max((max - min) * 0.15, 1); min -= pad; max += pad;
  const y = (v) => h - 18 - ((v - min) / (max - min)) * (h - 30);
  ctx.strokeStyle = line; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, y(base)); ctx.lineTo(w, y(base)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = muted; ctx.font = "11px JB Mono, monospace"; ctx.fillText(usd.format(base), 6, y(base) - 4);
  if (pts.length < 2) { ctx.textAlign = "center"; ctx.fillText("Collecting live prices…", w / 2, h / 2 + 22); ctx.textAlign = "left"; $("chartLabel").textContent = ""; return; }
  // Split into live runs; gaps get a fixed width so live time fills the chart.
  const runs = [[pts[0]]];
  for (let i = 1; i < pts.length; i++) (pts[i].t - pts[i - 1].t > GAP_MS ? runs.push([pts[i]]) : runs[runs.length - 1].push(pts[i]));
  const liveMs = runs.reduce((s, r) => s + Math.max(r[r.length - 1].t - r[0].t, 4000), 0);
  const scale = Math.max(0, w - 70 - (runs.length - 1) * GAP_PX) / liveMs;
  let cursor = 0;
  const placed = runs.map((r) => { const t0 = r[0].t, xs = r.map((p) => ({ x: cursor + (p.t - t0) * scale, y: y(p.v), t: p.t })); cursor += Math.max(r[r.length - 1].t - t0, 4000) * scale + GAP_PX; return xs; });
  const lastPt = pts[pts.length - 1], color = lastPt.v >= base ? up : down;
  const grad = ctx.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, color + "55"); grad.addColorStop(1, color + "00");
  for (const xs of placed) {
    if (xs.length > 1) {
      ctx.beginPath(); xs.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.lineTo(xs[xs.length - 1].x, h); ctx.lineTo(xs[0].x, h); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
      ctx.beginPath(); xs.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    } else { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(xs[0].x, xs[0].y, 2.5, 0, 7); ctx.fill(); }
  }
  // Breaks: dotted connector + a dot per trade closed while the tab was shut.
  const closes = state.trades.filter((t) => t.status === "closed" && t.closedAt);
  ctx.lineWidth = 1.5;
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1][placed[i - 1].length - 1], b = placed[i][0];
    ctx.strokeStyle = muted; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
    const inGap = closes.filter((t) => t.closedAt > a.t && t.closedAt < b.t);
    inGap.forEach((t, k) => { const f = (k + 1) / (inGap.length + 1), px = a.x + (b.x - a.x) * f, py = a.y + (b.y - a.y) * f;
      ctx.fillStyle = (t.pnl ?? 0) >= 0 ? up : down; ctx.beginPath(); ctx.arc(px, py, 3, 0, 7); ctx.fill(); });
  }
  const end = placed[placed.length - 1][placed[placed.length - 1].length - 1];
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(end.x, end.y, 4, 0, 7); ctx.fill();
  ctx.fillText(usd.format(lastPt.v), Math.min(end.x + 8, w - 66), end.y + 4);
  const breaks = placed.length - 1;
  $("chartLabel").textContent = points.length < 2 ? `${signed(lastPt.v - base)} realized · rebuilt from Hedera trade history`
    : `${signed(lastPt.v - base)} since start${breaks ? ` · ${breaks} offline break${breaks > 1 ? "s" : ""}` : ""}`;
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
$("agentForm").addEventListener("input", (e) => { e.currentTarget.dataset.touched = "1"; showRules(); if (state) renderIdeas(); });
async function setAgent(running, closeTrades) {
  const f = $("agentForm");
  $("agentBtn").disabled = true; $("pauseBtn").disabled = true;
  $("agentNote").textContent = running ? "Starting agent and recording on Hedera…" : closeTrades ? "Stopping and closing the agent's trades…" : "Pausing…";
  try {
    const r = await api({ action: "config", running, closeTrades, strategy: f.strategy.value, size: f.size.value, maxOpen: f.maxOpen.value, minApr: f.minApr.value, tp: f.tp.value, sl: f.sl.value, maxLoss: f.maxLoss.value });
    state.cfg = r.cfg; delete f.dataset.touched;
    const opened = (r.firstTick?.actions || []).filter((a) => a.type === "open" && a.trade);
    for (const a of opened) pending.set(a.trade.id, { ...a.trade, apr: a.trade.entryApr });
    const closed = (r.closed || []).filter((c) => !c.error);
    for (const c of closed) state.trades = state.trades.map((t) => (t.id === c.id ? { ...t, status: "closed", pnl: c.pnl, reason: c.reason, closedBy: "web" } : t));
    if (closeTrades) awaitReceipt = Date.now() + 120000;
    $("agentNote").innerHTML = (running ? `Agent running. ${opened.length ? "Opened " + opened.map((a) => `${a.trade.coin} (${usd.format(a.trade.size)})`).join(", ") + "." : "Watching for a trade that fits your rules."}`
      : closeTrades ? `Agent stopped${closed.length ? `, closed ${closed.length} trade${closed.length > 1 ? "s" : ""} (${signed(closed.reduce((a, c) => a + c.pnl, 0))})` : ""}. Your session receipt is being recorded on Hedera…` : "Agent paused. Its trades stay open.") + txLink(r.receipt);
    renderState(); setTimeout(load, 4000); setTimeout(load, 9000);
  } catch (err) { $("agentNote").textContent = err.message; }
  finally { $("agentBtn").disabled = false; $("pauseBtn").disabled = false; }
}
$("agentForm").addEventListener("submit", (e) => { e.preventDefault(); setAgent(!state.cfg.running, state.cfg.running); });
$("pauseBtn").addEventListener("click", () => setAgent(false, false));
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
    const a = currentIdeas()[Number(idea.dataset.idea)]; idea.disabled = true;
    try { const r = await api({ action: "open", coin: a.coin, side: a.side, kind: a.kind, size: state.cfg.size });
      pending.set(r.trade.id, { ...r.trade, apr: r.trade.entryApr }); $("orderNote").innerHTML = `Opened ${esc(a.coin)}.` + txLink(r.receipt); renderLive(); setTimeout(load, 5000);
    } catch (err) { $("orderNote").textContent = err.message; idea.disabled = false; }
  }
  const view = e.target.closest("[data-session]");
  if (view) openReceipt(view.dataset.session);
  if (e.target.closest("[data-rc-close]") || e.target === $("rcptModal")) closeReceipt();
  if (e.target.closest("[data-rc-print]")) { document.body.classList.add("rc-printing"); print(); document.body.classList.remove("rc-printing"); }
  if (e.target.closest("#rcptToastX")) $("rcptToast").hidden = true;
  const tab = e.target.closest("[data-tab]");
  if (tab) { document.querySelectorAll("#history [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b === tab))); $("sessionsPane").hidden = tab.dataset.tab !== "sessions"; $("closedPane").hidden = tab.dataset.tab !== "closed"; }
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
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("rcptModal").hidden) closeReceipt(); });

load();
prices();
setInterval(() => { if (!document.hidden) prices(); }, 3000);
setInterval(() => { if (!document.hidden) load(); }, 10000);
// While the page is open, a running agent checks the market every 20 s (the cron covers closed tabs).
// It sends the best PnL this browser has seen for each agent trade, so the profit lock trails the real peak.
setInterval(async () => {
  if (document.hidden || !state?.cfg.running) return;
  const seen = {};
  for (const t of openTrades()) if (t.src === "agent" && Number.isFinite(peaks.get(t.id))) seen[t.id] = Math.round(peaks.get(t.id) * 1000) / 1000;
  try { const r = await api({ action: "tick", peaks: seen }); if (r.ran) { if (r.stopped) { awaitReceipt = Date.now() + 120000; $("agentNote").textContent = "Loss limit reached: the agent stopped itself and closed its trades."; } setTimeout(load, 4000); } } catch {}
}, 20000);
