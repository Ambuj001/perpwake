import {marketLogo} from "./market-logo.js";
// The initial snapshot establishes a baseline. A refresh can include several
// fills with the same exchange timestamp, so compare trade and order IDs too.
export function fillTape(target) {
  let latest = null;
  let atLatest = new Set();
  return (fills) => {
    if (!Array.isArray(fills)) {
      target.textContent = "Fills unavailable.";
      return;
    }
    const sorted = [...fills].sort((a, b) => b.createdAt - a.createdAt);
    const table = document.createElement("table");
    const header = table.createTHead().insertRow();
    for (const title of ["Time UTC", "Market", "Side", "Qty", "Price", "Role"]) {
      const th = document.createElement("th");
      th.textContent = title;
      header.append(th);
    }
    const body = table.createTBody();
    const key = f => [f.tradeId, f.orderId, f.role].join("/");
    for (const f of sorted.slice(0, 40)) {
      const row = body.insertRow();
      const time = Number(f.createdAt);
      if (latest !== null && (time > latest || (time === latest && !atLatest.has(key(f)))))
        row.className = "new-fill";
      for (const v of [new Date(time / 1000).toISOString().slice(11, 23),
        f.marketDisplayName, f.side, f.size, f.price, f.role])
        { const cell=row.insertCell();
          if(v===f.marketDisplayName && v){const name=document.createElement("span");name.className="market-name";name.append(marketLogo(v,"https://branding.arcus.xyz/markets/branding/"+encodeURIComponent(v.replace(/-USD$/,""))+".png"),v);cell.append(name);}
          else cell.textContent=v??"—";
        }
    }
    if (sorted.length) {
      const newest = Number(sorted[0].createdAt);
      if (latest === null || newest > latest) {
        latest = newest;
        atLatest.clear();
      }
      for (const f of sorted) if (Number(f.createdAt) === latest) atLatest.add(key(f));
    } else if (latest === null) latest = 0;
    target.replaceChildren(sorted.length ? table : "No fills reported.");
  };
}
