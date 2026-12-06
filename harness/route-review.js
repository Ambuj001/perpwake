// The model can select only a route that the deterministic gates have admitted.
export function selectReviewedRoute(result, candidates, actionable) {
  if (result.posture === 'hold' || result.posture === 'none') return null;
  const chosen = candidates.find(route => route.key === result.routeKey);
  if (!chosen || result.posture !== (chosen.sign === 1 ? 'long' : 'short')) return null;
  return actionable.find(route => route.key === chosen.key) || null;
}
