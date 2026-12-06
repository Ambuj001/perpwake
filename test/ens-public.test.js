import assert from 'node:assert/strict';
import test from 'node:test';
import { createEnsHandler } from '../src/routes/agent-ens.js';

async function call(resolve, { name = ' PerpWake.ETH ', method = 'GET' } = {}) {
  const response = { headers: {}, setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; }, end() {} };
  await createEnsHandler(resolve)({ method, query: { name } }, response);
  return response;
}

test('public ENS lookup returns the live resolver output, not a hard-coded fallback', async () => {
  const block = { chainId: 11155111, number: '123' };
  const response = await call(async (name) => {
    assert.equal(name, 'perpwake.eth');
    return { discovery: 'RESOLVED', endpoint: 'https://example.org/agent', block, context: 'Data source' };
  });
  assert.equal(response.code, 200);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.deepEqual(response.body, { name: 'perpwake.eth', discovery: 'RESOLVED',
    endpoint: 'https://example.org/agent', block, context: 'Data source' });
});

test('unpublished records are explicit and do not link to a default page', async () => {
  const response = await call(async () => ({ discovery: 'ENDPOINT_UNSET' }));
  assert.equal(response.body.discovery, 'ENDPOINT_UNSET');
  assert.equal(response.body.endpoint, undefined);
});

test('public lookup rejects malformed input, writes and unsafe resolver links', async () => {
  const uncalled = async () => assert.fail('resolver must not run');
  for (const name of ['https://x.eth', ['perpwake.eth'], 'not-a-name.com', '.eth'])
    assert.equal((await call(uncalled, { name })).code, 400);
  assert.equal((await call(uncalled, { method: 'POST' })).code, 405);
  for (const endpoint of ['not a URL', 'javascript:alert(1)', 'https://user:secret@example.org/'])
    assert.equal((await call(async () => ({ discovery: 'RESOLVED', endpoint }))).body.discovery, 'INVALID_ENDPOINT');
});

test('RPC errors do not leak transport details', async () => {
  const response = await call(async () => { throw Error('private upstream URL'); });
  assert.equal(response.code, 502);
  assert.deepEqual(response.body, { discovery: 'LOOKUP_UNAVAILABLE', name: 'perpwake.eth' });
});
