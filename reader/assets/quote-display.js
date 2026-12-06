// Only presentation is sampled. Every arriving packet still updates the latest snapshot.
export const QUOTE_DISPLAY_MS = 1000;

export function quoteAge(ms) {
  if (!Number.isFinite(ms)) return "—";
  if (ms < 1000) return "<1 s";
  return Math.floor(ms / 1000) + " s";
}
