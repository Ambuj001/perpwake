import {marketLogo,venueLogo} from "./assets/market-logo.js";

import { pixelWake } from "./assets/pixel-wake.js";
import { fillTape } from "./assets/fill-tape.js";
import { mountRiskDesk } from "./riskdesk.js";
import { mountFundingRadar } from "./assets/funding-radar.js";
const $ = (id) => document.getElementById(id);
pixelWake($("workspaceWake"));
const pages = {
  funding:"Funding radar",
  opportunities:"Arbitrage scanner",
  directory:"Arcus markets",
  live: "Live market",

  orders:"Tracked wallet fills",
  hedge:"Spread calculator",
  riskdesk:"RiskDesk",
};
const venues = ["Arcus", "Binance", "Bybit","Aster","Hyperliquid"],
  colors = ["var(--arc)", "var(--bin)", "var(--by)","#a75ab4","#009caa"];
const utc = (t) => new Date(t).toISOString().slice(11, 23);
const fmt = (n, d = 3) =>
  Number.isFinite(n)
    ? n.toLocaleString("en", { maximumFractionDigits: d })
    : "—";
const table = (headers, rows) =>
  "<table><thead><tr>" +
  headers.map((x) => "<th>" + x + "</th>").join("") +
  "</tr></thead><tbody>" +
  rows
    .map((r) => "<tr>" + r.map((x) => "<td>" + x + "</td>").join("") + "</tr>")
    .join("") +
  "</tbody></table>";
const panel = (title, html) =>
  '<section class="panel"><h2>' + title + "</h2>" + html + "</section>";
let listingNames=[],liveSelection=new URLSearchParams(location.search).get("market");
const symbol=()=>$("symbol").value;
const mid=q=>(q[0]+q[1])/2;
function plot(rows) {
  const values = rows.flatMap((r) => r.slice(1).filter(Boolean).map(mid)),
    lo = Math.min(...values),
    hi = Math.max(...values),
    range = hi - lo || 1;
  const y = (v) => 200 - (180 * (v - lo)) / range;
  let svg =
    '<svg class="chart" viewBox="0 0 900 225" preserveAspectRatio="none" role="img" aria-label="Live midpoint prices by venue">';
  for (let i = 0; i < 5; i++) {
    let h = 20 + i * 45;
    svg +=
      '<path stroke="var(--line)" d="M0 ' +
      h +
      'H815"/><text x="826" y="' +
      (h + 4) +
      '" fill="var(--muted)" font-size="12">' +
      fmt(hi - (i * range) / 4, 4) +
      "</text>";
  }
  venues.forEach((v, j) => {
    let path = "",
      move = true;
    rows.forEach((r, i) => {
      let q = r[j + 1];
      if (!q) {
        move = true;
        return;
      }
      path +=
        (move ? "M" : "L") +
        ((812 * i) / Math.max(1, rows.length - 1)).toFixed(1) +
        " " +
        y(mid(q)).toFixed(1);
      move = false;
    });
    svg +=
      '<path d="' +
      path +
      '" stroke="' +
      colors[j] +
      '" stroke-width="2" fill="none"/>';
  });
  return svg + "</svg>";
}
function hedged() {
  const fields = [
    ["units", "Matched units", 1],
    ["lp", "Long entry", 100],
    ["lx", "Long exit", 100],
    ["sp", "Short entry", 100],
    ["sx", "Short exit", 100],
    ["lf", "Long venue fee per execution · bp", 0],
    ["sf", "Short venue fee per execution · bp", 0],
    ["slip", "Combined slippage and funding · USD", 0],
  ];
  return panel(
    "Paired long and short",
    '<p>Enter both legs in the same quote currency with equal base exposure. Initial values are editable scenario assumptions.</p><form id="paired">' +
      fields
        .map(
          ([key, label, initial]) =>
            "<label>" +
            label +
            '<input id="' +
            key +
            '" type="number" step="any" value="' +
            initial +
            '" required></label>',
        )
        .join("") +
      '<output id="hedgeResult"></output></form>',
  );
}
function calculatePair() {
  const [n, a, b, c, d, f, g, h] = [
    "units",
    "lp",
    "lx",
    "sp",
    "sx",
    "lf",
    "sf",
    "slip",
  ].map((k) => $(k).valueAsNumber);
  if (
    ![n, a, b, c, d].every((x) => Number.isFinite(x) && x > 0) ||
    ![f, g, h].every(Number.isFinite)
  ) {
    $("hedgeResult").textContent = "Enter valid prices, size and costs.";
    return;
  }
  const gross = n * (b - a + c - d),
    fees = (n * ((a + b) * f + (c + d) * g)) / 10000;
  $("hedgeResult").textContent =
    "Gross $" +
    fmt(gross, 3) +
    " · Four execution fees $" +
    fmt(fees, 3) +
    " · Net $" +
    fmt(gross - fees - h, 3);
}
let liveStream,
  liveTimer, frameRequest, lastChartSecond,
  liveRows = [],
  livePacket,
  liveGeneration = 0;
