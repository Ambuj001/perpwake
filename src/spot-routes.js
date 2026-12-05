// Public USD spot books. Both legs require inventory already on their venue.
export function openSpotFeed(base) {
  const books = new Map();
  const sockets = [];
  function listen(name, url, subscription, parse) {
    const socket = new WebSocket(url);
    sockets.push(socket);
    socket.onopen = () => socket.send(JSON.stringify(subscription));
    socket.onclose = socket.onerror = () => books.delete(name);
    socket.onmessage = ({ data }) => {
      try {
        const row = parse(JSON.parse(data));
        if (!row) return;
        const [bid, ask, bidSize, askSize, time] = row.map(Number);
        if (![bid, ask, bidSize, askSize, time].every(n => Number.isFinite(n) && n > 0) || ask < bid) {
          books.delete(name);
          return;
        }
        if (books.get(name)?.time > time) return;
        books.set(name, { venue:name, currency:"USD", bid, ask, bidSize, askSize, time, received:Date.now() });
      } catch { books.delete(name); }
    };
  }
  listen("Coinbase","wss://ws-feed.exchange.coinbase.com",
    {type:"subscribe",product_ids:[base+"-USD"],channels:["ticker"]},
    m => m.type==="ticker" && m.product_id===base+"-USD" && [m.best_bid,m.best_ask,m.best_bid_size,m.best_ask_size,Date.parse(m.time)]);
  listen("Kraken","wss://ws.kraken.com/v2",
    {method:"subscribe",params:{channel:"ticker",symbol:[base+"/USD"],event_trigger:"bbo"}},
    m => {
      const q=m.data?.[0];
      return m.channel==="ticker" && q?.symbol===base+"/USD" && [q.bid,q.ask,q.bid_qty,q.ask_qty,Date.parse(q.timestamp)];
    });
  return {books,close(){for(const socket of sockets)socket.close();}};
}

export function spotRoutes(books, now, validBook) {
  const rows=[];
  for(const buy of books) for(const sell of books) {
    if(buy===sell || ![buy,sell].every(b=>validBook(b,now,1500)) || Math.abs(buy.time-sell.time)>750)continue;
    if(Math.min(buy.askSize,sell.bidSize)*buy.ask<50)continue;
    rows.push({key:buy.venue+"/"+sell.venue,venue:buy.venue,peer:sell.venue,entry:buy.ask,reference:sell.bid,
      sign:1,currency:"USD",net:10000*(sell.bid/buy.ask-1)});
  }
  return rows.sort((a,b)=>b.net-a.net);
}
