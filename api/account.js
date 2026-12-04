const paths = ["account", "portfolio", "fills", "orders"];
export default async function handler(req, res) {
  const address = req.query.address;
  if (
    req.method !== "GET" ||
    typeof address !== "string" ||
    !/^0x[0-9a-f]{40}$/i.test(address)
  )
    return res.status(400).json({ error: "Expected an EVM address" });
  const results = await Promise.all(
    paths.map(async (name) => {
      try {
        const r = await fetch(
          "https://api.arcus.xyz/v1/" +
            name +
            "?address=" +
            address +
            "&accountIndex=0" +
            (["fills", "orders"].includes(name) ? "&limit=100" : ""),
          { signal: AbortSignal.timeout(7000) },
        );
        if (!r.ok) throw Error();
        return await r.json();
      } catch {
        return null;
      }
    }),
  );
  res.setHeader("Cache-Control", "no-store");
  return res
    .status(results.some(Boolean) ? 200 : 502)
    .json({
      address,
      checked: Date.now(),
      ...Object.fromEntries(paths.map((p, i) => [p, results[i]])),
    });
}
