const endpoint = "https://edgex-prod-v2.edgex.exchange/api/v2/public/";
let catalog,
  expires = 0;
async function read(path) {
  const response = await fetch(endpoint + path, {
    signal: AbortSignal.timeout(3500),
    cache: "no-store",
  });
  if (!response.ok) throw Error("edgeX unavailable");
  const result = await response.json();
  if (result.code !== "SUCCESS") throw Error("edgeX rejected request");
  return result;
}
export function contracts() {
  if (!catalog || Date.now() >= expires) {
    expires = Date.now() + 300000;
    catalog = read("meta/getMetaData")
      .then((j) =>
        j.data.contractList.filter(
          (m) =>
            m.enableTrade &&
            m.enableOpenPosition &&
            !m.isStock &&
            !m.isFx &&
            m.contractName.endsWith("USDC"),
        ),
      )
      .catch((e) => {
        catalog = null;
        throw e;
      });
  }
  return catalog;
}
export function edgeBook(base, set, clear) {
  let stop = false,
    timer,
    previous,
    at;
  async function poll() {
    try {
      const m = (await contracts()).find(
        (m) => m.contractName === base + "USDC",
      );
      if (!m || stop) return;
      const r = await read(
          "quote/getDepth?level=15&contractId=" +
            encodeURIComponent(m.contractId),
        ),
        q = r.data[0],
        start = Number(r.requestTime);
      // A changed version was produced after the preceding snapshot. Use that conservative lower bound.
      if (
        !stop &&
        q.contractId === m.contractId &&
        previous != null &&
        BigInt(q.endVersion) > previous &&
        Number.isFinite(at)
      )
        set(
          "edgeX",
          "USDC",
          q.bids[0].price,
          q.asks[0].price,
          q.bids[0].size,
          q.asks[0].size,
          at,
        );
      previous = BigInt(q.endVersion);
      at = start;
    } catch {
      clear();
      previous = null;
    }
    if (!stop) timer = setTimeout(poll, 300);
  }
  void poll();
  return () => {
    stop = true;
    clearTimeout(timer);
  };
}
