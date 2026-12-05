import {marketLogo,venueLogo} from "./assets/market-logo.js";
import {studioLinks} from "./studio-profiles.js";
import { pixelWake } from "./assets/pixel-wake.js";
import { fillTape } from "./assets/fill-tape.js";
const $ = (id) => document.getElementById(id);
pixelWake($("workspaceWake"));
const pages = {
  opportunities:"Arbitrage scanner",
  directory:"Arcus markets",
  live: "Live market",

  market: "Market replay",


  orders: "Orders & fills",
  agents: "Agent arena",
  factors: "Market factors",
  hedge: "Spread calculator",

  strategy: "Strategy studio",
  risk: "Risk controls",
};
const venues = ["Arcus", "Binance", "Bybit"],
  colors = ["var(--arc)", "var(--bin)", "var(--by)"];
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
const tiles = (items) =>
  '<div class="tiles">' +
  items
    .map(
      ([k, v]) =>
        '<div class="tile"><span>' +
        k +
        "</span><strong>" +
        v +
        "</strong></div>",
    )
    .join("") +
  "</div>";
let listingNames=[],liveSelection=new URLSearchParams(location.search).get("market"), replaySelection;
let data,
  index = 0,
  interval,
  span = 120,
  variant = "event100";
const symbol = () => $("symbol").value,
  series = () => data.series[symbol()],
  mid = (q) => (q[0] + q[1]) / 2;
