// Landing page motion and live data. Everything degrades to static content.
const root = document.documentElement;
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Loader counter (only shown once per browser session).
const count = document.querySelector("[data-loader-count]");
if (count && root.classList.contains("pw-loading")) {
  const start = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - start) / 1500);
    count.textContent = String(Math.round(p * 100)).padStart(2, "0");
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  setTimeout(() => root.classList.remove("pw-loading"), 2300);
}

// Reveal on scroll.
const reveal = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add("is-in");
    reveal.unobserve(entry.target);
  }
}, { rootMargin: "0px 0px -8% 0px" });
document.querySelectorAll(".pw-reveal").forEach((node, i) => {
  node.style.transitionDelay = (i % 4) * 70 + "ms";
  reveal.observe(node);
});

// Pixel mosaic: bevelled green tiles with a travelling funding wave.
function mosaic(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let w = 0, h = 0, size = 18, visible = true, t = 0;
  const seed = [];
  function measure() {
    const scale = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    size = w < 600 ? 14 : 20;
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    seed.length = 0;
    for (let i = 0; i < 4000; i++) seed.push(Math.random());
    draw();
  }
  function draw() {
    const cols = Math.ceil(w / size), rows = Math.ceil(h / size);
    ctx.fillStyle = "#0f2617";
    ctx.fillRect(0, 0, w, h);
    for (let c = 0; c < cols; c++) {
      const wave = 0.5 + 0.5 * Math.sin(c * 0.16 - t * 1.6) * Math.cos(c * 0.045 + t * 0.4);
      const crest = rows * (0.25 + 0.6 * wave);
      for (let r = 0; r < rows; r++) {
        const n = seed[(c * 31 + r * 7) % seed.length];
        const depth = (rows - r) / rows;
        let level = Math.max(0, 1 - Math.abs(rows - r - crest) / (rows * 0.55)) * 0.9 + n * 0.12;
        if (r > rows - crest) level = Math.min(1, level + 0.35 * depth);
        const g = Math.round(70 + level * 172), red = Math.round(20 + level * 75), b = Math.round(20 + level * 24);
        const x = c * size, y = r * size;
        ctx.fillStyle = `rgb(${red},${g},${b})`;
        ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
        if (level > 0.35) {
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          ctx.fillRect(x + 1, y + 1, size - 2, 2);
          ctx.fillRect(x + 1, y + 1, 2, size - 2);
          ctx.fillStyle = "rgba(0,0,0,0.22)";
          ctx.fillRect(x + 1, y + size - 3, size - 2, 2);
        }
      }
    }
  }
  function loop() {
    if (visible && !document.hidden) { t += 0.016; draw(); }
    requestAnimationFrame(loop);
  }
  new ResizeObserver(measure).observe(canvas);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);
  measure();
  if (!still) requestAnimationFrame(loop);
}
document.querySelectorAll("[data-mosaic]").forEach(mosaic);

// Pipeline: highlight the step the packet is passing.
const steps = [...document.querySelectorAll("[data-steps] li")];
if (steps.length) {
  let i = 0;
  const tick = () => { steps.forEach((s, k) => s.classList.toggle("is-active", k === i)); i = (i + 1) % steps.length; };
  tick();
  if (!still) setInterval(tick, 1000);
}

// Ticking hashes in the proof illustration.
const hashes = [...document.querySelectorAll("[data-hash]")];
const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) => b.toString(16).padStart(2, "0")).join("") + "…";
if (hashes.length && !still) {
  let k = 0;
  setInterval(() => { hashes[k % hashes.length].textContent = hex(); k++; }, 1000);
}

// Live funding radar (shared module).
import("./funding-radar.js").then(({ mountFundingRadar }) => {
  document.querySelectorAll("[data-funding-radar]").forEach((el) => mountFundingRadar(el, { limit: Number(el.dataset.limit) || 8 }));
});
const pct = (x) => (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(1) + "%";
let liveRows = [], liveFeed = false;
window.addEventListener("fundingradar", (e) => { liveRows = e.detail.rows; liveFeed = e.detail.live; });

// Agent log preview: plays the agent's decision loop on the radar's rates.
const log = document.querySelector("[data-agent-log]");
const logSource = document.querySelector("[data-log-source]");
if (log) {
  let n = 0;
  const line = () => {
    const rows = liveRows.length ? liveRows : [{ coin: "BTC", hl: 10.9 }, { coin: "ETH", hl: 13.1 }];
    const r = rows[n % rows.length];
    const kinds = [
      ["SCAN", "", `${r.coin} funding ${pct(r.hl)}/yr on Hyperliquid`],
      ["COST", "", `${r.coin} fees+spread ${(4 + (n % 5) * 1.3).toFixed(1)}bp round trip`],
      Math.abs(r.hl) > 12 ? ["GATE", "", `${r.coin} carry clears limits · model review`] : ["HOLD", "hold", `${r.coin} edge below threshold`],
      ["PROOF", "proof", `fingerprint ${hex()} → HCS`],
    ];
    const [tag, cls, text] = kinds[n % kinds.length];
    const li = document.createElement("li");
    li.innerHTML = `<time>${new Date().toISOString().slice(11, 19)}</time><b class="${cls}">${tag}</b><span></span>`;
    li.querySelector("span").textContent = text;
    log.append(li);
    while (log.children.length > 11) log.firstElementChild.remove();
    if (logSource && !logSource.textContent.includes("journal")) logSource.textContent = liveFeed ? "· preview on live rates" : "· preview";
    n++;
  };
  for (let i = 0; i < 6; i++) line();
  let timer = still ? 0 : setInterval(line, 1400);
  // Prefer the agent's real decisions from its Hedera testnet journal.
  fetch("/api/agent/report", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((report) => {
    const entries = (report?.decisions || []).map((d) => { try { return { ...d, body: JSON.parse(d.message) }; } catch { return null; } })
      .filter((d) => d?.body?.v === 1).reverse();
    if (!entries.length) return;
    clearInterval(timer);
    log.replaceChildren();
    for (const d of entries.slice(-11)) {
      const a = (d.body.act || [])[0] || ["WAIT", "-", "", "", 0];
      const li = document.createElement("li");
      const kind = a[0] === "ENTER" ? "" : a[0] === "EXIT" ? "hold" : a[0] === "WAIT" ? "hold" : "proof";
      li.innerHTML = `<time>${new Date(Number(String(d.time).split(".")[0]) * 1000).toISOString().slice(11, 19)}</time><b class="${kind}">${a[0]}</b><span></span>`;
      li.querySelector("span").textContent = `${a[1]} ${a[2] ? a[2] + "/" + a[3] + " " : ""}${pct(Number(a[4]) || 0)} · #${d.sequence} HCS`;
      log.append(li);
    }
    if (logSource) logSource.textContent = "· live Hedera journal";
  }).catch(() => {});
}
