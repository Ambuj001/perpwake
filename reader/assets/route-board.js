import { pixelWake } from "./pixel-wake.js";
import { marketLogo, venueLogo } from "./market-logo.js";
const hero = document.getElementById("heroWake");
if (hero) pixelWake(hero);
function element(tag, value, cls) {
  const el = document.createElement(tag);
  if (value) el.textContent = value;
  if (cls) el.className = cls;
  return el;
}
function leg(action, name, px, ccy) {
  const block = element("div", null, "route-leg"),
    heading = element("span", action),
    mark = element("strong");
  mark.append(marketLogo(name, venueLogo(name)), name);
  block.append(
    heading,
    mark,
    element(
      "small",
      px.toLocaleString("en", { maximumSignificantDigits: 8 }) + " " + ccy,
    ),
  );
  return block;
}
for (const board of document.querySelectorAll("[data-route-board]")) {
  const select = board.querySelector("select"),
    results = board.querySelector(".route-results"),
    status = board.querySelector(".route-state");
  let source = null,
    snapshot = null,
    mode = "paired",
    screen = false,
    signature = "",
    lastTime = 0;
  function report(s) {
    if (status.textContent !== s) status.textContent = s;
  }
  function clear(message) {
    snapshot = null;
    board.querySelector(".venue-depth-body").replaceChildren();
    signature = "";
    results.replaceChildren();
    report(message);
  }
  function render() {
    if (!snapshot) return;
    if (Date.now() - lastTime > 2500) {
      clear("Quotes expired · waiting for exchanges");
      return;
    }
    const rows = snapshot[mode],
      fresh = snapshot.venues.filter((v) => v.fresh).length;
    const spread = v => 20000*(v.ask-v.bid)/(v.ask+v.bid);
    const ranked = [...snapshot.venues].sort((a,b)=>Number(b.fresh)-Number(a.fresh) || (a.fresh ? spread(a)-spread(b) : (b.last||0)-(a.last||0))).slice(0,5);
    board.querySelector(".venue-depth-body").replaceChildren(...ranked.map(v=>{
      const tr=document.createElement("tr");
      const fmt=n=>Number.isFinite(n)?n.toLocaleString("en",{maximumSignificantDigits:8}):"—";
      for(const value of [v.name,v.currency||"—",fmt(v.bid),fmt(v.ask),fmt(spread(v)),fmt(v.bidSize),fmt(v.askSize),v.last?(v.fresh?"":"Stale · ")+Math.max(0,Math.round(snapshot.now-v.last))+" ms":"Waiting"])tr.append(element("td",value));
      return tr;
    }));
    const key = JSON.stringify(
      rows.map((r) => [r.key, r.entry, r.reference, r.net.toFixed(2)]),
    );
    if (signature !== key) {
      signature = key;
      results.replaceChildren(
        ...rows.slice(0, 5).map((r) => {
          const row = element("div", null, "route-row");
          const val = element("div", null, "route-value");
          val.append(
            element("span", mode==="spot" ? "Gross spread" : "Est. after costs"),
            element(
              "strong",
              (r.net > 0 ? "+" : "") + r.net.toFixed(1) + " bp",
            ),
          );
          row.append(
            leg(r.sign > 0 ? "Buy" : "Short", r.venue, r.entry, r.currency),
            leg(
              mode === "lead" ? "Reference" : mode==="spot" ? "Sell" : "Short",
              r.peer,
              r.peerPrice ?? r.reference,
              r.peerCurrency ?? r.currency,
            ),
            val,
          );
          return row;
        }),
      );
    }
    report(
      fresh +
        " fresh feeds · " +
        (mode==="spot" ? (rows.length?"$50 depth · fees and rebalancing excluded":"Waiting for two fresh USD spot books at $50 depth") : !rows.length
          ? "Waiting for comparable books"
          : rows[0].net >= 2
            ? mode === "lead" && !rows[0].leaderConfirmed
              ? "Price gap · awaiting reference movement"
              : "Price gap above threshold · awaiting persistence"
            : "Below entry threshold"),
    );
  }
  function visible() {
    return screen && !document.hidden && !board.closest("[hidden]");
  }
  function connect() {
    if (source && !visible()) {
      source.close();
      source = null;
      clear("Scanner paused");
    }
    if (source || !visible()) return;
    clear("Connecting to exchanges…");
    source = new EventSource(
      "/api/arbitrage?base=" + encodeURIComponent(select.value)+"&mode="+mode,
    );
    source.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.base !== select.value) return;
        snapshot = data;
        lastTime = data.now;
        render();
      } catch {
        clear("Waiting for fresh quotes");
      }
    };
    source.onerror = () => clear("Reconnecting to exchanges…");
  }
  function selectMarket() {
    if (source) source.close();
    source = null;
    board
      .querySelector(".base-logo")
      .replaceChildren(
        marketLogo(
          select.value,
          "https://branding.arcus.xyz/markets/branding/" +
            select.value +
            ".png",
        ),
      );
    connect();
  }
  board.querySelectorAll("[data-mode]").forEach(
    (button) =>
      (button.onclick = () => {
        if(mode===button.dataset.mode)return;
        mode = button.dataset.mode;
        board.querySelector("[data-saucer-shadow]").hidden = mode !== "spot";
        source?.close();source=null;clear("Changing market type…");connect();
        signature = "";
        for (const b of board.querySelectorAll("[data-mode]"))
          b.setAttribute("aria-pressed", String(b === button));
        render();
      }),
  );
  select.onchange = selectMarket;
  selectMarket();
  new IntersectionObserver((entries) => {
    screen = entries[0].isIntersecting;
    connect();
  }).observe(board);
  document.addEventListener("visibilitychange", connect);
  window.addEventListener("routevisibility", connect);
  setInterval(() => {
    if (source && snapshot && Date.now() - lastTime > 2500) render();
  }, 500);
}

for (const panel of document.querySelectorAll("[data-saucer-shadow]")) {
  const button=panel.querySelector("button"), output=panel.querySelector("output");
  button.onclick=async()=>{
    button.disabled=true;
    output.textContent="Reading both pools at the same block…";
    try{
      const r=await fetch("/api/hedera-spot",{cache:"no-store"});
      if(!r.ok)throw Error("Hedera quotes unavailable");
      const sample=await r.json();
      const rows=sample.rows.map(row=>row.route+" · "+(row.unavailable?"quote unavailable":row.marginBeforeGasUSDC.toFixed(4)+" USDC before gas"));
      output.textContent="Block "+sample.block+" · "+rows.join(" | ");
    }catch(e){output.textContent=e.message;}finally{button.disabled=false;}
  };
}
