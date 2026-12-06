import {askBedrock} from './bedrock.js';

const instructions = 'Review only the supplied HBAR shadow opportunities. All numbers in USD are estimates. Choose OBSERVE for one priced candidate or SKIP for all. Respond only with JSON fields action, candidateId (null for SKIP), reason (1–400 characters citing the evidence). Never propose a transaction.';

export async function reviewScreen(screen, {configured = Boolean(process.env.AWS_BEARER_TOKEN_BEDROCK), ask = askBedrock} = {}) {
  const candidates = screen.candidates.map(row => ({...row, id: [row.long,row.short,row.sizeHBAR].join('-')}));
  const eligible = candidates.filter(row => !row.reasons.length && row.edgeBps >= 5);
  const baseline = eligible.length ? {action: 'OBSERVE', candidateId: eligible[0].id} : {action: 'SKIP'};
  const skip = reason => ({action: 'SKIP', reason, baseline, mode: 'SHADOW', canSubmit: false});
  if (!configured) return skip('MODEL_PENDING');
  if (!candidates.length) return skip('INSUFFICIENT_DATA');
  try {
    const choice = JSON.parse(await ask(instructions, {horizonHours: screen.horizonHours, candidates}));
    if (!choice || Object.keys(choice).sort().join(',') !== 'action,candidateId,reason' ||
        typeof choice.reason !== 'string' || !choice.reason.trim() || choice.reason.length > 400) return skip('INVALID_MODEL_REPLY');
    if (choice.action === 'SKIP' && choice.candidateId === null) return {...skip('MODEL_DECLINED'), model: choice};
    if (choice.action !== 'OBSERVE' || typeof choice.candidateId !== 'string') return skip('INVALID_MODEL_REPLY');
    if (!eligible.some(row => row.id === choice.candidateId)) return {...skip('RISK_GATE_REJECTED'), model: choice};
    return {...choice, baseline, mode: 'SHADOW', canSubmit: false};
  } catch (error) { return skip(error.message === 'MODEL_ACCESS_DENIED' ? error.message : 'MODEL_UNAVAILABLE_OR_INVALID'); }
}
