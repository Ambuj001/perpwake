(() => {
  const key = "perpwake.appearance";
  const root = document.documentElement;
  function apply(value) {
    const dark = value !== "light";
    root.dataset.theme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#151b1b" : "#f3f1ea");
    const control = document.getElementById("appearance");
    if (control) {
      control.setAttribute("aria-pressed", String(dark));
      control.textContent = dark ? "☾  Dark" : "☼  Light";
    }
  }
  let saved;
  try {
    saved = localStorage.getItem(key);
  } catch {}
  apply(saved);
  function tick() {
    const now = new Date();
    const text = now.toISOString().slice(11, 16) + " UTC";
    for (const node of document.querySelectorAll("[data-clock]")) node.textContent = text;
  }
  document.addEventListener("DOMContentLoaded", () => {
    apply(root.dataset.theme);
    tick();
    setInterval(tick, 15000);
    document.getElementById("appearance").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      apply(next);
      try {
        localStorage.setItem(key, next);
      } catch {}
    });
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
