import {scannerBases} from "./arb-markets.js";
import {studioLinks} from "../reader/studio-profiles.js";
const source = "https://github.com/Ambuj001/perpwake";
const numbers = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const time = (ms) => new Date(ms).toISOString().slice(11, 19);
const brand =
  '<a class="brand" href="./" aria-label="PerpWake home"><img src="./assets/mark.svg" alt="" width="37" height="30">PerpWake</a>';
const navItems = [
  ["dashboard.html","./dashboard.html","Terminal"],
  ["terminal.html", "./terminal.html", "Dashboard"],
  ["profile","./dashboard.html#profile","Profile"],
  ["agent.html","./agent.html","Hedera"],
  ["connect.html","./connect.html","Connect agent"],
];
const head =
  '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#151b1b"><link rel="icon" href="./assets/favicon.svg" type="image/svg+xml"><link rel="preload" href="./assets/dm.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="./assets/archivo-wdth.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="./reader.css"><script src="./assets/theme.js"></script>';
const footer =
  '<footer><div class="wrap foot"><div>' +
  brand +
  '<p class="foot-about">An AI agent that farms funding fees and catches price gaps across perpetual DEXs, with Hedera as its home for treasury, spot hedges and public receipts.</p></div>' +
  '<div class="foot-col"><b>Product</b><a href="./dashboard.html#watch">Terminal</a><a href="./terminal.html">Dashboard</a><a href="./dashboard.html#profile">Profile</a><a href="./agent.html">Hedera proof</a><a href="./connect.html">Connect your agent (MCP)</a></div>' +
  '<div class="foot-col"><b>Venues</b><span>Hyperliquid</span><span>Lighter</span><span>Pacifica</span><span>Variational</span></div>' +
  '<div class="foot-col"><b>Build</b><a href="' +
  source +
  '">GitHub ↗</a><a href="https://ethglobal.com/events/agenticmarkets">ETHGlobal Agentic Markets ↗</a><span>Hedera · Uniswap · ENS</span></div>' +
  '<p class="foot-word" aria-hidden="true">PerpWake</p>' +
  '<div class="foot-base"><span>© 2026 PerpWake</span><span>Research software · not financial advice</span></div></div></footer>';

export function renderPage(template, filename, recordings) {
  const nav = navItems
    .map(
      ([page, href, label]) =>
        '<a href="' +
        href +
        '"' +
        (page === filename ? ' aria-current="page"' : "") +
        ">" +
        label +
        "</a>",
    )
    .join("");
  const header =
    '<a class="skip" href="#main">Skip to content</a><header><div class="wrap nav">' +
    brand +
    '<span class="nav-clock" aria-hidden="true">HEDERA · LIVE<b data-clock>--:-- UTC</b></span>' +
    '<nav aria-label="Primary">' +
    nav +
    '</nav><button type="button" id="appearance" aria-label="Dark mode" aria-pressed="false">☼ Light</button>' +
    (filename === "dashboard.html" ? '<button id="walletMenu" class="wallet-trigger" aria-haspopup="dialog" aria-controls="vault">Sign in</button>' : '<a id="walletMenu" class="wallet-trigger" href="./dashboard.html#vault">Sign in</a>') +
    '</div></header><script defer src="./assets/account.js"></script>';
  const latest = recordings[0];
  const markets = new Set(
    recordings.flatMap((r) => Object.keys(r.audit.sponsored)),
  );
  const totals = [
    ["Audited recordings", recordings.length],
    ["Market packets", recordings.reduce((n, r) => n + r.audit.packets, 0)],
    ["Markets observed", markets.size],
    [
      "Paper entries",
      recordings.reduce(
        (n, r) =>
          n +
          Object.values(r.audit.sponsored).reduce(
            (sum, m) => sum + m.entryFills,
            0,
          ),
        0,
      ),
    ],
  ];
  const metrics = totals
    .map(
      ([label, value]) =>
        "<div><strong>" +
        numbers.format(value) +
        "</strong><span>" +
        label +
        "</span></div>",
    )
    .join("");
  const rows = recordings
    .map(({ audit }) => {
      const href = "./sessions.html?session=" + audit.reportSha256;
      return (
        '<tr><th scope="row"><a class="session-link" href="' +
        href +
        '"><span class="file-icon" aria-hidden="true">≡</span><span>' +
        date.format(audit.firstMs) +
        "<small>" +
        time(audit.firstMs) +
        " UTC</small></span></a></th>" +
        "<td>" +
        numbers.format(audit.packets) +
        "</td><td>" +
        ((audit.lastMs - audit.firstMs) / 1000).toFixed(1) +
        " s</td>" +
        '<td class="hash-cell"><code>' +
        audit.reportSha256.slice(0, 8) +
        '…</code></td><td><a class="row-link" href="' +
        href +
        '" aria-label="Inspect recording at ' +
        time(audit.firstMs) +
        ' UTC">Inspect <span aria-hidden="true">↗</span></a></td></tr>'
      );
    })
    .join("");
  const archive =
    '<div class="tablewrap" role="region" aria-label="Recording archive" tabindex="0"><table><thead><tr><th scope="col">Recording</th><th scope="col">Packets</th><th scope="col">Duration</th><th scope="col" class="hash-cell">Report digest</th><th scope="col"><span class="sr-only">Open recording</span></th></tr></thead><tbody>' +
    rows +
    "</tbody></table></div>";
  const fields = {
    head,
    nav: header,
    footer,
    latestDate:
      date.format(latest.audit.firstMs) +
      " · " +
      time(latest.audit.firstMs) +
      " UTC",
    routeBoard: `<section class="route-board" aria-label="Live arbitrage scanner" data-route-board>
      <div class="route-header"><div><span class="eyeline">Live market scanner</span><h2>Price differences</h2></div>
      <label class="base-picker"><span class="base-logo"></span><select aria-label="Scanner instrument">${scannerBases.map(x=>'<option>'+x+'</option>').join('')}</select></label></div>
      <div class="mode-buttons" role="group" aria-label="Route type"><button type="button" data-mode="paired" aria-pressed="true">Perpetual arbitrage</button><button type="button" data-mode="spot" aria-pressed="false">Spot arbitrage</button></div>
      <section hidden data-saucer-shadow><h3>Hedera spot · HBAR / USDC</h3><p>50 USDC round trip · 0.10% slippage allowance per swap · pool fees included</p><button type="button">Check SaucerSwap pools</button><output role="status"></output></section><div class="route-results"></div><section class="venue-depth"><h3>Exchange books</h3><p>Fresh quotes first, ranked by tightest spread for the selected instrument.</p><div style="overflow-x:auto"><table><thead><tr><th>Exchange</th><th>Quote</th><th>Bid</th><th>Ask</th><th>Spread · bp</th><th>Bid size</th><th>Ask size</th><th>Quote age</th></tr></thead><tbody class="venue-depth-body"></tbody></table></div></section><p class="route-state" role="status">Connecting to exchanges…</p>
      <details><summary>How the estimate works</summary><p>Prices use the top of each live book. The estimate includes fees on entry and exit, closing spread, slippage and a funding allowance. Actual fills and funding can differ. One-sided positions carry market risk.</p></details>
      </section><script type="module" src="./assets/route-board.js"></script>`,
    studioLinks: studioLinks(),
    metrics,
    recordings: archive,
  };
  return template.replace("</head>", '<link rel="stylesheet" href="./assets/appearance.css"><link rel="stylesheet" href="./assets/demo.css"><link rel="stylesheet" href="./assets/wake-theme.css"></head>').replace(/{{(\w+)}}/g, (_, key) => fields[key]);
}
