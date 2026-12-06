// The region is an AWS region name, never an arbitrary host supplied by a client.
export function bedrockEndpoint(model = process.env.PERPWAKE_BEDROCK_MODEL_ID || 'global.amazon.ergo-1.0',
  region = process.env.AWS_REGION || 'ap-south-1') {
  if (!/^[a-z]{2}(?:-[a-z]+)+-[1-9][0-9]*$/.test(region) || !/^[a-zA-Z0-9.:-]{1,256}$/.test(model)) {
    throw new Error('INVALID_BEDROCK_CONFIGURATION');
  }
  return new URL('https://bedrock-runtime.' + region + '.amazonaws.com/model/' + encodeURIComponent(model) + '/converse');
}

export async function askBedrock(instructions, context, {key = process.env.AWS_BEARER_TOKEN_BEDROCK, transport = fetch} = {}) {
  if (!key) throw new Error('MODEL_PENDING');
  const response = await transport(bedrockEndpoint(), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      system: [{text: instructions}], messages: [{role: 'user', content: [{text: JSON.stringify(context)}]}],
      inferenceConfig: {maxTokens: 350, temperature: 0},
    }),
  });
  if (response.status === 401 || response.status === 403) throw new Error('MODEL_ACCESS_DENIED');
  if (!response.ok) throw new Error('MODEL_UNAVAILABLE');
  const result = await response.json();
  const text = result.output?.message?.content?.map(block => block.text || '').join('').trim();
  if (!text || text.length > 2000) throw new Error('INVALID_MODEL_REPLY');
  return text;
}