function stopLive() {
  liveGeneration++;
  liveStream?.close();
  liveStream = null;
  clearInterval(liveTimer);
  cancelAnimationFrame(frameRequest);
  frameRequest = lastChartSecond = undefined;
  liveTimer = null;
  livePacket = null;
  liveRows = [];
}
function liveFrame() {
  const now = Date.now(),
    row = [Math.floor(now / 1000)],
    snapshot = livePacket;
  const connected = liveStream?.readyState === EventSource.OPEN;
  const recent = snapshot && now - snapshot.arrived < 3000 && connected;
  const rows = venues.map((v) => {
    const q = recent ? snapshot.books[v] : null;
    // Use relay clock for venue age and monotonic local elapsed time for transit since receipt.
    const age = q
      ? Math.max(0, snapshot.time - q.receivedAtMs + now - snapshot.arrived)
      : null;
    const eventAge = q
      ? snapshot.time - q.eventUs / 1000 + now - snapshot.arrived
      : null;
    const valid = q && age < 3000 && eventAge >= -500 && eventAge < 3000;
    row.push(valid ? [q.bid, q.ask, q.bidSize, q.askSize] : null);
    return [
      v,
      valid
        ? "Receiving"
        : q
          ? "Stale"
          : recent
            ? snapshot.status[v] || "Waiting"
            : "Waiting",
      valid ? fmt(q.bid, 6) : "—",
      valid ? fmt(q.bidSize, 4) : "—",
      valid ? fmt(q.ask, 6) : "—",
      valid ? fmt(q.askSize, 4) : "—",
      age == null ? "—" : fmt(age, 0) + " ms",
    ];
  });
  if (liveRows.at(-1)?.[0] === row[0]) liveRows.pop();
  liveRows.push(row);
  if (liveRows.length > 120) liveRows.shift();
  $("notice").textContent = connected
    ? "Public exchange feeds · read-only · " + symbol()
    : "Connecting to public market relay…";
  if (!$("liveQuotes")) {
    $("screen").innerHTML = panel("Live best bids and offers", '<div id="liveQuotes">' +
      table(["Venue", "Feed", "Bid", "Bid size", "Ask", "Ask size", "Receive age"], venues.map(() => Array(7).fill("—"))) +
      '</div>') + panel("Midpoint · last two minutes",
      '<p>Arcus (blue) · Binance (green) · Bybit (amber) · Aster (purple) · Hyperliquid (teal). Quotes older than three seconds leave a gap.</p><div id="livePlot"></div>');
  }
  const cells = $("liveQuotes").querySelectorAll("tbody td");
  rows.flat().forEach((v, i) => {
    if(i%7===0){
      if(cells[i].dataset.venue!==v){const label=document.createElement("span");label.className="market-name";label.append(marketLogo(v,venueLogo(v)),v);cells[i].replaceChildren(label);cells[i].dataset.venue=v;}
    }else if (cells[i].textContent !== String(v)) cells[i].textContent = v;
  });
  if (lastChartSecond === row[0]) return;
  lastChartSecond = row[0];
  $("livePlot").innerHTML = liveRows.some(r => r.slice(1).some(Boolean))
    ? plot(liveRows) : "<p>Waiting for a fresh quote.</p>";
}
function startLive() {
  stopLive();
  const gen = liveGeneration;
  liveStream = new EventSource(
    "/api/books?market=" + encodeURIComponent(symbol()),
  );
  liveStream.onmessage = (e) => {
    if (gen !== liveGeneration) return;
    try {
      const pkt = JSON.parse(e.data);
      if (pkt.market === symbol()) livePacket = { ...pkt, arrived: Date.now() };
    } catch {
      livePacket = null;
    }
    if (!frameRequest) frameRequest = requestAnimationFrame(() => { frameRequest = undefined; liveFrame(); });
  };
  liveStream.onerror = () => {
    livePacket = null;
  };
  liveFrame();
  liveTimer = setInterval(liveFrame, 250);
}
let stopTape, stopRiskDesk, stopFunding;
function startWalletTape() {
  const target = $("walletTape");
  const update = fillTape(target);
  const controller = new AbortController();
  let timer;
  async function read() {
    try {
      const r = await fetch("/api/account?address=0x00cb7b8d4b50061677c170b8c69a7ea2eb25aad1", {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9500)]), cache: "no-store"
      });
      if (!r.ok) throw Error();
      const data = await r.json();
      if (!controller.signal.aborted) update(null);
    } catch {
      if (!controller.signal.aborted) update(null);
    }
    if (!controller.signal.aborted) timer = setTimeout(read, 12000);
  }
  read();
  return () => { controller.abort(); clearTimeout(timer); };
}
function draw() {
  stopTape?.();
  stopTape = null;
  stopRiskDesk?.();
  stopRiskDesk = null;
  stopFunding?.();
  stopFunding = null;
  const page = Object.hasOwn(pages, location.hash.slice(1))
    ? location.hash.slice(1)
    : "funding";
  $("arcusDirectory").hidden=page!=="directory";
  $("screen").hidden=["opportunities","directory"].includes(page);
  $("opportunityScreen").hidden=page!=="opportunities";
  $("notice").hidden=page==="opportunities";
  window.dispatchEvent(new Event("routevisibility"));
  $("sectionName").textContent = pages[page];
  $("tabs").innerHTML = Object.entries(pages)
    .map(
      ([k, v]) =>
        '<a href="#' +
        k +
        '" ' +
        (k === page ? 'aria-current="page"' : "") +
        ">" +
        v +
        "</a>",
    )
    .join("");
  if(page==="live"){
    const options=listingNames.length?listingNames:["BTC-USD"];
    $("symbol").replaceChildren(...options.map(m=>new Option(m,m)));
    $("symbol").value=options.includes(liveSelection)?liveSelection:options.includes("BTC-USD")?"BTC-USD":options[0];
  }
  $("symbol").parentElement.hidden = !["live", "market"].includes(page);
  if(page==="opportunities"){stopLive();return;}
  if(page==="funding"){
    stopLive();
    $("notice").textContent="Read-only · Hyperliquid predicted funding · refreshes every minute";
    $("screen").innerHTML='<div class="funding-intro panel"><div><small>Funding carry</small><h2>Where the agent can get paid</h2><p>Positive rates pay shorts; negative rates pay longs. The agent takes the paid side on Hyperliquid and hedges the price on Lighter, Pacifica or SaucerSwap spot, so only the funding difference is left.</p></div><a class="button primary" href="./dashboard.html#watch">Run a strategy →</a></div><div data-funding-radar></div>';
    stopFunding = mountFundingRadar($("screen").querySelector("[data-funding-radar]"), { limit: 40, controls: true });
    return;
  }
  if(page==="directory"){stopLive();$("notice").textContent="Exchange listings · refreshed every 15 seconds";return;}
  if (page === "live") {
    startLive();
    return;
  }
  stopLive();
  if (page === "riskdesk") {
    $("notice").textContent = "Read-only liquidity check · no orders";
    stopRiskDesk = mountRiskDesk($("screen"));
    return;
  }
  if(page==="orders"){
    $("notice").textContent="Live fills from the tracked Arcus wallet";
    $("screen").innerHTML=panel("Recent executions",'<div id="walletTape"></div>');
    stopTape=startWalletTape();
  }else{
    $("notice").textContent="Two-leg estimate using your inputs";
    $("screen").innerHTML=hedged();
    $("paired").oninput=calculatePair;
    $("paired").onsubmit=e=>e.preventDefault();
    calculatePair();
  }
}

try {
  draw();
  fetch("/api/markets").then(r=>r.json()).then(j=>{listingNames=j.markets.filter(m=>m.product==="Perpetual").map(m=>m.marketDisplayName).sort();if(location.hash==="#live")draw();}).catch(()=>{});
  $("symbol").onchange = () => {
    liveSelection=symbol();
    draw();
  };
  window.onhashchange = () => {
    draw();
  };
} catch {
  $("notice").textContent =
    "Market connection unavailable. Reload to retry.";
}
