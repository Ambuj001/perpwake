import { marketLogo } from "./market-logo.js";
const root = document.querySelector("#arcusDirectory");
if (root) {
  const input = root.querySelector("input"),
    rows = root.querySelector("tbody"),
    status = root.querySelector("output");
  const more = document.createElement("button");
  more.type = "button";
  more.textContent = "Show more markets";
  root.append(more);
  let markets = [],
    missing = [],
    checked = 0,
    failed = false,
    request,
    limit = 12;
  const numbers = new Intl.NumberFormat("en", { maximumSignificantDigits: 7 });
  function paint() {
    const q = input.value.trim().toLowerCase();
    const visible = markets.filter((m) =>
      [m.marketDisplayName, m.product, m.fullAssetName, m.category].some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(q),
      ),
    );
    rows.replaceChildren(
      ...visible.slice(0, limit).map((m) => {
        const tr = document.createElement("tr"),
          td = tr.insertCell(),
          label = document.createElement("span");
        label.className = "market-name";
        label.append(
          marketLogo(m.marketDisplayName, m.logo),
          m.marketDisplayName,
        );
        td.append(label);
        for (const v of [
          m.product,
          m.fullAssetName,
          m.status,
          ...[m.markPrice, m.volume24hNotional, m.openInterest].map((x) =>
            x != null && Number.isFinite(Number(x))
              ? numbers.format(Number(x))
              : null,
          ),
        ])
          tr.insertCell().textContent = v ?? "—";
        const a = document.createElement("a");
        a.textContent = m.product === "Spot" ? "Arcus ↗" : "Book ↗";
        a.href =
          m.product === "Spot"
            ? "https://app.arcus.xyz/trade/spot/" +
              encodeURIComponent(m.baseAsset)
            : "./terminal.html?market=" +
              encodeURIComponent(m.marketDisplayName) +
              "#live";
        const chat = document.createElement("a");
        chat.href =
          "./dashboard.html?listing=" +
          encodeURIComponent(m.product + "/" + m.marketDisplayName) +
          "#studio";
        chat.textContent = "Ask agent";
        tr.insertCell().append(a, " · ", chat);
        return tr;
      }),
    );
    more.hidden = visible.length <= limit;
    status.textContent =
      (failed
        ? "Feed unavailable · "
        : missing.length
          ? missing.join(", ") + " unavailable · "
          : "") +
      (checked
        ? Math.min(limit, visible.length) +
          " of " +
          visible.length +
          " markets · " +
          new Date(checked).toLocaleTimeString()
        : "Waiting for Arcus");
  }
  async function load() {
    if (document.hidden || root.hidden || request) return;
    request = new AbortController();
    try {
      const r = await fetch("/api/markets", {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      });
      if (!r.ok) throw Error();
      const j = await r.json();
      markets = j.markets;
      missing = j.missing || [];
      checked = j.checked;
      failed = false;
    } catch {
      failed = true;
    } finally {
      request = null;
      paint();
    }
  }
  more.onclick = () => {
    limit += 24;
    paint();
  };
  input.oninput = () => {
    limit = 12;
    paint();
  };
  load();
  setInterval(load, 15000);
  new MutationObserver(() => {
    if (!root.hidden) load();
  }).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", load);
}
