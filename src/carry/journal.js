// Hedera Consensus Service journal for the live carry agent (testnet).
// The topic is discovered from the agent account's own history, so no database
// or extra configuration is needed once the account has created it.
import { createHash } from "node:crypto";

export const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";
export const TOPIC_MEMO = "perpwake-carry-agent/v1";
const accountId = /^0\.0\.[1-9]\d{0,15}$/;

async function mirror(path, fetcher = fetch) {
  const response = await fetcher(MIRROR + path, { signal: AbortSignal.timeout(8000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("MIRROR_" + response.status);
  return response.json();
}

export function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const topicCache = new Map();
export async function findTopic(payer, { env = process.env, fetcher = fetch, memo = TOPIC_MEMO } = {}) {
  if (memo === TOPIC_MEMO && accountId.test(env.HEDERA_DECISION_TOPIC_ID || "")) return env.HEDERA_DECISION_TOPIC_ID;
  if (topicCache.has(memo + payer)) return topicCache.get(memo + payer);
  if (!accountId.test(payer || "")) return null;
  const txs = await mirror("/transactions?account.id=" + payer + "&transactiontype=CONSENSUSCREATETOPIC&result=success&order=desc&limit=25", fetcher);
  for (const tx of txs?.transactions || []) {
    if (!tx.entity_id) continue;
    const topic = await mirror("/topics/" + tx.entity_id, fetcher);
    if (topic?.memo === memo && !topic.deleted) { topicCache.set(memo + payer, tx.entity_id); return tx.entity_id; }
  }
  return null;
}

export function decode(message) {
  try {
    const text = Buffer.from(message.message, "base64").toString("utf8");
    const body = JSON.parse(text);
    const first = message.chunk_info?.initial_transaction_id;
    const txId = first?.account_id && first?.transaction_valid_start ? first.account_id + "-" + first.transaction_valid_start.replace(".", "-") : null;
    return { sequence: message.sequence_number, time: message.consensus_timestamp, payer: message.payer_account_id, txId,
      txUrl: "https://hashscan.io/testnet/transaction/" + message.consensus_timestamp, body };
  } catch { return null; }
}

export async function readHistory(topic, payer, { limit = 25, fetcher = fetch } = {}) {
  if (!topic) return [];
  const page = await mirror("/topics/" + topic + "/messages?order=desc&limit=" + limit, fetcher);
  return (page?.messages || []).filter((m) => !payer || m.payer_account_id === payer).map(decode).filter(Boolean);
}

export function signerFromEnv(env = process.env) {
  const account = env.HEDERA_AGENT_ACCOUNT_ID || env.HEDERA_ACCOUNT_ID;
  const key = env.HEDERA_AGENT_KEY;
  return accountId.test(account || "") && key ? { account, key, keyType: (env.HEDERA_AGENT_KEY_TYPE || "").toLowerCase() } : null;
}

async function client(signer) {
  const sdk = await import("@hiero-ledger/sdk");
  const raw = signer.key.trim().replace(/^0x/, "");
  const key = /^30[0-9a-f]+$/i.test(raw) && raw.length > 64 ? sdk.PrivateKey.fromStringDer(raw)
    : signer.keyType === "ed25519" ? sdk.PrivateKey.fromStringED25519(raw) : sdk.PrivateKey.fromStringECDSA(raw);
  const c = sdk.Client.forTestnet().setOperator(sdk.AccountId.fromString(signer.account), key);
  c.setDefaultMaxTransactionFee(new sdk.Hbar(2));
  return { sdk, c, key };
}

export async function createTopic(signer, memo = TOPIC_MEMO) {
  const { sdk, c, key } = await client(signer);
  try {
    const tx = await new sdk.TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey).execute(c);
    const receipt = await tx.getReceipt(c);
    return receipt.topicId.toString();
  } finally { c.close(); }
}

export async function publish(signer, topic, body) {
  const { sdk, c } = await client(signer);
  try {
    const message = JSON.stringify(body);
    if (Buffer.byteLength(message) > 1024) throw new Error("MESSAGE_TOO_LARGE");
    const tx = await new sdk.TopicMessageSubmitTransaction().setTopicId(sdk.TopicId.fromString(topic)).setMessage(message).execute(c);
    const receipt = await tx.getReceipt(c);
    const id = tx.transactionId.toString(); // 0.0.x@seconds.nanos
    const mirrorId = id.replace("@", "-").replace(/\.(\d+)$/, "-$1");
    return { transactionId: id, transactionHash: "0x" + Buffer.from(tx.transactionHash).toString("hex"),
      hashscanUrl: "https://hashscan.io/testnet/transactionsById/" + mirrorId,
      sequence: Number(receipt.topicSequenceNumber), status: receipt.status.toString() };
  } finally { c.close(); }
}
