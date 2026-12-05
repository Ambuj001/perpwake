// USDC perps and USDT references need an executable conversion in each direction.
export function referenceEdges(book, references, fx) {
  return references.map((q) => ({
    buy: 10000 * (q.bid / fx.ask / book.ask - 1),
    sell: 10000 * (book.bid / (q.ask / fx.bid) - 1),
  }));
}
export function openConversion(update) {
  let socket,
    retry,
    stopped = false;
  const connect = () => {
    if (stopped) return;
    socket = new WebSocket("wss://stream.bybit.com/v5/public/spot");
    socket.onopen = () =>
      socket.send(
        JSON.stringify({ op: "subscribe", args: ["orderbook.1.USDCUSDT"] }),
      );
    socket.onmessage = ({ data }) => {
      try {
        const p = JSON.parse(data);
        if (p.topic !== "orderbook.1.USDCUSDT") return;
        const bid = Number(p.data.b?.[0]?.[0]),
          ask = Number(p.data.a?.[0]?.[0]),
          ms = p.cts ?? p.ts;
        update(
          p.type === "snapshot" &&
            bid > 0 &&
            ask >= bid &&
            Number.isSafeInteger(ms)
            ? {
                bid,
                ask,
                bidSize: Number(p.data.b[0][1]),
                askSize: Number(p.data.a[0][1]),
                eventUs: ms * 1000,
                receivedAtMs: Date.now(),
                valid: true,
              }
            : null,
        );
      } catch {
        update(null);
      }
    };
    socket.onerror = () => update(null);
    socket.onclose = () => {
      update(null);
      if (!stopped) retry = setTimeout(connect, 2000);
    };
  };
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    socket.close();
  };
}
