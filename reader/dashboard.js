import {connectFunds} from "./assets/funds.js";
connectFunds();
import {createMonitor} from "./assets/btc-monitor.js";
import {marketLogo} from "./assets/market-logo.js";
import { terminalSymbols } from "../src/market-data.js";
import { initStudio } from "./studio.js";
import { profiles } from "./studio-profiles.js";
import { fillTape } from "./assets/fill-tape.js";
import { pixelWake } from "./assets/pixel-wake.js";
import { offerEmail } from "./wallet.js";

const $ = (id) => document.getElementById(id),
  num = (n, d = 2) =>
    n != null && Number.isFinite(Number(n))
      ? Number(n).toLocaleString("en-US", { maximumFractionDigits: d })
      : "—";

const walletDialog = $("vault");
function openWallet() {
  if (walletDialog.open) return;
  const rect = $("walletMenu").getBoundingClientRect();
  walletDialog.style.setProperty("--wallet-right", Math.max(12, innerWidth - rect.right) + "px");
  walletDialog.style.setProperty("--wallet-top", Math.max(12, rect.bottom + 8) + "px");
  walletDialog.showModal();
}
$("walletMenu").onclick = openWallet;
$("enterAccount").onclick=e=>{e.preventDefault();openWallet();};
$("connectHint").onclick = event => { event.preventDefault(); openWallet(); };
walletDialog.querySelector(".close-wallet").onclick = () => walletDialog.close();
walletDialog.addEventListener("click", event => {
  const r = walletDialog.getBoundingClientRect();
  if (event.target === walletDialog && (event.clientX < r.left || event.clientX > r.right ||
      event.clientY < r.top || event.clientY > r.bottom)) walletDialog.close();
});
if (location.hash === "#vault") openWallet();
window.addEventListener("hashchange", () => { if (location.hash === "#vault") openWallet(); });
const esc = (v) =>
  String(v ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const usd = (n) => (n == null ? "—" : "$" + num(n)),
  table = (h, rows) =>
    "<table><thead><tr>" +
    h.map((v) => "<th>" + esc(v) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r) =>
          "<tr>" + r.map((v) => "<td>" + esc(v) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table>";
const tiles = (entries) =>
  entries
    .map(
      ([k, v]) =>
        '<div class="tile"><span>' +
        esc(k) +
        "</span><strong>" +
        esc(v) +
        "</strong></div>",
    )
    .join("");
let explorer = null;
async function explorerRefresh() {
  const a = watched;
  try {
    const r = await fetch("/api/explorer?address=" + a);
    if (!r.ok) throw Error();
    const j = await r.json();
    if (a === watched) {
      explorer = j;
      render();
    }
  } catch {
    if (a === watched) {
      explorer = null;
      render();
    }
  }
}
let watched = $("address").value,
  data,
  request = 0;
let updateFills = fillTape($("activity"));
function render() {
  if (!["#account","#ledger-panel","#studio"].includes(location.hash)) return;
  const a = data?.account,
    p = data?.portfolio,
    positions = Object.values(a?.positions || {}),
    fills = data?.fills?.fills || [],
    orders = data?.orders?.orders || [];
  const exposure = a
    ? positions.reduce(
        (s, x) => s + Math.abs(Number(x.positionValueNotional)),
        0,
      )
    : null;
  $("metrics").innerHTML = tiles([
    ["Account equity", usd(a?.equity)],
    ["Free collateral", usd(a?.freeCollateral)],
    ["Equity less net deposits", a ? usd(a.equity - a.netDeposits) : "—"],
    ["Lifetime volume", usd(p?.lifetimeVolume)],
  ]);
  const closed = fills.filter((f) =>
    ["CLOSE", "FLIP"].some((x) => f.positionEffect?.startsWith(x)),
  );
  $("summ").innerHTML = tiles([
    ["Open positions", a ? positions.length : "—"],
    ["Gross exposure", usd(exposure)],
    ["Net deposits", usd(a?.netDeposits)],
    [
      "Close / flip win rate · recent fills",
      closed.length
        ? num(
            (100 * closed.filter((f) => Number(f.closedPnl) > 0).length) /
              closed.length,
            1,
          ) + "%"
        : "—",
    ],
  ]);
  $("badges").textContent = explorer
    ? "ArcusScan summary · " +
      new Date(explorer.checked).toLocaleTimeString() +
      " · " +
      explorer.tags.join(" · ")
    : "ArcusScan summary unavailable.";
  $("lifetime").innerHTML = Object.entries(explorer?.stats || {})
    .map(
      ([k, v]) =>
        '<div class="tile"><span>' +
        esc(k) +
        " · explorer</span><strong>" +
        esc(v.value) +
        "</strong><small>" +
        esc(v.detail) +
        "</small></div>",
    )
    .join("");
  const start =
    Date.now() -
    { totalDay: 1, totalWeek: 7, totalMonth: 30, totalAll: 100000 }[
      $("range").value
    ] *
      86400000;
  const items =
    $("metric").value === "volume"
      ? Object.entries(explorer?.daily || {})
          .map(([k, v]) => [Date.parse(k) * 1000, v])
          .filter(([t]) => t >= start * 1000 - 86400000000)
          .sort((a, b) => a[0] - b[0])
      : p?.data?.find(([k]) => k === $("range").value)?.[1]?.[
          $("metric").value
        ] || [];
  const vals = items.map((row) => Number(row[1]));
  const lo = Math.min(...vals),
    hi = Math.max(...vals);
  $("chart").innerHTML = vals.length
    ? "<p>" +
      usd(vals.at(-1)) +
      " · " +
      esc(new Date(items.at(-1)[0] / 1000).toUTCString()) +
      '</p><svg viewBox="0 0 540 160" preserveAspectRatio="none" role="img" aria-label="Account history"><polyline fill="none" stroke="var(--arc)" stroke-width="2" points="' +
      vals
        .map((v, i) =>
          [
            (540 * i) / Math.max(1, vals.length - 1),
            150 - ((v - lo) * 140) / (hi - lo || 1),
          ].join(","),
        )
        .join(" ") +
      '"/></svg><small>Range ' +
      usd(lo) +
      " – " +
      usd(hi) +
      "</small>"
    : "No history returned for this period.";
  const vol = new Map();
  fills.forEach((f) =>
    vol.set(
      f.marketDisplayName,
      (vol.get(f.marketDisplayName) || 0) + f.price * f.size,
    ),
  );
  const sets = [
    [
      [
        "Market",
        "Side",
        "Qty",
        "Entry",
        "Mark",
        "Unrealized P&L",
        "Leverage",
        "Margin",
        "Open funding",
      ],
      positions.map((f) => [
        f.marketDisplayName,
        f.side,
        num(f.size, 6),
        num(f.averageEntryPrice, 5),
        num(f.markPx, 5),
        usd(f.unrealizedPnl),
        f.leverage,
        usd(f.marginUsed),
        usd(f.cumulativeFunding?.sinceOpen),
      ]),
    ],
    [
      ["Market", "Side", "Limit", "Status", "TIF", "Remaining"],
      orders.map((f) => [
        f.marketDisplayName,
        f.side,
        num(f.price, 5),
        f.status,
        f.timeInForce,
        num(f.remainingSize, 6),
      ]),
    ],
    [
      ["Market", "Effect", "Price", "Fee", "Closed P&L", "Trade ID"],
      fills.map((f) => [
        f.marketDisplayName,
        f.positionEffect,
        num(f.price, 5),
        usd(f.fee),
        usd(f.closedPnl),
        f.tradeId,
      ]),
    ],
    [
      ["Time UTC", "Type", "Amount", "Status"],
      (explorer?.transfers || []).map((t) => [
        t.createdAt ? new Date(t.createdAt / 1000).toUTCString() : "—",
        t.type,
        t.amount,
        t.status,
      ]),
    ],
    [
      ["Market", "Traded notional"],
      [...vol].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, usd(v)]),
    ],
  ];
  const [headers, rows] = sets[$("ledger").selectedIndex];
  $("records").innerHTML = rows.length
    ? table(headers, rows)
    : "No records returned.";
  if(headers[0]==="Market")for(const cell of $("records").querySelectorAll("tbody td:first-child")){
    const ticker=cell.textContent, label=document.createElement("span");label.className="market-name";
    label.append(marketLogo(ticker,"https://branding.arcus.xyz/markets/branding/"+encodeURIComponent(ticker.replace(/-USD$/,""))+".png"),ticker);cell.replaceChildren(label);
  }
  $("explorer").href = "https://arcusscan.xyz/address/" + watched;
}
async function refresh() {
  const id = ++request;
  try {
    const r = await fetch("/api/account?address=" + watched, {
      cache: "no-store",
      signal: AbortSignal.timeout(9500),
    });
    if (!r.ok) throw Error();
    const next = await r.json();
    if (id !== request) return;
    data = next;
    updateFills(next.fills?.fills);
    render();
    $("sync").textContent =
      "Public Arcus data · checked " +
      new Date(next.checked).toLocaleTimeString() +
      " · refreshes every 12s" +
      ["account", "fills", "portfolio", "orders"]
        .filter((k) => !next[k])
        .map((k) => " · " + k + " unavailable")
        .join("");
  } catch {
    if (id === request)
      $("sync").textContent =
        "Feed unavailable · last displayed values may be stale.";
  }
}
$("tracker").onsubmit = (e) => {
  e.preventDefault();
  watched = $("address").value;
  studio.reset();
  updateFills = fillTape($("activity"));
  $("activity").textContent = "Loading fills…";
  data = null;
  explorer = null;
  render();
  refresh();
  explorerRefresh();
};
for (const id of ["range", "ledger", "metric"]) $(id).onchange = render;
render();
setInterval(() => {
  if (!document.hidden && !$("main").hidden && ["#account","#ledger-panel","#studio"].includes(location.hash)) explorerRefresh();
}, 60000);
setInterval(() => {
  if (!document.hidden && !$("main").hidden && ["#account","#ledger-panel","#studio"].includes(location.hash)) refresh();
}, 12000);
const fields = [
  ["name", "Agent name", "text", "", null],
  [
    "strategy",
    "Strategy",
    ["Cross-venue lead"],
    null,
  ],
  [
    "market",
    "Instrument",
    ["NEAR-USD", ...Object.keys(terminalSymbols).filter(m=>m!=="NEAR-USD").sort()],
  ],
  [
    "direction",
    "Permitted sides",
    ["Long and short", "Long only", "Short only"],
  ],
  ["edge", "Minimum basis · bp", "number", 8, 0, 10000],
  ["slip", "Slippage allowance · bp", "number", 2, 0, 10000],
  ["fee", "Round-trip fee budget · bp", "number", 2.25, 0, 10000],
  ["fresh", "Maximum quote age · ms", "number", 500, 1, 3000],
  [
    "condition",
    "Venue agreement",
    ["Both reference venues", "Either reference venue"],
  ],
  ["drawdown", "Maximum drawdown · %", "number", 5, 0.01, 100],
  ["loss", "Daily loss ceiling · USD", "number", 25, 0.01, 1000000],
  ["allocation", "Shadow allocation · USD", "number", 250, 1, 10000000],
  ["size", "Order cap · USD", "number", 50, 0.01, 1000000],
  ["lev", "Leverage ceiling", "number", 1, 1, 100],
  ["order", "Order policy", ["Post only", "Limit IOC"]],
  ["rest", "Resting window · ms", "number", 100, 1, 60000],
  ["cool", "Signal cooldown · seconds", "number", 10, 1, 86400],
  ["source", "Copy source · EVM address", "text", watched],
];
const config = $("config");
function fieldsHtml(group) {
  return group
    .map(
      ([k, label, type, value, min, max]) =>
        "<label>" +
        label +
        (Array.isArray(type)
          ? '<select name="' +
            k +
            '">' +
            type.map((x) => "<option>" + x + "</option>").join("") +
            "</select>"
          : '<input required name="' +
            k +
            '" type="' +
            type +
            '" maxlength="80" ' +
            (type === "number"
              ? 'min="' + min + '" max="' + max + '" step="any"'
              : "") +
            ' value="' +
            esc(value) +
            '">') +
        "</label>",
    )
    .join("");
}
const quick = ["strategy", "market", "allocation", "source"];
$("basics").innerHTML = fieldsHtml(fields.filter(([k]) => quick.includes(k)));
$("advanced").innerHTML = fieldsHtml(
  fields.filter(([k]) => !quick.includes(k)),
);
const form = config.elements;
form.name.required = false;
const previewWake = pixelWake($("planWake"));
let previewKey;
function setupSummary() {
  const key = form.strategy.value + "/" + form.market.value;
  if (key !== previewKey) {
    previewKey = key;
    $("planMarket").textContent = form.market.value;
    $("planStrategy").textContent = form.strategy.value;
    previewWake(form.strategy.selectedIndex);
  }
  const copy = form.strategy.value === "Copy public fills";
  form.source.parentElement.hidden = !copy;
  form.source.disabled = !copy;
  if (!copy) form.source.setCustomValidity("");
  form.name.placeholder =
    form.market.value.split("-")[0] + " · " + form.strategy.value;
  const description = copy
    ? "Watch the selected wallet for new public fills."
    : form.strategy.value === "Cross-venue lead"
      ? "Compare Arcus prices with Binance and Bybit."
      : "Watch for directional moves on the reference venues.";
  $("summary").textContent =
    description +
    " Paper allocation " +
    usd(Number(form.allocation.value)) +
    " · order cap " +
    usd(Math.min(Number(form.size.value), Number(form.allocation.value))) +
    " · drawdown limit " +
    form.drawdown.value +
    "%.";
}
config.addEventListener("input", setupSummary);
config.addEventListener("reset", () => queueMicrotask(setupSummary));
config.addEventListener(
  "invalid",
  (e) => {
    if ($("advanced").contains(e.target)) $("fine").open = true;
  },
  true,
);
setupSummary();
let draftProfile, draftMandate;
let store = null,
  agents = [],
  edit = null;
