// Square icons from the official exchange sites; CCXT provides the remaining venue marks.
const marks = {
  Arcus: "https://assets.arcus.xyz/arcus_logo.png",
  Aster:
    "https://static.asterdexstatic.com/cloud-futures/static/images/aster/favicon-32x32.png",
  Hyperliquid: "https://app.hyperliquid.xyz/favicon-32x32.png",
  Paradex: "https://app.paradex.trade/static/favicon-cyan.png",
  Lighter: "https://app.lighter.xyz/favicon-32x32.png",
  dYdX: "https://dydx.trade/favicon.svg",
  Binance:
    "https://github.com/user-attachments/assets/e9419b93-ccb0-46aa-9bff-c883f096274b",
  Bybit:
    "https://github.com/user-attachments/assets/97a5d0b3-de10-423d-90e1-6620960025ed",
  GRVT: "https://github.com/user-attachments/assets/cff0d37c-e594-40cb-88b3-90650ddadc18",
  ApeX: "https://github.com/user-attachments/assets/8ba7fbfa-0dd0-4ab9-8b72-ff60abe08ac6",
};
export function venueLogo(name) {
  return marks[name] ?? null;
}
export function marketLogo(name, url) {
  const mark = document.createElement("span");
  mark.className = "market-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = name.slice(0, 2);
  if (url) {
    const img = new Image();
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove());
    img.src = url;
    mark.append(img);
  }
  return mark;
}
