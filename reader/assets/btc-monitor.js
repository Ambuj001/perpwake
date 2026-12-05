const names = ["Aster", "Lighter"];
const colors = ["#3064df", "#169778"];
const price = new Intl.NumberFormat("en", {maximumFractionDigits:2});
export function createMonitor(desk) {
  const status = desk.querySelector("#bookStatus");
  const rows = desk.querySelector("#pairedBooks");
  const canvas = desk.querySelector("canvas");
  let source, history = [], last = 0, watchdog;
  function clear(message) {
    status.textContent = message;
    rows.replaceChildren();
    canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height);
    desk.querySelector("#spreadScale").textContent = "";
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
  return function sync(){
    if(document.hidden || !desk.getClientRects().length){
      source?.close();source=null;clearInterval(watchdog);clear("Waiting for books…");return;
    }
    if(source)return;
    source=new EventSource("/api/arbitrage?base=BTC&view=monitor");
    source.onerror=()=>clear("Reconnecting to market feeds…");
    watchdog=setInterval(()=>{if(Date.now()-last>5000)clear("Waiting for fresh market data…");},5000);
    source.onmessage=({data})=>{
      const packet=JSON.parse(data);
      last=Date.now();
      const values=[];
      rows.replaceChildren(...names.map((name,i)=>{
        const rest=packet.lighterSnapshot;
        const book=name==="Lighter" && rest ? {...rest,last:rest.received,fresh:packet.now-rest.received<3000}:packet.venues.find(v=>v.name===name);
        const fresh=book?.fresh && book.bid>0 && book.ask>=book.bid && last-book.last<5000;
        const spread=fresh?20000*(book.ask-book.bid)/(book.ask+book.bid):null;
        values.push(spread);
        const row=document.createElement("div"), title=document.createElement("strong"), detail=document.createElement("span");
        title.textContent=name==="Lighter"?"Lighter · REST":name;title.style.borderLeft="3px solid "+colors[i];
        detail.textContent=fresh?price.format(book.bid)+" / "+price.format(book.ask)+" "+book.currency+" · "+spread.toFixed(2)+" bp":"Awaiting fresh book";
        row.append(title,detail);return row;
      }));
      status.textContent=values.filter(Number.isFinite).length+"/2 recent books · bid / ask";
      draw(packet.now,values);
    };
  };
}