const workerStates = new Map();
const runners = new Map();
function stop(id) {
  runners.get(id)?.();
  runners.delete(id);
}
function resetAgents(keepForm = false) {
  draftProfile = draftMandate = null;
  $("mandateNotice").hidden = true;
  for (const id of [...runners.keys()]) stop(id);
  agents = [];
  edit = null;
  if (!keepForm) config.reset();
  $("saveStatus").textContent = "";
  $("connectHint").hidden = false;
  store = null;
  workerStates.clear();
  $("agents").replaceChildren();
  config.querySelector("button").disabled = true;
}
resetAgents();
function save() {
  localStorage.setItem(store, JSON.stringify(agents));
}
function list() {
  $("agents").innerHTML = agents
    .filter(a=>!["echo","vector"].includes(a.studioId) && !["Copy public fills","Autonomous directional"].includes(a.strategy) && a.arbMode!=="lead")
    .map(
      (a) =>
        '<article data-slot="' +
        esc(a.slot) +
        '"><h3>' +
        esc(a.name) +
        "</h3><p>" +
        esc(a.market) +
        " · " +
        esc(a.studioId==="vector"?"Price trend":a.venue==="scanner"?(a.arbMode==="lead"?"One-sided · CEX signal":"DEX to DEX"):a.strategy) +
        " · " +
        esc(a.direction) +
        " · order cap " +
        usd(a.size) +
        " · drawdown limit " +
        esc(a.drawdown) + "%" + (a.mandate ? " · " + esc(a.mandate.provider) + " " + esc(a.mandate.posture) +
          " through " + esc(new Date(a.mandate.until).toLocaleTimeString()) : "") +
        '</p><div class="controls">' +
        (a.venue && a.venue!=="arcus" ? (a.studioId==="relay"?["Manage venue agent","Start hosted BTC shadow","Hosted status","Pause hosted shadow"]:["Manage venue agent"]) : [
          "Edit",
          "Start worker",
          "Worker status",
          "Pause worker",
          "Observe",
          "Pause",
        ])
          .map(
            (action) =>
              '<button data-action="' + action + '">' + action + "</button>",
          )
          .join("") +
        '</div><p class="safeaddr"></p><p class="decision" role="status">' +
        esc(a.last || (a.studioId==="relay"?"Check hosted status for the latest observation.":"Observation paused.")) +
        "</p></article>",
    )
    .join("");
}
function signalState(node, state) {
  if (!node || node.dataset.state === state) return;
  node.dataset.state = state;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    node.animate([{ borderInlineStartColor: "var(--arc)", backgroundColor: "var(--pale)" },
      { borderInlineStartColor: "transparent", backgroundColor: "transparent" }], 850);
}
function observe(a) {
  if (a.mandate) {
    const result = $("agents").querySelector('[data-slot="' + a.slot + '"] .decision');
    result.textContent = "Use Start worker for mandate-gated shadow execution.";
    return;
  }
  stop(a.slot);
  const node = () =>
    $("agents").querySelector('[data-slot="' + a.slot + '"] .decision');
  let last = 0;
  function say(s) {
    a.last = s;
    const target = node();
    if (target) {
      signalState(target, s.split(" · ")[0]);
      if (target.textContent !== s) target.textContent = s;
    }
  }
  if (a.strategy === "Copy public fills") {
    let active = true,
      watermark = Date.now() * 1000,
      busy = false;
    async function read() {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch("/api/account?address=" + a.source);
        const j = await r.json();
        if (!active) return;
        if (!j.fills) throw Error();
        const trades = (j.fills.fills || [])
          .filter((f) => f.createdAt > watermark)
          .sort((x, y) => x.createdAt - y.createdAt);
        for (const f of trades) {
          watermark = Math.max(watermark, f.createdAt);
          if (f.marketDisplayName !== a.market || !allowed(f.side, a.direction))
            continue;
          if (Date.now() - last < a.cool * 1000) continue;
          last = Date.now();
          say(
            "Observed " +
              f.side +
              " · " +
              f.marketDisplayName +
              " at " +
              f.price +
              " · " +
              f.tradeId +
              " · " +
              new Date().toLocaleTimeString(),
          );
        }
      } catch {
        if (active) say("Wallet feed unavailable.");
      } finally {
        busy = false;
      }
    }
    say("Watching new public fills while this page is open.");
    const timer = setInterval(read, 5000);
    read();
    runners.set(a.slot, () => {
      active = false;
      clearInterval(timer);
    });
    return;
  }
  const stream = new EventSource(
    "/api/books?market=" + encodeURIComponent(a.market),
  );
  let prev = null;
  say("Waiting for fresh books.");
  stream.onerror = () => {
    prev = null;
    say("Market feed reconnecting.");
  };
  stream.onmessage = (e) => {
    const p = JSON.parse(e.data),
      qs = ["Arcus", "Binance", "Bybit"].map((k) => p.books[k]);
    if (
      qs.some(
        (q) =>
          !q?.valid ||
          p.time - q.receivedAtMs > a.fresh ||
          Math.abs(p.time - q.eventUs / 1000) > a.fresh,
      )
    ) {
      prev = null;
      say("Holding · stale or missing quote");
      return;
    }
    const prices = qs.map((q) => (q.ask + q.bid) / 2);
    const vals = prices
      .slice(1)
      .map((x, i) =>
        a.strategy === "Cross-venue lead"
          ? (x / prices[0] - 1) * 10000
          : prev
            ? (x / prev[i + 1] - 1) * 10000
            : 0,
      );
    prev = prices;
    const cost = Number(a.edge) + Number(a.fee) + Number(a.slip);
    const signal = [1, -1].find(
      (s) =>
        allowed(s > 0 ? "BUY" : "SELL", a.direction) &&
        (a.condition === "Both reference venues"
          ? vals.every((v) => s * v > cost)
          : vals.some((v) => s * v > cost)),
    );
    if (signal && Date.now() - last >= a.cool * 1000) {
      last = Date.now();
      say(
        "Shadow signal · " +
          (signal > 0 ? "long" : "short") +
          " · " +
          new Date(p.time).toLocaleTimeString() +
          " · reference moves " +
          vals.map((v) => num(v, 2) + " bp").join(" / "),
      );
    } else if (!last)
      say(
        "Holding · required " +
          num(cost) +
          " bp · " +
          new Date(p.time).toLocaleTimeString(),
      );
  };
  runners.set(a.slot, () => stream.close());
}
function allowed(side, policy) {
  return (
    policy === "Long and short" ||
    (side === "BUY" && policy === "Long only") ||
    (side === "SELL" && policy === "Short only")
  );
}
config.onsubmit = (e) => {
  e.preventDefault();
  if (!store) return;
  const a = Object.fromEntries(new FormData(config));
  a.source ??= watched;
  if (
    a.strategy === "Copy public fills" &&
    !/^0x[a-f\d]{40}$/i.test(a.source)
  ) {
    config.elements.source.setCustomValidity("Enter a valid EVM address.");
    config.reportValidity();
    return;
  }
  if (draftProfile && a.strategy === draftProfile.mode) a.studioId = draftProfile.id;
  if (draftMandate) {
    if (a.market !== draftMandate.market || a.strategy !== draftProfile?.mode || draftMandate.until <= Date.now()) {
      $("saveStatus").textContent = "This mandate expired or its market or strategy changed. Review a new proposal.";
      return;
    }
    a.mandate = draftMandate;
  }
  a.name = a.name.trim() || form.name.placeholder;
  a.slot =
    edit || BigInt("0x" + crypto.randomUUID().replaceAll("-", "")).toString();
  stop(a.slot);
  agents = [...agents.filter((x) => x.slot !== a.slot), a];
  save();
  list();
  edit = null;
  config.reset();
  draftProfile = draftMandate = null;
  $("mandateNotice").hidden = true;
  studio.refresh();
  $("fine").open = false;
  $("saveStatus").textContent =
    a.name + " saved. Choose Observe below to watch live signals.";
};
config.elements.source.oninput = () =>
  config.elements.source.setCustomValidity("");
