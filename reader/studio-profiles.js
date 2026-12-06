export const profiles = [
  {
    id: "relay",
    name: "Relay",
    mode: "Cross-venue lead",
    color: "#2955b7",
    bg: "#c8dcff",
    tagline: "Find price gaps",
    brief:
      "Best for price gaps. Relay buys on the cheaper DEX and shorts on the pricier one. In one-sided mode, it trades on one DEX when Binance or Bybit moves first.",
    question: "Which route has the best edge after costs?",
  },
  {
    id: "echo",
    name: "Echo",
    mode: "Copy public fills",
    color: "#18645c",
    bg: "#bce2d6",
    tagline: "Wallet following",
    brief:
      "Follow the tracked wallet’s public executions. Check fill age, side and market before considering a shadow entry.",
    question: "What do the tracked wallet’s latest fills tell us?",
  },
  {
    id: "vector",
    name: "Vector",
    mode: "Autonomous directional",
    color: "#974422",
    bg: "#f8d3b9",
    tagline: "Follow price trends",
    brief:
      "Best for following a trend. Vector watches one market across exchanges. When prices move together, it looks to buy on a rise or short on a fall.",
    question: "Do we have enough evidence for a directional trade?",
  },
];
// Parametric line studies: two coupled waves, reflected orbits, and a directional fan.
export function drawPortrait(canvas, index) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = (canvas.width = 600),
    h = (canvas.height = 180),
    p = profiles[index];
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = p.color;
  for (let i = 0; i < 56; i++) {
    ctx.beginPath();
    ctx.lineWidth = i % 8 === 0 ? 2.4 : 1.2;
    for (let j = 0; j <= 240; j++) {
      const t = j / 240,
        a = t * Math.PI * 2,
        k = (i - 28) / 28;
      let x, y;
      if (index === 0) {
        x = t * w;
        y =
          86 + 48 * Math.sin(a * 1.22 + k * 0.9) + k * (22 + 24 * Math.cos(a));
      } else if (index === 1) {
        x = 300 + 160 * Math.cos(a) + k * (44 + 36 * Math.sin(a * 2));
        y = 92 + 62 * Math.sin(a) + k * (25 + 16 * Math.cos(a));
      } else {
        x = t * w;
        y =
          140 - 95 * t + 50 * Math.sin(t * 4.7 + k * 0.65) + k * (16 + 72 * t);
      }
      if (!j) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

export function studioLinks() {
  return (
    '<div class="studio-links">' +
    profiles
      .map(
        (p, i) =>
          '<a href="./dashboard.html?agent=' +
          p.id +
          '#studio" style="--profile-color:' +
          p.color +
          ";--profile-bg:" +
          p.bg +
          '"><span class="agent-top"><span class="agent-index">0' +
          (i + 1) +
          '</span><span class="agent-mode">' +
          p.mode +
          "</span></span><strong>" +
          p.name +
          '</strong><span class="agent-tagline">' +
          p.tagline +
          '</span><span class="agent-question">' +
          p.question +
          '</span><span class="agent-cta">Set up ' +
          p.name +
          ' <span aria-hidden="true">→</span></span></a>',
      )
      .join("") +
    "</div>"
  );
}
