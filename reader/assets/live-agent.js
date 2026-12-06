// Live carry agent panel (Terminal → Agents). Reads /api/agent/cycle; a signed-in
// user can run a cycle, and while the page is open it asks for one every 5 minutes.
// The server rate-limits publishing, so several open tabs never double-journal.
const root = document.getElementById("liveAgent");
if (root) {
  const $ = (id) => document.getElementById(id);
  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pct = (x) => (x >= 0 ? "+" : "−") + Math.abs(Number(x)).toFixed(1) + "%";
  const ago = (sec) => { const s = Math.max(0, Math.round(Date.now() / 1000 - sec)); return s < 90 ? s + " s ago" : s < 5400 ? Math.round(s / 60) + " min ago" : Math.round(s / 3600) + " h ago"; };
  let venues = {}, signedIn = false, last = null, busy = false;
  const vname = (v) => venues[v]?.name || v;

  function actionText(a) {
    const [type, coin, s, l, spread, reason, pnl] = a;
    if (type === "WAIT") return `WAIT · best is ${esc(coin)} at ${pct(spread)} (below entry bar)`;
    if (type === "EXIT") return `EXIT ${esc(coin)} · ${esc(reason)} · ${pnl >= 0 ? "+" : ""}${usd.format(pnl)}`;
    return `${type} ${esc(coin)} · short ${esc(vname(s))} / long ${esc(vname(l))} · ${pct(spread)}`;
  }

  function render(data) {
    last = data;
    venues = data.venues || venues;
    const st = data.state || {};
    const policy = data.policy || {};
    const earned = (st.rz || 0) + (st.pos || []).reduce((s, p) => s + p[6], 0);
    const lastAt = data.lastCycle ? Number(String(data.lastCycle.time).split(".")[0]) : null;
    const feeds = Object.entries(data.health || {}).map(([k, v]) => `<span class="la-feed ${v === "ok" ? "ok" : "down"}">${esc(k === "ref" ? "Binance ref" : vname(k))}</span>`).join("");
    $("laStatus").innerHTML =
      `<span class="la-pill ${data.journaling ? "on" : "off"}">${data.journaling ? "Journaling on Hedera" : "Preview only · journaling off"}</span>` +
      `<span>${lastAt ? "Last journaled cycle " + ago(lastAt) + " · #" + data.lastCycle.sequence + (data.lastCycle.txUrl ? ` · <a href="${esc(data.lastCycle.txUrl)}" target="_blank" rel="noopener noreferrer">latest tx ↗</a>` : "") : "No journaled cycle yet"}</span>` +
      `<span>Model: ${esc(data.model || "rules only")}</span><span class="la-feeds">${feeds}</span>`;
    const kpis = [
      ["Virtual equity", usd.format(st.eq ?? policy.budgetUsd), `of ${usd.format(policy.budgetUsd || 0)} shadow capital`],
      ["Funding earned", (earned >= 0 ? "+" : "") + usd.format(earned), "after modelled fees"],
      ["Open pairs", `${(st.pos || []).length} / ${policy.maxPositions ?? "–"}`, usd.format(policy.slotUsd || 0) + " per pair"],
      ["Cycles journaled", String(data.lastCycle?.state?.n ?? 0), data.topic ? "topic " + data.topic : "topic created on first run"],
    ];
    const stats = data.stats || {};
    const health = Object.values(data.health || {});
    const acts = (st.act || []).reduce((m, a) => { m[a[0]] = (m[a[0]] || 0) + 1; return m; }, {});
    const last = data.lastCycle;
    const flow = [
      ["Read live funding", `${health.filter((h) => h === "ok").length}/${health.length} feeds live`, stats.rows ? `${stats.rows} rates · ${stats.coins} coins` : "Hyperliquid · Lighter · Pacifica · Variational"],
      ["Pair the venues", stats.pairs != null ? `${stats.pairs} pairs` : "–", "short the highest, long the lowest"],
      ["Risk gate", stats.eligible != null ? `${stats.eligible} passed` : "–", `≥${policy.minEntryApr ?? 12}%/yr · ${policy.horizonDays ?? 7}-day payback · liquid`],
      ["Decide", Object.entries(acts).map(([k, v]) => v + " " + k).join(" · ") || "–", "next cycle · " + (data.model || "rules only")],
      ["Record on Hedera", last ? "cycle #" + last.sequence : "waiting", last ? `<a href="${esc(last.txUrl)}" target="_blank" rel="noopener noreferrer">tx ${ago(lastAt)} ↗</a>` : "first record pending"],
    ];
    $("laFlow") && ($("laFlow").innerHTML = flow.map(([t, v, s2], i) => `<li${i === 4 && last ? ' class="done"' : ""}><small>0${i + 1}</small><b>${esc(t)}</b><strong>${esc(v)}</strong><span>${i === 4 ? s2 : esc(s2)}</span></li>`).join(""));
    $("laKpis").innerHTML = kpis.map(([k, v, s]) => `<div><span>${k}</span><strong>${esc(v)}</strong><small>${esc(s)}</small></div>`).join("");

    const pos = st.pos || [];
    $("laPositions").innerHTML = pos.length
      ? `<table><thead><tr><th>Coin</th><th>Short</th><th>Long</th><th class="n">Spread now</th><th class="n">Held</th><th class="n">Earned</th></tr></thead><tbody>${pos.map((p) =>
          `<tr><td><b>${esc(p[0])}</b></td><td>${esc(vname(p[1]))}</td><td>${esc(vname(p[2]))}</td><td class="n">${pct(p[7])}</td><td class="n">${ago(p[5]).replace(" ago", "")}</td><td class="n ${p[6] >= 0 ? "pos" : "neg"}">${usd.format(p[6])}</td></tr>`).join("")}</tbody></table>`
      : `<p class="la-empty">No open pairs. The agent opens one when a spread clears ${policy.minEntryApr ?? 12}% a year and pays back its fees within ${policy.horizonDays ?? 7} days.</p>`;

    const top = [...(data.candidates || [])].sort((a, b) => (a.reasons.length > 0) - (b.reasons.length > 0));
    $("laTop").innerHTML = top.length
      ? `<table><thead><tr><th>Coin</th><th>Short / long</th><th class="n">Spread</th><th class="n">7-day net</th><th>Gate</th></tr></thead><tbody>${top.slice(0, 8).map((c) =>
          `<tr><td><b>${esc(c.coin)}</b></td><td>${esc(vname(c.short))} / ${esc(vname(c.long))}</td><td class="n">${pct(c.spread)}</td><td class="n ${c.net7Pct > 0 ? "pos" : "neg"}">${c.net7Pct > 0 ? "+" : ""}${Number(c.net7Pct).toFixed(2)}%</td><td>${c.reasons.length ? `<span class="la-tag">${esc(c.reasons[0].replaceAll("_", " ").toLowerCase())}</span>` : '<span class="la-tag ok">eligible</span>'}</td></tr>`).join("")}</tbody></table>`
      : '<p class="la-empty">Waiting for funding feeds…</p>';

    const history = data.history || [];
    const preview = data.mode === "preview" || data.mode === "recent";
    const items = history.filter((h) => h.body?.v === 1).map((h) =>
      `<li><time>#${h.sequence} · ${new Date(Number(String(h.time).split(".")[0]) * 1000).toISOString().slice(5, 16).replace("T", " ")} UTC</time><div>${(h.body.act || []).slice(0, 4).map((a) => `<span class="la-act la-${a[0].toLowerCase()}">${actionText(a)}</span>`).join("")}</div><small>${h.txUrl ? `<a class="la-tx" href="${esc(h.txUrl)}" target="_blank" rel="noopener noreferrer">tx ${esc(h.txId || "")} ↗</a> · ` : ""}equity ${usd.format(h.body.eq)} · ${esc(h.body.rv || "")} · by ${esc(h.body.by || "agent")}</small></li>`);
    if (!items.length && st.act) items.push(`<li class="la-preview"><time>${preview ? "Preview · not journaled" : "This cycle"}</time><div>${st.act.slice(0, 4).map((a) => `<span class="la-act la-${a[0].toLowerCase()}">${actionText(a)}</span>`).join("")}</div><small>Journaling starts once the agent's Hedera key is configured.</small></li>`);
    $("laJournal").innerHTML = items.join("");
    const link = $("laTopic");
    if (data.topicUrl) { link.href = data.topicUrl; link.hidden = false; }
    $("laRun").disabled = busy || !signedIn;
    $("laRun").title = signedIn ? "" : "Sign in to run the agent";
  }

  async function load() {
    try {
      const r = await fetch("/api/agent/cycle", { cache: "no-store" });
      const data = await r.json();
      if (!r.ok && !data.state) throw new Error(data.error || "HTTP " + r.status);
      render(data);
    } catch (error) {
      $("laStatus").textContent = "Agent unavailable: " + error.message + ". Retrying in a minute.";
    }
  }

  async function run(manual) {
    if (busy || !signedIn) return;
    busy = true; $("laRun").disabled = true;
    if (manual) $("laRun").textContent = "Running…";
    try {
      const r = await fetch("/api/agent/cycle", { method: "POST", cache: "no-store" });
      const data = await r.json();
      if (data.state) render(data);
      if (manual) {
        const msg = data.published ? `Journaled cycle #${data.receipt.sequence} on Hedera testnet · tx ${data.receipt.transactionHash.slice(0, 18)}…`
          : data.mode === "recent" ? `Already ran ${Math.round((240 - data.retryInSeconds) / 60)} min ago; next cycle allowed in ${data.retryInSeconds} s.`
          : data.error || "Cycle finished.";
        $("laNote").textContent = msg;
        if (data.published && data.receipt.hashscanUrl) { const a = document.createElement("a"); a.href = data.receipt.hashscanUrl; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = " View on HashScan ↗"; $("laNote").append(a); }
      }
    } catch (error) { if (manual) $("laNote").textContent = "Cycle failed: " + error.message; }
    finally { busy = false; $("laRun").textContent = "Run cycle now"; $("laRun").disabled = !signedIn; }
  }

  $("laRun").addEventListener("click", () => run(true));
  fetch("/api/login", { cache: "no-store" }).then((r) => r.json()).then(({ address }) => { signedIn = Boolean(address); if (last) render(last); else $("laRun").disabled = !signedIn; }).catch(() => {});
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
  setInterval(() => { if (!document.hidden && signedIn && last?.journaling) run(false); }, 300000);
  setTimeout(() => { if (signedIn && last?.journaling) run(false); }, 4000);
}