let owner;
function newSlot() {
  return BigInt("0x" + crypto.randomUUID().replaceAll("-", "")).toString();
}
function defaultPlan(p) {
  const defaults = Object.fromEntries(fields.map(([k,,type,value]) => [k,
    String(Array.isArray(type) ? type[0] : value ?? "")]));
  return {...defaults,...(["relay","vector"].includes(p.id)?{venue:"scanner",arbMode:p.id==="vector"?"lead":"paired",market:"ALL-USD",order:"Limit IOC"}:{}), studioId:p.id,name:p.name,strategy:p.mode,source:watched};
}
const planFor = p => agents.findLast(a => a.studioId===p.id) || defaultPlan(p);
function showDraft() {
  $("mandateNotice").hidden=!draftMandate;
  if(draftMandate) $("mandateNotice").textContent = "Review " + draftMandate.provider + " mandate · " +
    draftMandate.posture + " · " + draftMandate.market + " · ends " + new Date(draftMandate.until).toLocaleTimeString() +
    ". Save as a shadow slot, then sign Start worker to activate.";
}
function summarizeAccount(d) {
  if(!d) return null;
  return {checked:d.checked,equity:d.account?.equity,freeCollateral:d.account?.freeCollateral,netDeposits:d.account?.netDeposits,
    positions:Object.values(d.account?.positions || {}).slice(0,32).map(p=>[p.marketDisplayName,p.side,p.size,p.markPx,p.unrealizedPnl]),
    positionColumns:["market","side","size","mark","unrealizedPnl"],
    lifetimeVolume:d.portfolio?.lifetimeVolume, fills:d.fills?.fills?.slice(0,24).map(f=>[f.createdAt,f.marketDisplayName,f.side,f.size,f.price,f.role,f.fee,f.closedPnl]),
    fillColumns:["timeUs","market","side","size","price","role","fee","closedPnl"],
    orders:d.orders?.orders?.slice(0,20).map(o=>[o.marketDisplayName,o.side,o.price,o.status,o.remainingSize]),
    orderColumns:["market","side","price","status","remainingSize"]};
}
const studio = initStudio({
  getOwner:()=>owner?.address?.toLowerCase(),getTracked:()=>watched,getPlan:planFor,openWallet,
  async sign(message) {
    if (!owner) throw Error("Connect your owner wallet.");
    const hex=Array.from(new TextEncoder().encode(message),b=>b.toString(16).padStart(2,"0")).join("");
    return owner.provider.request({method:"personal_sign",params:["0x"+hex,owner.address]});
  },
  savePlan(p,plan) {
    const old=planFor(p), next={...old,...plan,slot:old.slot||newSlot()};
    agents=[...agents.filter(a=>a.slot!==next.slot),next];save();list();
  },
  async getContext(signal) {
    const address=owner?.address, chain=owner?.chain, tracked=watched;
    const trackedAccount=summarizeAccount(data);
    let ownerAccount=null;
    if(address?.toLowerCase()===tracked.toLowerCase()) ownerAccount=trackedAccount;
    else if(address) {
      try {
        const r=await fetch("/api/account?address="+encodeURIComponent(address),{signal:AbortSignal.any([signal,AbortSignal.timeout(4500)])});
        if(r.ok) ownerAccount=summarizeAccount(await r.json());
      } catch { /* Missing account data is explicit. */ }
    }
    return {tracked,trackedAccount,owner:address||null,ownerChain:chain||null,ownerAccount,
      accountFeed:$("sync").textContent,
      history:{metric:$("metric").value,range:$("range").value,summary:$("chart").textContent},
      explorer:explorer?{checked:explorer.checked,stats:explorer.stats,tags:explorer.tags,
        transfers:explorer.transfers?.slice(0,10).map(t=>[t.createdAt,t.type,t.amount,t.status])}:null,
      workerStates:[...workerStates].map(([slot,value])=>({slot,...value}))};
  },
  configure(p, mandate) {
    if(mandate && !owner){openWallet();return;}
    const plan=planFor(p);
    draftProfile=p;draftMandate=mandate || null;edit=mandate?null:plan.slot;
    for (const [k] of fields) form[k].value=plan[k] ?? "";
    if(mandate) {form.name.value=p.name+" · "+mandate.posture;form.market.value=mandate.market;}
    location.hash="setup";showWorkspace();showDraft();setupSummary();$("setup").scrollIntoView();form.strategy.focus({preventScroll:true});
  }
});
window.addEventListener("ownerchange", async ({ detail }) => {
  resetAgents(!owner);
  owner = detail;
  $("profileAddress").textContent=detail?.address || "Reconnect your wallet to manage this profile.";
  $("vaultTitle").textContent=detail?"Your account":"Sign in to PerpWake";
  $("walletPicker").hidden=Boolean(detail);
  $("changeWallet").hidden=!detail;
  studio.reset();
  if (!detail) return;
  store = "perpwake.agents.v1." + detail.address.toLowerCase();
  try {
    agents = JSON.parse(localStorage.getItem(store) || "[]").filter((a) =>
      /^\d+$/.test(a.slot),
    );
  } catch {}
  for (const profile of profiles) {
    if (!agents.some(a => a.studioId === profile.id)) {
      agents.push({...defaultPlan(profile), slot:newSlot()});
    }
  }
  save();
  studio.refresh();
  config.querySelector("button").disabled = false;
  list();
  $("connectHint").hidden = true;
});
$("agents").onclick = (e) => {
  const action = e.target.dataset.action;
  if (!action) return;
  const row = e.target.closest("article"),
    a = agents.find((x) => x.slot === row.dataset.slot);
  if (!a) return;
  if(action==="Manage venue agent"){studio.openSetup(a.studioId);return;}
  const hosted=["Start hosted BTC shadow","Hosted status","Pause hosted shadow"].includes(action);
  if (hosted || ["Start worker", "Worker status", "Pause worker"].includes(action)) {
    const result = row.querySelector(".decision");
    (async () => {
      try {
        const { last, ...config } = a;
        config.allocation ??= 250;
        const command = {
          domain: "perpwake.vercel.app/shadow",
          owner: owner.address,
          slot: hosted ? "9"+a.slot : a.slot,
          time: Date.now(),
          nonce: crypto.randomUUID(),
          action: {
            "Start hosted BTC shadow":"start","Hosted status":"status","Pause hosted shadow":"pause",
            "Start worker": "start",
            "Worker status": "status",
            "Pause worker": "pause",
          }[action],
          config: hosted ? {kind:"hosted-relay",size:a.size,allocation:config.allocation,drawdown:a.drawdown,loss:a.loss} : config,
        };
        const message = JSON.stringify(command),
          hex =
            "0x" +
            Array.from(new TextEncoder().encode(message), (v) =>
              v.toString(16).padStart(2, "0"),
            ).join("");
        const signature = await owner.provider.request({
          method: "personal_sign",
          params: [hex, owner.address],
        });
        const r = await fetch("/api/shadow", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, signature }),
        });
        const j = await r.json();
        if (!r.ok) throw Error(j.error);
        if (owner?.address !== command.owner || !agents.includes(a)) return;
        workerStates.set(a.slot,{checked:Date.now(),state:j.state});
        studio.refresh();
        signalState(result, j.state ? j.state.halt || "running" : "absent");
        result.textContent = j.state
          ? (hosted ? "BTC · Aster / Lighter · fresh books " + (j.state.venues?.length || 0) + "/2" + (j.state.venues?.length ? " ("+j.state.venues.join(", ")+")" : "") + (j.state.observedAt ? " · "+new Date(j.state.observedAt).toLocaleTimeString() : "") + " · " : "Shadow worker · ") +
            (j.state.halt || "running") +
            " · shadow balance " +
            usd(j.state.cash) +
            " · " +
            j.state.events +
            " events"
          : "No worker for this configuration.";
      } catch (e) {
        result.textContent = e.message;
      }
    })();
    return;
  }
  if (action === "Edit") {
    draftProfile = profiles.find(p => p.id === a.studioId);
    draftMandate = a.mandate;
    showDraft();
    edit = a.slot;
    for (const [key] of fields) config.elements[key].value = a[key];
    setupSummary();
    location.hash="setup";showWorkspace();config.scrollIntoView();
    return;
  }
  if (action === "Observe") {
    observe(a);
    return;
  }
  if (action === "Pause") {
    stop(a.slot);
    signalState(row.querySelector(".decision"), "Paused");
    a.last = "Paused.";
    row.querySelector(".decision").textContent = a.last;
    return;
  }
};
const privyId = process.env.PRIVY_APP_ID;
$("emailConnect").hidden = !privyId;
$("emailConnect").onclick = async () => {
  const trigger=$("emailConnect");
  trigger.disabled=true;
  walletDialog.close();
  try {
    const {emailWallet}=await import("./email-wallet.js");
    const {provider,logout,getAccessToken}=await emailWallet(privyId);
    if(!walletDialog.open)walletDialog.showModal();
    await offerEmail(provider,logout,getAccessToken);
  } catch {
    if(!walletDialog.open)walletDialog.showModal();
    $("walletStatus").textContent="Email sign-in did not finish. Try again.";
  } finally {trigger.disabled=false;}
};

