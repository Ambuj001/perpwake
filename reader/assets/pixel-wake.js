// Three-pixel ordered dither, adapted from the team's Lightwave reference.
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export function pixelWake(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const hero = canvas.classList.contains("hero-wake");
  let variant = 0, frame = 0, visible = false;
  let width = 0, height = 0, colors = [];

  function measure() {
    const scale = Math.min(devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const style = getComputedStyle(canvas);
    colors = ["--wake-deep", "--wake-mid", "--wake-tip"].map(key =>
      style.getPropertyValue(key).trim()
    );
    draw(1);
  }

  function draw(progress) {
    ctx.clearRect(0, 0, width, height);
    if (!width || !height) return;
    const pitch = hero ? 4 : 3;
    // A fixed ribbon remains after the brighter front has passed.
    const drift = Math.sin(progress * Math.PI * 2) * (1 - progress);
    for (let x = 0, col = 0; x < width; x += pitch, col++) {
      const u = x / width;
      const phase = (u * 1.13 + variant * 0.16 + drift * 0.09) * Math.PI * 2;
      const center = height * (0.52 + 0.24 * Math.sin(phase) + 0.12 * Math.sin(2 * phase));
      const front = Math.max(0, 1 - Math.abs(u - (progress * 1.5 - 0.25)) / 0.24);
      const spread = height * (0.15 + 0.13 * front);
      const start = Math.max(0, Math.floor((center - spread) / pitch));
      const end = Math.min(Math.ceil(height / pitch), Math.ceil((center + spread) / pitch));
      for (let row = start; row < end; row++) {
        const offset = (row * pitch - center) / spread;
        const strength = Math.max(0, 1 - Math.abs(offset));
        const threshold = (bayer[(col & 3) + 4 * (row & 3)] + 0.5) / 16;
        if (strength * (0.72 + 0.28 * front) < threshold) continue;
        ctx.fillStyle = colors[offset < -0.33 ? 2 : offset < 0.2 ? 1 : 0];
        ctx.fillRect(x, row * pitch, pitch - 1, pitch - 1);
      }
    }
  }

  function sweep(next = variant) {
    variant = next;
    cancelAnimationFrame(frame);
    if (!visible || document.hidden || still.matches) return draw(1);
    const start = performance.now();
    function tick(now) {
      const progress = Math.min(1, (now - start) / 1150);
      draw(progress);
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }

  new ResizeObserver(measure).observe(canvas);
  new MutationObserver(measure).observe(document.documentElement, {
    attributes: true, attributeFilter: ["data-theme"],
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sweep();
  }).observe(canvas);
  still.addEventListener("change", () => sweep());
  document.addEventListener("visibilitychange", () => sweep());
  measure();
  return sweep;
}
