import {BedrockRuntimeClient, ConverseCommand} from '@aws-sdk/client-bedrock-runtime';
// The region is an AWS region name, never an arbitrary host supplied by a client.
export function bedrockEndpoint(model = process.env.PERPWAKE_BEDROCK_MODEL_ID || 'global.amazon.ergo-1.0',
  region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1') {
  if (!/^[a-z]{2}(?:-[a-z]+)+-[1-9][0-9]*$/.test(region) || !/^[a-zA-Z0-9.:-]{1,256}$/.test(model)) {
    throw new Error('INVALID_BEDROCK_CONFIGURATION');
  }
  return new URL('https://bedrock-runtime.' + region + '.amazonaws.com/model/' + encodeURIComponent(model) + '/converse');
}

export function bedrockConfigured() {
  return Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

export async function askBedrock(instructions, context, signal = AbortSignal.timeout(45000)) {
  if (!bedrockConfigured()) throw Error('MODEL_PENDING');
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
  const modelId = process.env.PERPWAKE_BEDROCK_MODEL_ID || 'global.amazon.ergo-1.0';
  const client = new BedrockRuntimeClient({region, endpoint:bedrockEndpoint(modelId, region).origin, maxAttempts:1,
    authSchemePreference:['aws.auth#sigv4'], credentials:{
      accessKeyId:process.env.AWS_ACCESS_KEY_ID, secretAccessKey:process.env.AWS_SECRET_ACCESS_KEY,
      sessionToken:process.env.AWS_SESSION_TOKEN || undefined,
    }});
  try {
    const reply = await client.send(new ConverseCommand({modelId, system:[{text:instructions}],
      messages:[{role:'user',content:[{text:JSON.stringify(context)}]}],
      inferenceConfig:{maxTokens:1500}}), {abortSignal:signal});
    const text = reply.output?.message?.content?.map(part=>part.text || '').join('').trim();
    if (!text || text.length>2000) throw Error('INVALID_MODEL_REPLY');
    return text;
  } catch(error) {
    if (error.$metadata?.httpStatusCode===403) throw Error('MODEL_ACCESS_DENIED');
    throw error;
  } finally { client.destroy(); }
}