function plot(rows) {
  const values = rows.flatMap((r) => r.slice(1).filter(Boolean).map(mid)),
    lo = Math.min(...values),
    hi = Math.max(...values),
    range = hi - lo || 1;
  const y = (v) => 200 - (180 * (v - lo)) / range;
  let svg =
    '<svg class="chart" viewBox="0 0 900 225" preserveAspectRatio="none" role="img" aria-label="Recorded midpoint prices by venue">';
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
function market() {
  const rows = series(),
    r = rows[index],
    q = r[1],
    slice = rows.slice(Math.max(0, index - span + 1), index + 1);
  const books = venues.map((v, i) => {
    const b = r[i + 1];
    return [
      v,
      ...(b
        ? [
            fmt(b[0], 5),
            fmt(b[2]),
            fmt(b[1], 5),
            fmt(b[3]),
            Math.max(0, (r[0] + 1) * 1000 - b[4]) + " ms",
          ]
        : Array(5).fill("—")),
    ];
  });
  return (
    tiles([
      ["Arcus midpoint", q ? fmt(mid(q), 5) : "—"],
      [
        "Bid–ask spread",
        q ? fmt(((q[1] - q[0]) / mid(q)) * 10000, 2) + " bp" : "—",
      ],
      ["Recorded books", r.slice(1).filter(Boolean).length + " / 3"],
      ["Replay time · UTC", utc(r[0] * 1000).slice(0, 8)],
    ]) +
    panel(
      "Cross-venue price",
      '<div class="controls"><span class="chartkey">' +
        venues
          .map(
            (v, i) =>
              '<span style="color:' + colors[i] + '">● ' + v + "</span>",
          )
          .join("　") +
        '</span><label>Window <select id="span">' +
        [30, 120, 360].map(
          (x) =>
            "<option " + (x === span ? "selected" : "") + ">" + x + "</option>",
        ) +
        "</select> s</label></div>" +
        plot(slice) +
        '<div class="controls"><button id="play">' +
        (interval ? "Pause" : "Play") +
        '</button><input id="cursor" aria-label="Replay time" type="range" min="0" max="' +
        (rows.length - 1) +
        '" value="' +
        index +
        '"><span>' +
        utc(slice[0][0] * 1000).slice(0, 8) +
        " – " +
        utc(r[0] * 1000).slice(0, 8) +
        " UTC</span></div>",
    ) +
    panel(
      "Order books · best level",
      table(
        ["Venue", "Bid", "Bid size", "Ask", "Ask size", "Quote age¹"],
        books,
      ) +
        "<p>¹ Age at the end of the selected second. Last observed quotes can be stale.</p>",
    )
  );
}
function runView(prob) {
  const run = data.runs[variant],
    n = run.counts.posted || 0,
    k = run.counts.proxy_fills || 0;
  const selector =
    '<label>Execution rule <select id="rule">' +
    Object.keys(data.runs)
      .map(
        (v) =>
          "<option " +
          (variant === v ? "selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("") +
    "</select></label>";
  if (prob)
    return (
      selector +
      tiles([
        ["Posted orders", n],
        ["Tape-qualified fills", k],
        ["Observed fill rate", n ? fmt((100 * k) / n, 1) + "%" : "—"],
        ["Win probability", "Unestimated"],
      ]) +
      panel(
        "What the sample supports",
        "<p>ANT maker study · 6 minutes. A qualifying fill requires an opposing trade through the limit or enough traded size to clear displayed queue volume. The sample contains no priced exits. A probability of profitable execution requires out-of-sample fills and calibrated forecasts.</p>",
      )
    );
  return (
    screener() +
    selector +
    tiles([
      ["Signals", run.counts.signals],
      ["Posted", n],
      ["Execution mode", "Shadow"],
    ]) +
    panel(
      "Order intentions · ANT",
      table(
        ["Arrival UTC", "Direction", "Limit", "Rest window", "Outcome"],
        run.orders.map((o) => [
          utc(o.arrival),
          o.side,
          fmt(o.px),
          o.expiry - o.arrival + " ms",
          o.net_bp != null
            ? fmt(o.net_bp) + " bp"
            : "Expired / no qualified fill",
        ]),
      ),
    )
  );
}
function historyRows(query = "") {
  const fills = data.walletHistory.filter((f) =>
    [f.marketDisplayName, f.tradeId, f.role, f.side, f.positionEffect].some(
      (v) => String(v).toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  return fills.length
    ? table(
        [
          "Trade ID",
          "Fill UTC",
          "Market",
          "Effect",
          "Role",
          "Quantity",
          "Price",
          "Fee USD",
        ],
        fills.map((f) => [
          f.tradeId,
          utc(f.createdAt / 1000),
          f.marketDisplayName,
          f.positionEffect,
          f.role,
          fmt(+f.size, 6),
          fmt(+f.price, 5),
          fmt(+f.fee, 6),
        ]),
      )
    : "<p>No fills match this filter.</p>";
}
function journal() {
  return (
    panel(
      "Wallet maker fills · ANT",
      table(
        [
          "Placed UTC",
          "Fill UTC",
          "Side",
          "Limit",
          "Execution",
          "Quantity",
          "Age",
          "Fee USD",
        ],
        data.fills.map((f) => [
          f.created_utc.slice(11, 26),
          f.filled_utc.slice(11, 26),
          f.side,
          fmt(+f.limit),
          fmt(+f.fill),
          fmt(+f.size),
          fmt(+f.age_ms) + " ms",
          fmt(+f.fee, 6),
        ]),
      ),
    ) +
    panel(
      "Recorded wallet history",
      '<label>Filter by instrument, trade ID, role or direction <input id="historyFilter" type="search"></label><div id="historyRows" class="history-list">' +
        historyRows() +
        "</div>",
    ) +
    panel(
      "Order lifecycle",
      '<p>Local agent intentions and expiries are available under <a href="#signals">Opportunities</a>. Venue acknowledgments, partial-fill reconciliation and cancel confirmations require the execution adapter.</p>',
    )
  );
}
function arena() {
  return (
    panel("Your agent studio",studioLinks())
  );
}
function settings(risk) {
  const fields = risk
    ? [
        ["cap", "Maximum order · USD", 250],
        ["loss", "Daily loss limit · USD", 25],
        ["latency", "Modeled latency · ms", 100],
      ]
    : [
        ["size", "Order notional · USD", 100],
        ["rest", "Limit resting time · ms", 100],
        ["edge", "Minimum net edge · bp", 1],
      ];
  const key = "perpwake.draft." + (risk ? "risk" : "strategy");
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(key)) || {};
  } catch {}
  const strategies = [
      "Cross-venue lead",
      "Standalone long",
      "Standalone short",
      "Two-leg arbitrage",
    ],
    modes = ["Observe", "Approval required", "Autonomous"];
  const opts = (arr, k) =>
    arr
      .map(
        (v) =>
          "<option " +
          (saved[k] === v ? "selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("");
  return panel(
    risk ? "Execution limits" : "Configure a strategy",
    '<form id="draft" data-key="' +
      key +
      '"><label>' +
      (risk ? "Execution permission" : "Strategy family") +
      '<select name="choice">' +
      opts(risk ? modes : strategies, "choice") +
      "</select></label>" +
      fields
        .map(
          ([k, l, d]) =>
            "<label>" +
            l +
            '<input name="' +
            k +
            '" type="number" step="any" min="0.0001" max="10000000" required value="' +
            (Number.isFinite(Number(saved[k])) ? Number(saved[k]) : d) +
            '"></label>',
        )
        .join("") +
      '<button>Save local draft</button><output role="status"></output></form><p>Draft settings stay in this browser. Activation, account limits and emergency cancellation require backend enforcement.</p>',
  );
}
function calculator() {
  const field = (id, label, value) =>
    "<label>" +
    label +
    '<input type="number" required step="any" min="0" id="' +
    id +
    '" value="' +
    value +
    '"></label>';
  return panel(
    "Trade economics",
    '<form id="calc"><label>Position<select id="side"><option>Long</option><option>Short</option></select></label><label>Market fee schedule<select id="feeMarket">' +
      Object.keys(data.fees)
        .map(
          (k) =>
            "<option " +
            (k === "ANT-USD" ? "selected" : "") +
            ">" +
            k +
            "</option>",
        )
        .join("") +
      "</select></label>" +
      field("notional", "Entry notional · USD", 1000) +
      field("entryPx", "Entry price", data.series["ANT-USD"].at(-1)[1][0]) +
      field(
        "exitPx",
        "Expected exit price",
        data.series["ANT-USD"].at(-1)[1][1],
      ) +
      field("cost", "Additional round-trip slippage · bp", 1) +
      '<output id="economics"></output></form><p>Scenario only. Uses the recorded base maker fee on entry and taker fee on exit. Funding and account-specific rebates are excluded.</p>',
  );
}
function estimate() {
  const number = (id) => $(id).valueAsNumber;
  const entry = number("entryPx"),
    exit = number("exitPx"),
    size = number("notional"),
    slip = number("cost"),
    tier = data.fees[$("feeMarket").value];
  if (!(entry > 0 && exit > 0 && size > 0 && slip >= 0)) {
    $("economics").textContent =
      "Enter positive prices and size, and nonnegative slippage.";
    return;
  }
  const quantity = size / entry,
    gross = quantity * (exit - entry) * ($("side").value === "Long" ? 1 : -1);
  const fees =
    (size * tier.makerFeePpm + quantity * exit * tier.takerFeePpm) / 1e6;
  $("economics").textContent =
    "Gross $" +
    fmt(gross, 3) +
    " · Fees $" +
    fmt(fees, 3) +
    " · Net $" +
    fmt(gross - fees - (size * slip) / 10000, 3);
}
function screener() {
  return panel(
    "Cross-venue watchlist",
    table(
      [
        "Market",
        "Arcus bid",
        "Arcus ask",
        "Binance midpoint",
        "Bybit midpoint",
        "Snapshot UTC",
      ],
      Object.entries(data.series).map(([key, points]) => {
        const r = points.at(-1);
        return [
          key,
          fmt(r[1]?.[0], 5),
          fmt(r[1]?.[1], 5),
          ...r.slice(2).map((q) => (q ? fmt(mid(q), 5) : "—")),
          utc(r[0] * 1000).slice(0, 8),
        ];
      }),
    ) +
      "<p>Final observation for each instrument. USD and USDT quotes are shown in their native units. Different recording windows, contract specifications and quote ages limit direct comparison.</p>",
  );
}
function factors() {
  return panel(
    "Liquidity at the last recorded Arcus quote",
    table(
      [
        "Market",
        "Spread · bp",
        "Bid depth · USD",
        "Ask depth · USD",
        "Size imbalance",
        "Quote age",
      ],
      Object.entries(data.series).map(([market, points]) => {
        const row = points.at(-1),
          q = row[1];
        if (!q) return [market, ...Array(5).fill("—")];
        const [bid, ask, bidsize, asksize, received] = q;
        return [
          market,
          fmt(((ask - bid) / mid(q)) * 10000, 2),
          fmt(bid * bidsize, 2),
          fmt(ask * asksize, 2),
          fmt(((bidsize - asksize) / (bidsize + asksize)) * 100, 1) + "%",
          (row[0] + 1) * 1000 - received + " ms",
        ];
      }),
    ) +
      "<p>Imbalance compares displayed bid and ask size at the best level. Deeper orders, open interest and funding history require additional feeds.</p>",
  );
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
async function showShadow() {
  const target = $("screen");
  target.textContent = "Opening the latest audited run…";
  try {
    const response = await fetch("./assets/ant-shadow-result.json", {
      cache: "no-cache",
    });
    if (!response.ok) throw Error();
    const r = await response.json();
    if (location.hash !== "#shadow") return;
    const net = r.netBp;
    target.innerHTML =
      tiles([
        ["Signals", r.signals],
        ["Virtual orders posted", r.posted],
        ["Tape-qualified fills", r.qualifiedFills],
        [
          "Mean net / priced exit",
          net ? fmt(net.mean, 2) + " bp" : "Unestimated",
        ],
      ]) +
      panel(
        "Prospective ANT shadow session",
        table(
          ["Run details", "Observation"],
          [
            ["Start · UTC", new Date(r.start).toISOString()],
            ["Duration", (r.end - r.start) / 1000 + " seconds"],
            ["Public tape", r.tapeTrades + " trades"],
            [
              "Wallet maker fills matched",
              r.matchedWalletMakerFills + " / " + r.tapeWalletMakerFills,
            ],
            [
              "Same-side wallet fills during a virtual order",
              r.walletSameSideInWindow,
            ],
            ["Priced shadow exits", net?.n || 0],
            ["Base entry / exit fee", r.makerBp + " / " + r.takerBp + " bp"],
            [
              "Decision to virtual post · median",
              r.decisionToVirtualPostMs
                ? fmt(r.decisionToVirtualPostMs.median) + " ms"
                : "—",
            ],
          ],
        ) +
          "<p>One unit, post-only, 100 ms resting window. A trade through the limit or sufficient executed size at the limit qualifies a simulated fill. Exits use the executable side after two seconds plus 100 ms. Account-specific fees, real queue position and order acknowledgments are unknown.</p>",
      ) +
      panel(
        "Virtual order journal",
        table(
          ["Decision UTC", "Post UTC", "Side", "Limit", "Outcome", "Net bp"],
          r.orders.map((o) => [
            utc(o.decision),
            utc(o.arrival),
            o.side,
            fmt(o.px, 5),
            o.filled
              ? "Proxy fill"
              : o.touched
                ? "Touched, insufficient volume"
                : "Expired",
            fmt(o.netBp, 2),
          ]),
        ) +
          '<p><a href="./assets/ant-shadow-result.json">Open machine-readable audit</a></p>',
      );
  } catch {
    if (location.hash === "#shadow")
      target.textContent = "The completed run could not be loaded.";
  }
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
      '<p>Arcus (blue) · Binance (green) · Bybit (amber). Quotes older than three seconds leave a gap.</p><div id="livePlot"></div>');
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
let stopTape;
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
      if (!controller.signal.aborted) update(data.fills?.fills);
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
  const page = Object.hasOwn(pages, location.hash.slice(1))
    ? location.hash.slice(1)
    : "opportunities";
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
  if(page==="live" || page==="market"){
    const options=page==="live" && listingNames.length?listingNames:Object.keys(data.series).sort();
    const selected=page==="live"?liveSelection:replaySelection;
    $("symbol").replaceChildren(...options.map(m=>new Option(m,m)));
    $("symbol").value=options.includes(selected)?selected:options.includes("BTC-USD")?"BTC-USD":options[0];
    if(page==="market" && !series()[index])index=series().length-1;
  }
  $("symbol").parentElement.hidden = !["live", "market"].includes(page);
  if(page==="opportunities"){stopLive();return;}
  if(page==="directory"){stopLive();$("notice").textContent="Exchange listings · refreshed every 15 seconds";return;}
  if (page === "live") {
    startLive();
    return;
  }
  stopLive();
  if (page === "shadow") {
    $("notice").textContent =
      "Completed forward observation · read-only shadow account";
    showShadow();
    return;
  }
  $("notice").textContent =
    page === "market"
      ? "Recorded exchange books · 04 Dec 2026 · 1-second snapshots"
      : {
          signals: "ANT maker study · simulated intentions",
          probability: "Historical frequency · ANT maker study",
          orders: "Observed wallet executions · public Arcus records",
          agents: "External benchmarks and internal rules",
          factors: "Recorded liquidity · five instruments",
          hedge: "Two-leg scenario · manually entered costs",
          portfolio: "Paper account · ANT maker study",
          strategy: "Local configuration · execution offline",
          risk: "Local configuration · execution offline",
        }[page];
  $("screen").innerHTML =
    page === "market"
      ? market()
      : page === "signals" || page === "probability"
        ? runView(page === "probability")
        : page === "orders"
          ? panel("Tracked wallet · latest Arcus fills", '<p>0x00cb…aad1 · refreshed every 12 seconds</p><div class="history-list" id="walletTape">Loading fills…</div>')
          : page === "agents"
            ? arena()
            : page === "factors"
              ? factors()
              : page === "hedge"
                ? hedged()
                : page === "portfolio"
                  ? tiles([
                      ["Paper exposure", "$0"],
                      ["Realized paper P&L", "$0"],
                      ["Fees paid", "$0"],
                      ["Closed positions", "0"],
                    ]) +
                    panel(
                      "Positions & reconciliation",
                      '<p>No ANT shadow order qualified for a fill. Live balances, funding payments, margin and withdrawals require an authenticated account connection.</p><a href="./operators.html">Inspect operator connection →</a>',
                    )
                  : settings(page === "risk") +
                    (page === "strategy" ? calculator() : "");
  if ($("walletTape")) stopTape = startWalletTape();
  if ($("historyFilter"))
    $("historyFilter").oninput = (e) => {
      $("historyRows").innerHTML = historyRows(e.target.value);
    };
  if ($("paired")) {
    $("paired").oninput = calculatePair;
    $("paired").onsubmit = (e) => e.preventDefault();
    calculatePair();
  }
  if ($("calc")) {
    $("calc").oninput = estimate;
    $("calc").onsubmit = (e) => e.preventDefault();
    $("feeMarket").onchange = () => {
      const q = data.series[$("feeMarket").value].at(-1)[1];
      $("entryPx").value = q[0];
      $("exitPx").value = q[1];
      estimate();
    };
    estimate();
  }
  if ($("rule"))
    $("rule").onchange = (e) => {
      variant = e.target.value;
      draw();
    };
  if ($("play")) {
    $("cursor").onchange = (e) => {
      index = +e.target.value;
      draw();
      $("cursor").focus();
    };
    $("span").onchange = (e) => {
      span = +e.target.value;
      draw();
    };
    $("play").onclick = () => {
      if (interval) stop();
      else {
        if (index === series().length - 1) index = 0;
        interval = setInterval(() => {
          if (index < series().length - 1) index++;
          else stop();
          draw();
        }, 500);
      }
      draw();
    };
  }
  if ($("draft"))
    $("draft").onsubmit = (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        localStorage.setItem(
          f.dataset.key,
          JSON.stringify(Object.fromEntries(new FormData(f))),
        );
        f.querySelector("output").textContent = "Draft saved on this device.";
      } catch {
        f.querySelector("output").textContent =
          "Browser storage is unavailable.";
      }
    };
}
function stop() {
  clearInterval(interval);
  interval = null;
}
try {
  const res = await fetch("./assets/terminal-data.json");
  if (!res.ok) throw Error();
  data = await res.json();
  for (const k of Object.keys(data.series).sort())
    $("symbol").add(new Option(k, k));
  $("symbol").value = Object.hasOwn(data.series,"BTC-USD")?"BTC-USD":$("symbol").options[0].value;
  index = series().length - 1;
  draw();
  fetch("/api/markets").then(r=>r.json()).then(j=>{listingNames=j.markets.filter(m=>m.product==="Perpetual").map(m=>m.marketDisplayName).sort();if(location.hash==="#live")draw();}).catch(()=>{});
  $("symbol").onchange = () => {
    stop();
    if(location.hash==="#market"){replaySelection=symbol();index=series().length-1;}else liveSelection=symbol();
    draw();
  };
  window.onhashchange = () => {
    stop();
    draw();
  };
} catch {
  $("notice").textContent =
    "Recorded market data could not be opened. Reload to retry.";
}
