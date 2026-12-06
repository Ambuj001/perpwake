import { QUOTE_DISPLAY_MS } from "./quote-display.js";
import { pixelWake } from "./pixel-wake.js";
const byId = (id) => document.getElementById(id);
pixelWake(byId("heroWake"));
const replayWake = pixelWake(byId("orderWake"));
const play = byId("playWalk");
try {
  const response = await fetch("./assets/ant-shadow-result.json");
  if (!response.ok) throw Error();
  const { orders } = await response.json();
  const order = orders[0];
  const rows = [
    [
      "Signal",
      "Limit " + order.px.toFixed(3),
      "The agent chose a " +
        order.side.toLowerCase() +
        " limit on Arcus using the two reference feeds.",
    ],
    [
      "Post",
      "+" + (order.arrival - order.decision) + " ms",
      "The virtual order arrived after the modeled send delay and passed the post-only check.",
    ],
    [
      "Outcome",
      order.filled ? "Shadow fill" : "Expired",
      "After " +
        (order.expiry - order.arrival) +
        " ms of resting time, " +
        (order.touched
          ? "the tape reached the limit."
          : "the tape showed no opposing trade at or through the limit."),
    ],
  ];
  let active = 0,
    timer;
  function pause() {
    clearInterval(timer);
    timer = null;
    play.textContent = "Play walkthrough";
  }
  function show(index) {
    active = index;
    replayWake(index);
    byId("reading").textContent = rows[index][1];
    byId("explain").textContent = rows[index][2];
    for (const [i, b] of [...byId("stages").children].entries())
      b.setAttribute("aria-pressed", String(i === index));
  }
  rows.forEach(([label], i) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = () => {
      pause();
      show(i);
    };
    byId("stages").append(button);
  });
  play.disabled = false;
  show(0);
  play.onclick = () => {
    if (timer) {
      pause();
      return;
    }
    show(0);
    play.textContent = "Pause";
    timer = setInterval(() => {
      show(active + 1);
      if (active === rows.length - 1) pause();
    }, 1900);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
} catch {
  byId("reading").textContent = "Recording unavailable";
  byId("explain").textContent =
    "Open the full audit to inspect the order journal.";
}

const peek = byId("livePeek");
let stream, clock, sample;
function closeFeed() {
  stream?.close();
  stream = null;
  clearInterval(clock);
  sample = null;
}
function paintQuotes() {
  const now = Date.now();
  const values = ["Arcus", "Binance", "Bybit"].map((venue) => {
    const quote = sample?.books[venue];
    const age = quote
      ? sample.time - quote.eventUs / 1000 + (now - sample.received)
      : Infinity;
    const ready =
      quote?.valid &&
      stream?.readyState === EventSource.OPEN &&
      now - sample.received < 3000 &&
      age >= -500 &&
      age < 3000;
    const row = document.createElement("div");
    const label = document.createElement("span");
    label.textContent = venue;
    const value = document.createElement("strong");
    value.textContent = ready ? quote.bid.toFixed(3) : "—";
    row.append(label, value);
    return row;
  });
  byId("peekRows").replaceChildren(...values);
  byId("peekStatus").textContent =
    "Live best bids · Arcus USD / reference venues USDT · stale quotes hidden";
}
function syncFeed() {
  closeFeed();
  if (!peek.open || document.hidden) return;
  stream = new EventSource("/api/books?market=ANT-USD");
  stream.onmessage = (e) => {
    try {
      const p = JSON.parse(e.data);
      if (p.market === "ANT-USD") sample = { ...p, received: Date.now() };
    } catch {
      sample = null;
    }
  };
  stream.onerror = () => {
    sample = null;
  };
  paintQuotes();
  clock = setInterval(paintQuotes, QUOTE_DISPLAY_MS);
}
peek.addEventListener("toggle", syncFeed);
document.addEventListener("visibilitychange", syncFeed);
window.addEventListener("pagehide", closeFeed);
window.addEventListener("pageshow", syncFeed);
