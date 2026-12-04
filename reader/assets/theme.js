(() => {
  const key = "perpwake.appearance";
  const root = document.documentElement;
  function apply(value) {
    const dark = value === "dark";
    root.dataset.theme = dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#101722" : "#ffffff");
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
  document.addEventListener("DOMContentLoaded", () => {
    apply(root.dataset.theme);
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