for(const key of ["drawdown","lev"]){
  const number=form[key], slider=document.createElement("input");
  slider.type="range";slider.min=number.min;slider.max=number.max;slider.step=key==="lev"?"1":"0.01";
  slider.setAttribute("aria-label",key==="lev"?"Adjust leverage ceiling":"Adjust maximum drawdown");
  number.parentElement.after(slider);slider.value=number.value;
  slider.oninput=()=>{number.value=slider.value;number.dispatchEvent(new Event("input",{bubbles:true}));};
  number.oninput=()=>{slider.value=number.value;};
  $("fine").addEventListener("toggle",()=>slider.value=number.value);
}
function showWorkspace(){
  const hash=location.hash;
  const tab=hash==="#ledger-panel"?"#account":["#watch","#studio","#account","#setup","#profile"].includes(hash)?hash:"#agents";
  for(const [id,section] of Object.entries({strategyDesk:"#watch",agentDesk:"#agents",studio:"#studio",account:"#account",accountHistory:"#account","ledger-panel":"#account",setup:"#setup"})) $(id).hidden=section!==tab;
  for(const link of document.querySelectorAll(".desk-jumps a")) {link.toggleAttribute("data-current",link.hash===tab);if(link.hash===tab)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");}
  if((tab==="#account" || tab==="#studio") && !$("main").hidden){render();refresh();explorerRefresh();}
  syncMonitor();
  const profile=location.hash==="#profile";
  $("profile").hidden=!profile;
  $("tradeWorkspace").hidden=profile;
  const nav=document.querySelector('nav[aria-label="Primary"]');
  for(const link of nav.querySelectorAll("a")){
    if(link.hash==="#profile"?profile:link.getAttribute("href")==="./dashboard.html" && !profile)link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
}
$("profileWallet").onclick=openWallet;
$("profileSetup").onclick=()=>studio.openSetup($("profileAgent").value);
const syncMonitor=createMonitor($("agentDesk"));
new MutationObserver(showWorkspace).observe($("main"),{attributes:true,attributeFilter:["hidden"]});
document.addEventListener("visibilitychange",syncMonitor);
window.addEventListener("hashchange",showWorkspace);
showWorkspace();

import {setupHosted} from "./assets/hosted-profile.js";
setupHosted(()=>owner,()=>agents.findLast(plan=>plan.studioId==="relay"));
