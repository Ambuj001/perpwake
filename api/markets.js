const fields = [
  "marketDisplayName",
  "fullAssetName",
  "baseAsset",
  "category",
  "status",
  "markPrice",
  "volume24hNotional",
  "openInterest",
  "fundingRate",
  "minOrderNotional",
];
async function get(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(7500) });
  if (!response.ok) throw Error("Market source unavailable");
  return response.json();
}
export default async function markets(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  const [perps, spot, metadata] = await Promise.allSettled([
    get("https://api.arcus.xyz/v1/markets").then((j) =>
      j.markets.map((m) => ({
        ...Object.fromEntries(fields.map((k) => [k, m[k]])),
        product: "Perpetual",
      })),
    ),
    get("https://router.spot.arcus.xyz/v1/tokens").then((j) =>
      j.map((t) => ({
        marketDisplayName: t.symbol,
        fullAssetName: t.name,
        baseAsset: t.symbol,
        category: t.category,
        product: "Spot",
        address: t.address,
        status: t.restricted ? "Restricted" : "Listed",
      })),
    ),
    get("https://indexer.spot.arcus.xyz/token-metadata").then(
      (j) =>
        new Map(
          j.tokens
            .filter(
              (t) =>
                t.chainId === "robinhood" &&
                /^\/token-images\/[a-f\d]+$/i.test(t.imageUrl),
            )
            .map((t) => [
              t.address.toLowerCase(),
              "https://indexer.spot.arcus.xyz" + t.imageUrl,
            ]),
        ),
    ),
  ]);
  if (perps.status === spot.status && spot.status === "rejected")
    return res.status(502).json({ error: "Arcus catalogs unavailable." });
  for (const m of [...(perps.value ?? []), ...(spot.value ?? [])]) {
    const ticker =
      m.product === "Perpetual"
        ? m.marketDisplayName.replace(/-USD$/, "")
        : m.baseAsset;
    m.logo =
      metadata.value?.get(m.address?.toLowerCase()) ??
      (["meme", "pToken"].includes(m.category) ||
      !/^[-.A-Za-z0-9]{1,22}$/.test(ticker)
        ? null
        : "https://branding.arcus.xyz/markets/branding/" + ticker + ".png");
  }
  res.setHeader("Cache-Control", "s-maxage=5");
  res.json({
    checked: Date.now(),
    missing: [
      ...(perps.status === "rejected" ? ["perpetuals"] : []),
      ...(spot.status === "rejected" ? ["spot"] : []),
    ],
    markets: [...(perps.value || []), ...(spot.value || [])],
  });
}
