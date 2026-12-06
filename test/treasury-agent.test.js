import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideRefill, treasuryModelProvider } from '../src/treasury-agent.js';

const draft = {
  status: 'UNSIGNED', network: 'testnet', reserveBeforeTinybar: '50000000', bytesBase64: 'fixture',
  inputAtomic: '160000000', decision: { action: 'PROPOSE_UNWRAP', expiryMs: 120000 },
  reviewByMs: 60000, estimatedGasTinybar: '70000', maxTransactionFeeTinybar: '10000000',
};
const settings = { prepare: async () => draft, model: 'fixture-model', base: 'http://127.0.0.1:8080/v1',
  apiKey: '', clock: () => 1000, bedrockAvailable: () => false,
  runBedrock: async () => assert.fail('Should not consult AWS') };
function response(choice) {
  return async (url, options) => {
    assert.equal(url.href, 'http://127.0.0.1:8080/v1/chat/completions');
    const request = JSON.parse(options.body);
    const inputs = JSON.parse(request.messages[1].content);
    assert.equal(inputs.reserveTinybar, draft.reserveBeforeTinybar);
    assert.equal(inputs.minNativeReceivedTinybar, draft.inputAtomic);
    assert.equal(inputs.bytesBase64, undefined);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(choice) } }] }) };
  };
}

test('model can accept the exact unsigned candidate or hold and withhold its bytes', async () => {
  const choice = { action: 'REFILL', reason: 'The added 160000000 tinybar restores the reserve.' };
  const result = await decideRefill('0.0.123', { ...settings, transport: response(choice) });
  assert.equal(result.status, 'READY_FOR_OWNER_REVIEW');
  assert.deepEqual(result.trace.choice, choice);
  assert.equal(result.draft, draft);
  for (const [choice, reason] of [
    [{ action: 'HOLD', reason: 'Retain the current balance.' }, 'MODEL_DECLINED'],
    [{ action: 'REFILL', reason: 'ok', amount: '9000' }, 'INVALID_MODEL_REPLY'],
    [{ action: 'SEND', reason: 'ok' }, 'INVALID_MODEL_REPLY'],
    [null, 'INVALID_MODEL_REPLY'],
  ]) {
    const denied = await decideRefill('0.0.123', { ...settings, transport: response(choice) });
    assert.equal(denied.reason, reason);
    assert.equal(denied.draft, undefined);
  }
});

test('model cannot bypass a policy hold, an expired draft or an unavailable provider', async () => {
  const policyHold = { status: 'HOLD', reason: 'ALLOWANCE_REQUIRED' };
  const never = () => { assert.fail('Should not consult model'); };
  assert.equal(await decideRefill('0.0.123', { ...settings, prepare: async () => policyHold, transport: never }), policyHold);
  assert.equal((await decideRefill('0.0.123', { ...settings, base: '', transport: never })).reason, 'MODEL_REQUIRED');
  assert.equal((await decideRefill('0.0.123', { ...settings, clock: () => 50000, transport: never })).reason, 'REFRESH_QUOTE');
  let calls = 0;
  const slow = await decideRefill('0.0.123', { ...settings, clock: () => ++calls === 1 ? 1000 : 50000,
    transport: response({ action: 'REFILL', reason: 'ok' }) });
  assert.equal(slow.reason, 'REFRESH_QUOTE');
  const offline = await decideRefill('0.0.123', { ...settings, transport: async () => { throw new Error('offline'); } });
  assert.equal(offline.reason, 'MODEL_UNAVAILABLE');
  const insecure = await decideRefill('0.0.123', { ...settings, base: 'http://example.org', transport: never });
  assert.equal(insecure.reason, 'MODEL_UNAVAILABLE');
});

test('provider selection matches setup status and does not silently switch from a configured endpoint', () => {
  const available = () => true;
  assert.equal(treasuryModelProvider({ base: settings.base, model: '', bedrockAvailable: available }), null);
  assert.equal(treasuryModelProvider({ base: settings.base, model: 'm', bedrockAvailable: available }), 'compatible');
  assert.equal(treasuryModelProvider({ base: '', bedrockAvailable: available }), 'bedrock');
});

test('Bedrock uses a bounded abort signal and access failures withhold the draft', async () => {
  const access = await decideRefill('0.0.123', {
    ...settings, base: '', bedrockAvailable: () => true,
    runBedrock: async (_instructions, input, signal) => {
      assert.equal(input.bytesBase64, undefined);
      assert.ok(signal instanceof AbortSignal);
      throw Error('MODEL_ACCESS_DENIED');
    },
  });
  assert.equal(access.reason, 'MODEL_ACCESS_DENIED');
  assert.equal(access.draft, undefined);
  const forbidden = await decideRefill('0.0.123', {
    ...settings, transport: async () => ({ ok: false, status: 403 }),
  });
  assert.equal(forbidden.reason, 'MODEL_ACCESS_DENIED');
  assert.equal(forbidden.draft, undefined);
});
