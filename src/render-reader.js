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
  ["index.html", "./", "Overview"],
  ["dashboard.html","./dashboard.html","Dashboard"],
  ["terminal.html", "./terminal.html", "Terminal"],
  ["sessions.html", "./sessions.html", "Research desk"],
  ["operators.html", "./operators.html", "Operator tools"],
];
const head =
  '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f8f8f4"><link rel="icon" href="./assets/favicon.svg" type="image/svg+xml"><link rel="preload" href="./assets/dm.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="./reader.css"><script src="./assets/theme.js"></script>';
const footer =
  '<footer><div class="wrap foot">' +
  brand +
  '<span>Perpetual market research</span><a href="' +
  source +
  '">GitHub ↗</a></div></footer>';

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
    '<nav aria-label="Primary">' +
    nav +
    '</nav><button type="button" id="appearance" aria-label="Dark mode" aria-pressed="false">☼ Light</button>' +
    (filename === "dashboard.html" ? '<button id="walletMenu" class="wallet-trigger" aria-haspopup="dialog" aria-controls="vault">Wallet</button>' : "") +
    '</div></header>';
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
    studioLinks: studioLinks(),
    metrics,
    recordings: archive,
  };
  return template.replace("</head>", '<link rel="stylesheet" href="./assets/appearance.css"></head>').replace(/{{(\w+)}}/g, (_, key) => fields[key]);
}
