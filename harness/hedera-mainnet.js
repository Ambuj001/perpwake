// Owner-authorized HCS publication of completed mainnet execution journals.
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, writeFile, stat, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { verifyMessage } from "viem";
import { fail } from "./venues.js";
const mirror = "https://mainnet-public.mirrornode.hedera.com/api/v1";
const directory = join(homedir(), ".config/perpwake/arbitrage");
const tickets = new Map();
const id = /^0\.0\.[1-9]\d*$/;
const fileName = /^[0-9a-f-]{36}\.ndjson$/;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function journalDigest(bytes, owner) {
  const rows = bytes.toString().trim().split("\n");
  const end = JSON.parse(rows.at(-1));
  if (
    end.network !== "mainnet" ||
    end.closed !== true ||
    end.owner !== owner ||
    end.uncertain !== false
  )
    return null;
  return hash(bytes);
}
async function lookup(path) {
  const res = await fetch(mirror + path, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) fail("Hedera mainnet mirror data unavailable.");
  return res.json();
}
async function ownerAccount(owner) {
  const response = await fetch(mirror + "/accounts/" + owner, {
    signal: AbortSignal.timeout(6000),
  });
  if (response.status === 404) return null;
  if (!response.ok) fail("Hedera account lookup unavailable.");
  const account = await response.json();
  if (account.deleted || !id.test(account.account)) return null;
  const balances = await lookup(
    "/accounts/" + account.account + "/tokens?limit=25",
  );
  return {
    id: account.account,
    tinybar: account.balance.balance,
    tokens: balances.tokens.map((t) => t.token_id),
    moreTokens: Boolean(balances.links?.next),
  };
}
export async function hederaAction(action, input, checkpoint) {
  const owner = input.owner.toLowerCase();
  const settingsFile = (checkpoint && process.env.RELAY_HCS_CONFIG) || join(homedir(), ".config/perpwake/hedera-mainnet.json");
  let settings = {};
  try {
    const info = await stat(settingsFile);
    if (!info.isFile() || info.mode & 0o077)
      fail("Set the Hedera settings file permissions to 600.");
    settings = JSON.parse(await readFile(settingsFile, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const { account, topic } = settings;
  const configured =
    settings.owner?.toLowerCase() === owner &&
    id.test(account) &&
    id.test(topic) &&
    Boolean(settings.operatorKeyDer);
  const wallet = action === "status" ? await ownerAccount(owner) : undefined;
  if (!configured) {
    if (action !== "status")
      fail("Configure the local mainnet operator first.");
    return { configured: false, wallet };
  }
  const [payer, channel] = await Promise.all([
    lookup("/accounts/" + account),
    lookup("/topics/" + topic),
  ]);
  if (
    payer.deleted ||
    channel.deleted ||
    channel.topic_id !== topic ||
    !Array.isArray(channel.custom_fees?.fixed_fees) ||
    channel.custom_fees.fixed_fees.length
  )
    fail("Use an active mainnet account and a topic without custom fees.");
  const info = {
    configured: true,
    wallet,
    account,
    topic,
    balanceTinybar: payer.balance?.balance,
  };
  async function inspect(file) {
    if (!fileName.test(file)) fail("Invalid journal.");
    return journalDigest(await readFile(join(directory, file)), owner);
  }
  if (action === "status") {
    const files = await readdir(directory).catch((e) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    const journals = [];
    for (const file of files.filter((n) => fileName.test(n))) {
      const digest = await inspect(file).catch(() => null);
      if (digest) {
        const receipt = await readFile(join(directory, file + ".hcs"), "utf8")
          .then(JSON.parse)
          .catch(() => null);
        journals.push({ file, digest, receipt });
      }
    }
    return { ...info, journals };
  }
  const digest = checkpoint ? checkpoint.digest : await inspect(input.file);
  if (!digest)
    fail("Only completed journals for the signed-in owner can be published.");
  const payload = JSON.stringify({
    schema: checkpoint ? (checkpoint.schema || "perpwake.shadow.checkpoint.v1") : "perpwake.execution.v1",
    sha256: digest,
  });
  if (action === "verify") {
    const receipt = JSON.parse(
      await readFile(checkpoint?.receiptPath || join(directory, input.file + ".hcs"), "utf8"),
    );
    if (
      !/^\d+$/.test(receipt.sequence) ||
      receipt.topic !== topic ||
      receipt.digest !== digest
    )
      fail("Confirmed sequence unavailable.");
    const m = await lookup(
      "/topics/" + topic + "/messages/" + receipt.sequence,
    );
    if (
      m.topic_id !== topic ||
      m.payer_account_id !== account ||
      String(m.sequence_number) !== receipt.sequence ||
      Buffer.from(m.message, "base64").toString() !== payload
    )
      fail("Mirror receipt does not match this journal.");
    return {
      topic, digest,
      consensusTimestamp: m.consensus_timestamp,
      sequence: receipt.sequence,
    };
  }
  if (action === "ticket") {
    const nonce = randomUUID(),
      message = [
        checkpoint?.schema === "perpwake.strategy.v1" ? "Publish starting strategy on Hedera mainnet" : "Publish execution receipt on Hedera mainnet",
        ...(checkpoint?.strategySummary ? [checkpoint.strategySummary] : []),
        "Owner " + owner,
        "Payer " + account,
        "Topic " + topic,
        "SHA-256 " + digest,
        "Maximum network fee 0.05 HBAR",
        "Nonce " + nonce,
      ].join("\n");
    tickets.set(owner, {
      nonce,
      message,
      digest,
      file: input.file,
      topic,
      account,
      until: Date.now() + 90000,
    });
    return { nonce, message };
  }
  const t = tickets.get(owner);
  tickets.delete(owner);
  if (
    !t ||
    t.until < Date.now() ||
    t.nonce !== input.nonce ||
    t.file !== input.file ||
    t.digest !== digest ||
    t.topic !== topic ||
    t.account !== account ||
    !(await verifyMessage({
      address: owner,
      message: t.message,
      signature: input.signature,
    }))
  )
    fail("Publication authorization expired.");
  const {
    Client,
    PrivateKey,
    Hbar,
    TopicMessageSubmitTransaction,
    TransactionId,
    CustomFeeLimit,
    CustomFixedFee,
  } = await import("@hiero-ledger/sdk");
  const client = Client.forMainnet().setMaxAttempts(1).setRequestTimeout(15000);
  try {
    const key = PrivateKey.fromStringDer(settings.operatorKeyDer);
    client.setOperator(account, key);
    const txid = TransactionId.generate(account);
    const tx = new TopicMessageSubmitTransaction()
      .setTransactionId(txid)
      .setTopicId(topic)
      .setMessage(payload)
      .setMaxChunks(1)
      .setMaxTransactionFee(Hbar.fromTinybars(5000000))
      .setCustomFeeLimits([
        new CustomFeeLimit({
          accountId: account,
          fees: [new CustomFixedFee().setAmount(0)],
        }),
      ]);
    const path = checkpoint ? checkpoint.receiptPath : join(directory, input.file + ".hcs");
    const pending = {
      transaction: txid.toString(),
      topic,
      digest,
      state: "Pending reconciliation",
    };
    await writeFile(path, JSON.stringify(pending), {
      flag: "wx",
      mode: 0o600,
    }).catch(() =>
      fail("Publication already recorded or its journal is unavailable."),
    );
    const receipt = await (await tx.execute(client)).getReceipt(client);
    if (receipt.status.toString() !== "SUCCESS" || !receipt.topicSequenceNumber)
      fail("Check the mainnet transaction before retrying.");
    const result = {
      ...pending,
      state: "Confirmed",
      sequence: receipt.topicSequenceNumber.toString(),
    };
    const temp = path + "." + randomUUID();
    await writeFile(temp, JSON.stringify(result), { mode: 0o600, flag: "wx" });
    await rename(temp, path);
    return result;
  } finally {
    client.close();
  }
}
