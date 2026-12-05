import { bybitSymbol, normalize, terminalSymbols } from "./market-data.js";

export function openMarket(market, onBook, onStatus, listedArcusMarket = false) {
  if (!listedArcusMarket && !Object.hasOwn(terminalSymbols, market))
    throw Error("Unsupported market");
  const symbol = terminalSymbols[market];
  const sources = [
    [
      "Arcus",
      "wss://api.arcus.xyz/v1/ws",
      { type: "subscribe", channel: "bbo", id: market },
    ],
    ...(symbol ? [[
      "Binance",
      "wss://fstream.binance.com/public/stream?streams=" +
        symbol.toLowerCase() +
        "@bookTicker",
    ],
    [
      "Bybit",
      "wss://stream.bybit.com/v5/public/linear",
      { op: "subscribe", args: ["orderbook.1." + bybitSymbol(market)] },
    ]] : []),
  ];
  let stopped = false;
  const cleanups = sources.map(([venue, url, subscription]) => {
    let socket, retry, lastSequence;
    function connect() {
      if (stopped) return;
      lastSequence = null;
      socket = new WebSocket(url);
      socket.onopen = () => {
        if (subscription) socket.send(JSON.stringify(subscription));
      };
      socket.onmessage = (e) => {
        if (stopped) return;
        try {
          const msg = JSON.parse(e.data);
          if (msg.success === false || msg.type === "error") {
            socket.close();
            return;
          }
          const q = normalize(
            { v: venue, recv: Date.now(), msg },
            { terminal: true, listedArcusMarket: listedArcusMarket ? market : null },
          );
          if (q.market !== market || q.sequence === lastSequence) return;
          lastSequence = q.sequence;
          onBook(q);
        } catch {
          onStatus(venue, "invalid packet");
        }
      };
      socket.onerror = () => onStatus(venue, "connection error");
      socket.onclose = () => {
        if (!stopped) {
          onStatus(venue, "disconnected");
          retry = setTimeout(connect, 3000);
        }
      };
    }
    connect();
    return () => {
      clearTimeout(retry);
      socket.onclose = null;
      socket.onerror = () => {};
      socket.close();
    };
  });
  return () => {
    stopped = true;
    for (const cleanup of cleanups) cleanup();
  };
}
