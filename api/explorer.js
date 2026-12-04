import { load } from "cheerio/slim";
export default async function handler(req, res) {
  const a = req.query.address;
  if (
    req.method !== "GET" ||
    typeof a !== "string" ||
    !/^0x[\da-f]{40}$/i.test(a)
  )
    return res.status(400).end();
  try {
    const r = await fetch("https://arcusscan.xyz/address/" + a, {
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw Error();
    const $ = load(await r.text()),
      stats = {},
      daily = {};
    let transfers = [];
    for (const key of [
      "Fills",
      "Win rate",
      "Net deposits",
      "Exposure",
      "Volume",
    ]) {
      const label = $("[data-tip]")
        .filter((_, el) => $(el).text().trim() === key)
        .first()
        .parent();
      if (label.length) {
        const value = label.next();
        stats[key] = {
          value: value.find(".hidden").text() || value.text(),
          detail: value.next().text(),
        };
      }
    }
    const tags = $('[title^="Fee tier"]')
      .first()
      .parent()
      .children()
      .map((_, el) => $(el).text().trim())
      .get();
    for (const el of $("script").toArray()) {
      const raw = $(el).text();
      if (!raw.startsWith("self.__next_f.push(")) continue;
      try {
        const lines = JSON.parse(raw.slice(19, -1))[1];
        for (const line of String(lines).split("\n")) {
          if (
            !line.includes('"dailyVolume":') &&
            !line.includes('"transfers":')
          )
            continue;
          let tree;
          try {
            tree = JSON.parse(line.slice(line.indexOf(":") + 1));
          } catch {
            continue;
          }
          function visit(x) {
            if (!x || typeof x !== "object") return;
            if (x.dailyVolume)
              for (const [k, v] of Object.entries(x.dailyVolume)) {
                if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(v))
                  daily[k] = v;
              }
            if (Array.isArray(x.transfers)) transfers = x.transfers;
            Object.values(x).forEach(visit);
          }
          visit(tree);
        }
      } catch {}
    }
    res.setHeader("Cache-Control", "s-maxage=60");
    return res.json({ stats, tags, daily, transfers, checked: Date.now() });
  } catch {
    return res.status(502).json({ error: "Explorer summary unavailable" });
  }
}
