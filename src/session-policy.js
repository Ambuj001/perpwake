import { sha256 } from './report-digest.js';
import { treasuryDecision } from './sponsors/hedera.js';

export function sessionPolicy(evidence, observedAtMs) {
  const treasury = treasuryDecision(evidence.hedera, observedAtMs);
  const markets = {};
  for (const [market, ref] of Object.entries(evidence.uniswap)) {
    const age = ref.status === 'ok' ? observedAtMs - ref.block.timeMs : null;
    const depth = age !== null && (age < 0 || age > 120000) ? 'STALE_REFERENCE'
      : ref.status === 'ok' ? ref.assessment : ref.reason;
    const until = Math.min(evidence.hedera.block?.timeMs ?? 0, ref.block?.timeMs ?? 0) + 120000;
    const reason = !treasury.publishBudgetReady ? treasury.reason ?? treasury.action
      : depth !== 'WITHIN_10_BPS' ? depth : 'REFERENCE_AND_RESERVE_READY';
    markets[market] = { allow: reason === 'REFERENCE_AND_RESERVE_READY', reason, depth, validUntilMs: until };
  }
  // This identifier binds the policy to the exact evidence used, including the blocks and treasury observation.
  const evidenceHash = sha256(evidence);
  return { schema: 'perpwake.supervisor/1', observedAtMs, evidenceHash, markets };
}
