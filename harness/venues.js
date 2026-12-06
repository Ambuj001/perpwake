import { testnetVenues } from "./testnet-feed.js";
// Exchange credentials stay on the operator's device. The browser receives capabilities and quotes.
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { verifyMessage } from "viem";

// Adapters that expose authenticated taker fees, order lookup and linear IOC orders in the pinned CCXT version.
export {mainnetVenues as arbitrageVenues} from "./mainnet-orders.js";
import {mainnetVenues as arbitrageVenues,configureMainnet} from "./mainnet-orders.js";
export const venueNames = {
  edgex:"edgeX",
  hyperliquid: "Hyperliquid",
  dydx: "dYdX",
  lighter: "Lighter",
  paradex: "Paradex",
  aster: "Aster",
  grvt: "GRVT",
  apex: "ApeX",
};
const challenges = new Map(),
  grants = new Map(),
  clients = new Map();
const accountPath =
  process.env.PERPWAKE_VENUES_FILE ||
  join(homedir(), ".config/perpwake/venues.json");
export class VenueError extends Error {}
export function fail(reason) {
  throw new VenueError(reason);
}

async function settings() {
  try {
    const info = await stat(accountPath);
    if (!info.isFile() || info.mode & 0o077)
      fail("Set the local venues file permissions to 600.");
    const config = JSON.parse(await readFile(accountPath, "utf8"));
    if (!/^0x[0-9a-f]{40}$/i.test(config.owner) || !config.venues)
      fail("Check owner and venues in the local venues file.");
    return config;
  } catch (e) {
    if (e.code === "ENOENT") return {};
    if (e instanceof VenueError) throw e;
    fail("Cannot read the local venues file.");
  }
}
export function checkGrant(input) {
  const grant = grants.get(input.grant);
  if (
    !grant ||
    grant.until < Date.now() ||
    grant.owner !== input.owner?.toLowerCase()
  )
    fail("Reconnect your EVM owner to the local venue connector.");
  return grant.owner;
}
export async function venueAccess(action, input) {
  const owner = String(input.owner).toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(owner))
    fail("Connect an EVM owner wallet first.");
  if (action === "challenge") {
    const message =
      "Link PerpWake on this device\nOwner: " +
      owner +
      "\nAccess: read venue accounts and configure agents\nNonce: " +
      randomBytes(24).toString("hex");
    challenges.set(owner, { message, until: Date.now() + 120000 });
    return { message };
  }
  const c = challenges.get(owner);
  challenges.delete(owner);
  if (
    !c ||
    c.until < Date.now() ||
    !(await verifyMessage({
      address: owner,
      message: c.message,
      signature: input.signature,
    }).catch(() => false))
  )
    fail("Wallet signature unavailable or expired.");
  const config = await settings();
  if (config.owner && config.owner.toLowerCase() !== owner)
    fail("This device is configured for another EVM owner.");
  const grant = randomBytes(24).toString("hex");
  grants.set(grant, { owner, until: Date.now() + 3600000 });
  return {
    grant,
    venues: Object.entries(venueNames).map(([id, name]) => {
      const v = config.venues?.[id];
      return {
        id,
        name,
        configured: Boolean(v),
        sandbox: Boolean(v?.sandbox),
        allowTestnetArbitrage: testnetVenues.includes(id) && v?.sandbox === true && v.allowTestOrders === true,
        allowArbitrage: arbitrageVenues.has(id) && v?.allowArbitrage===true && !v.sandbox,
        allowReduce: v?.allowArbitrage !== true && v?.allowReduce === true && reducible.has(id),
        allowEntry:
          id === "hyperliquid" &&
          v?.sandbox === true &&
          v.allowTestOrders === true,
      };
    }),
  };
}
export const reducible = new Set(["hyperliquid", "paradex", "aster"]);
export async function clientFor(id, owner, network = "mainnet") {
  if (!Object.hasOwn(venueNames, id)) fail("Unknown perpetual venue.");
  const config = await settings();
  if (config.owner && config.owner.toLowerCase() !== owner.toLowerCase())
    fail("Local venue owner changed.");
  const v = config.venues?.[id] || {};
  const sandbox = network === "testnet";
  if (sandbox && (!testnetVenues.includes(id) || v.sandbox !== true || v.allowTestOrders !== true))
    fail("Configure a dedicated testnet-only signer for " + id + ".");
  if (!sandbox && v.sandbox) fail("This route requires a mainnet exchange account.");
  const key = owner + "/" + network + "/" + id;
  const fingerprint = createHash("sha256").update(JSON.stringify(v)).digest("hex");
  if (clients.get(key)?.fingerprint !== fingerprint) {
    const ccxt = (await import("ccxt")).default;
    const options = {
      enableRateLimit: true,
      timeout: 6500,
      options: { defaultType: "swap" },
    };
    for (const field of [
      "apiKey",
      "secret",
      "password",
      "walletAddress",
      "privateKey",
      "accountId",
      "uid",
    ]) {
      if (typeof v[field] === "string") options[field] = v[field];
    }
    const client = id==="edgex"?new (await import("./edgex.js")).EdgeX(v):new ccxt[id](options);
    if (sandbox || v.allowArbitrage) configureMainnet(client,v);
    if (v.sandbox) client.setSandboxMode(true);
    clients.set(key, { client, fingerprint });
  }
  return {
    client: clients.get(key).client,
    feeBudget:v.takerFeeBudgetBps,
    configured: Boolean(config.venues?.[id]),
    allowEntry:
      id === "hyperliquid" && v.sandbox === true && v.allowTestOrders === true,
    allowArbitrage: sandbox || (arbitrageVenues.has(id) && v.allowArbitrage===true && !v.sandbox),
    allowReduce: v.allowArbitrage !== true && v.allowReduce === true && reducible.has(id),
    sandbox: Boolean(v.sandbox),
  };
}
export async function contracts(id, owner) {
  const { client, configured, allowEntry, allowReduce, sandbox } =
    await clientFor(id, owner);
  const markets = await client.loadMarkets();
  const pairs = Object.values(markets)
    .filter(
      (m) =>
        m.active !== false &&
        m.swap &&
        m.linear &&
        /^(USD|USDC|USDT)$/.test(m.quote),
    )
    .map((m) => m.symbol)
    .sort();
  let account = "Public market data";
  if (configured) {
    try {
      client.checkRequiredCredentials();
      await client.fetchPositions();
      account = "Account data readable";
    } catch {
      account = "Account authentication unavailable";
    }
  }
  return {
    pairs,
    account,
    sandbox,
    allowEntry: allowEntry && account === "Account data readable",
    allowReduce: allowReduce && account === "Account data readable",
  };
}
export function getContract(client, pair) {
  const m = client.markets?.[pair];
  if (
    !m?.swap ||
    !m.linear ||
    m.active === false ||
    !["USD", "USDC", "USDT"].includes(m.quote) ||
    !(m.contractSize > 0)
  )
    fail("Select a listed linear perpetual contract.");
  return m;
}
export function quote(book, market, now = Date.now()) {
  const [bid, bidLots] = book.bids?.[0] || [],
    [ask, askLots] = book.asks?.[0] || [];
  const bidSize = bidLots * market.contractSize,
    askSize = askLots * market.contractSize;
  if (
    ![bid, ask, bidSize, askSize, book.timestamp].every(
      (v) => Number.isFinite(v) && v > 0,
    ) ||
    ask < bid
  )
    return null;
  return {
    valid: true,
    bid,
    ask,
    bidSize,
    askSize,
    eventUs: book.timestamp * 1000,
    receivedAtMs: now,
    sequence: book.nonce ?? book.timestamp,
  };
}

// Each session owns its subscription. A stopped session never tears down a sibling's socket.
export async function venueBookStream(client, market, sandbox, update) {
  const ccxt = (await import("ccxt")).default;
  const Adapter = ccxt.pro?.[client.id];
  if (!Adapter) return () => {};
  const stream = new Adapter({
    enableRateLimit: true,
    options: { defaultType: "swap" },
  });
  if (!stream.has.watchOrderBook) return () => {};
  if (sandbox) stream.setSandboxMode(true);
  stream.setMarketsFromExchange(client);
  let active = true;
  async function consume() {
    while (active) {
      try {
        const book = await stream.watchOrderBook(market.symbol);
        if (active) update(quote(book, market));
      } catch {
        if (!active) return;
        update(null);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
  }
  void consume();
  return () => {
    active = false;
    void stream.close().catch(() => {});
  };
}
