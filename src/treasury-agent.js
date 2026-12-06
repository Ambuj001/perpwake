import { pathToFileURL } from 'node:url';
import { sha256 } from './report-digest.js';
import { budget } from './sponsors/hedera.js';
import { prepareRefill } from './sponsors/refill.js';

const instructions = [
  'Choose whether to replenish the testnet HBAR reserve to pay for future report publication.',
  'All HBAR quantities are integer tinybars. The candidate already passed allowance, simulation and fee checks.',
  'Prefer holding if fee costs, a small reserve improvement or uncertainty make this an uneconomic refill.',
  'You may accept the exact candidate or decline. Reply with exactly two JSON string fields, action and reason.',
  'action must be REFILL or HOLD. Give a short reason referring to the supplied amounts.',
].join(' ');

function modelUrl(base) {
  const url = new URL(base);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || !['/', '/v1', '/v1/'].includes(url.pathname) ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) throw new Error('INVALID_MODEL_ENDPOINT');
  url.pathname = '/v1/chat/completions';
  return url;
}

export async function decideRefill(payer, {
  prepare = prepareRefill, transport = fetch, clock = Date.now, base = process.env.PERPWAKE_MODEL_BASE_URL,
  bedrockKey = process.env.AWS_BEARER_TOKEN_BEDROCK, model = process.env.PERPWAKE_MODEL, apiKey = process.env.PERPWAKE_MODEL_API_KEY,
} = {}) {
  const draft = await prepare(payer);
  if (draft.status !== 'UNSIGNED') return draft;
  const useBedrock = !base && Boolean(bedrockKey);
  if(useBedrock) model = process.env.PERPWAKE_BEDROCK_MODEL_ID || 'global.amazon.ergo-1.0';
  if ((!base && !useBedrock) || !model) return { status: 'HOLD', reason: 'MODEL_REQUIRED' };
  const isSwap = draft.decision.action === 'PROPOSE_SWAP_AND_UNWRAP';
  const input = {
    action: draft.decision.action, reserveTinybar: draft.reserveBeforeTinybar, floorTinybar: String(budget.floor),
    targetTinybar: String(budget.target), sellToken: isSwap ? 'test SAUCE' : 'WHBAR', sellAmountAtomic: draft.inputAtomic,
    sellTokenDecimals: isSwap ? 6 : 8, minNativeReceivedTinybar: isSwap ? draft.decision.minWrappedTinybar : draft.inputAtomic,
    estimatedGasTinybar: draft.estimatedGasTinybar, maxTransactionFeeTinybar: draft.maxTransactionFeeTinybar,
  };
  const start = clock();
  const trace = { schema: 'perpwake.treasury-ai/1', model, atMs: start, input,
    candidateSha256: sha256({ network: draft.network, bytesBase64: draft.bytesBase64 }), instructionSha256: sha256(instructions) };
  const hold = reason => ({ status: 'HOLD', reason, trace });
  // Leave the operator time to review a 60-second SDK transaction.
  const deadline = Math.min(draft.decision.expiryMs, draft.reviewByMs);
  if (!Number.isFinite(deadline) || start + 15000 >= deadline) return hold('REFRESH_QUOTE');
  try {
    const response = await transport(useBedrock ? "https://bedrock-runtime.ap-south-1.amazonaws.com/model/"+encodeURIComponent(model)+"/converse" : modelUrl(base), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', ...((useBedrock || apiKey) ? { Authorization: 'Bearer ' + (useBedrock ? bedrockKey : apiKey) } : {}) },
      body: JSON.stringify(useBedrock ? {system:[{text:instructions}],messages:[{role:'user',content:[{text:JSON.stringify(input)}]}],inferenceConfig:{maxTokens:160}} : { model, temperature: 0, max_tokens: 160, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify(input) }] }),
    });
    if (!response.ok) return hold('MODEL_UNAVAILABLE');
    const result=await response.json();
    const answer = useBedrock ? result.output?.message?.content?.[0]?.text : result.choices?.[0]?.message?.content;
    if (typeof answer !== 'string' || answer.length > 1200) return hold('INVALID_MODEL_REPLY');
    let choice;
    try { choice = JSON.parse(answer); } catch { return hold('INVALID_MODEL_REPLY'); }
    if (!choice || Object.keys(choice).sort().join(',') !== 'action,reason' || !['REFILL','HOLD'].includes(choice.action) ||
        typeof choice.reason !== 'string' || !choice.reason.trim() || choice.reason.length > 400) return hold('INVALID_MODEL_REPLY');
    trace.choice = choice;
    if (clock() + 15000 >= deadline) return hold('REFRESH_QUOTE');
    if (choice.action === 'HOLD') return hold('MODEL_DECLINED');
    return { status: 'READY_FOR_OWNER_REVIEW', trace, draft };
  } catch {
    return hold('MODEL_UNAVAILABLE');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: npm run agent:decide-refill');
    console.log(JSON.stringify(await decideRefill(process.env.HEDERA_ACCOUNT_ID), null, 2));
  } catch {
    console.error('Testnet preflight failed. No decision was issued.');
    process.exitCode = 1;
  }
}
