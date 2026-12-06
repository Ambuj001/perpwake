import { QUOTE_DISPLAY_MS } from "./quote-display.js";
const names = ["Aster", "Lighter"];
const colors = ["#3064df", "#169778"];
const price = new Intl.NumberFormat("en", {maximumFractionDigits:2});
export function createMonitor(desk) {
  const status = desk.querySelector("#bookStatus");
  const rows = desk.querySelector("#pairedBooks");
  const canvas = desk.querySelector("canvas");
  let source, history = [], last = 0, snapshot, watchdog;
  function clear(message) {
    status.textContent = message;
    snapshot = undefined;
    paintRows(names.map(() => null));
    canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height);
    desk.querySelector("#spreadScale").textContent = "Spread history appears when fresh books arrive.";
    history = [];
  }
  function draw(now, values) {
    history.push({now,values});
    history = history.filter(p=>now-p.now<60000);
    const max = Math.max(.01,...history.flatMap(p=>p.values.filter(Number.isFinite)));
    const ctx=canvas.getContext("2d");
    canvas.width=Math.max(1,canvas.clientWidth*2);
    canvas.height=220;
    names.forEach((_,i)=>{
      ctx.beginPath();ctx.strokeStyle=colors[i];ctx.lineWidth=3;
      let gap=true;
      for(const p of history){
        const value=p.values[i];
        if(value===null){gap=true;continue;}
        const x=canvas.width*(1-(now-p.now)/60000),y=208-198*value/max;
        if(gap)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        gap=false;
      }
      ctx.stroke();
    });
    desk.querySelector("#spreadScale").textContent="Trailing 60s · spread scale 0–"+max.toFixed(2)+" bp";
  }
  const details = names.map((name, index) => {
    const row = document.createElement("div");
    const label = document.createElement("strong");
    const detail = document.createElement("span");
    label.textContent = name === "Lighter" ? "Lighter · REST" : name;
    label.style.borderLeft = "3px solid " + colors[index];
    row.append(label, detail);
    rows.append(row);
    return detail;
  });
  function paintRows(books) {
    const values = books.map((book, index) => {
      const spread = book ? 20000 * (book.ask - book.bid) / (book.ask + book.bid) : null;
      const text = book
        ? price.format(book.bid) + " / " + price.format(book.ask) + " " + book.currency + " · " + spread.toFixed(2) + " bp"
        : "Awaiting fresh book";
      if (details[index].textContent !== text) details[index].textContent = text;
      return spread;
    });
    return values;
  }
  paintRows(names.map(() => null));
  function paint() {
    if (!snapshot || Date.now() - last > 5000) {
      if (snapshot) clear("Waiting for fresh market data…");
      return;
    }
    const books = names.map(name => {
      const rest = snapshot.lighterSnapshot;
      const book = name === "Lighter" && rest
        ? { ...rest, last: rest.received, fresh: snapshot.now - rest.received < 3000 }
        : snapshot.venues.find(v => v.name === name);
      return book?.fresh && book.bid > 0 && book.ask >= book.bid && Date.now() - book.last < 5000 ? book : null;
    });
    const values = paintRows(books);
    const message = values.filter(Number.isFinite).length + "/2 recent books · bid / ask";
    if (status.textContent !== message) status.textContent = message;
    draw(Date.now(), values);
  }
  return function sync() {
    if (document.hidden || !desk.getClientRects().length) {
      source?.close();
      source = null;
      clearInterval(watchdog);
      clear("Waiting for books…");
      return;
    }
    if (source) return;
    source = new EventSource("/api/arbitrage?base=BTC&view=monitor");
    source.onerror = () => clear("Reconnecting to market feeds…");
    watchdog = setInterval(paint, QUOTE_DISPLAY_MS);
    source.onmessage = ({data}) => {
      try {
        snapshot = JSON.parse(data);
        last = Date.now();
      } catch {
        clear("Waiting for fresh market data…");
      }
    };
  };
}
