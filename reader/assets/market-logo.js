// Exchange marks use Arcus branding and the public logo URLs maintained by CCXT.
const ids = {
  Binance: "e9419b93-ccb0-46aa-9bff-c883f096274b",
  Bybit: "97a5d0b3-de10-423d-90e1-6620960025ed",
  Hyperliquid: "550769b3-d270-461e-9e02-8e8b8c0210b8",
  Paradex: "84628770-784e-4ec4-a759-ec2fbb2244ea",
  Aster: "5e5909d6-c4de-4435-992f-4339c80edbd7",
  GRVT: "cff0d37c-e594-40cb-88b3-90650ddadc18",
  ApeX: "8ba7fbfa-0dd0-4ab9-8b72-ff60abe08ac6",
  Lighter: "5aa1158d-0734-49fc-9155-501d94b76a0b",
  dYdX: "def0a54a-020a-4286-ba95-0f84e50a944d",
};
export function venueLogo(name) {
  return name === "Arcus"
    ? "https://assets.arcus.xyz/arcus_logo.png"
    : ids[name]
      ? "https://github.com/user-attachments/assets/" + ids[name]
      : null;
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
