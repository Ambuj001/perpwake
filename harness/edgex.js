import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import ccxt from "ccxt";
import { contracts } from "../src/edgex-market.js";
const bridge = fileURLToPath(new URL("./edgex-sdk.py", import.meta.url));
function number(v) {
  if (v == null || v === "" || !Number.isFinite(Number(v)))
    throw Error("Missing edgeX account field");
  return Number(v);
}
export class EdgeX {
  id = "edgex";
  options = {};
  has = { fetchOrder: true, fetchTradingFee: true };
  features = {
    swap: { linear: { createOrder: { timeInForce: { IOC: true } } } },
  };
  constructor(config) {
    this.config = config;
  }
  checkRequiredCredentials() {
    for (const key of [
      "accountId",
      "apiKey",
      "secret",
      "password",
      "tradingPrivateKey",
    ])
      if (!this.config[key]) throw Error("Missing edgeX " + key);
  }
  async loadMarkets() {
    const rows = await contracts();
    this.markets = Object.fromEntries(
      rows.map((info) => {
        const base = info.contractName.slice(0, -4),
          symbol = base + "/USDC:USDC";
        return [
          symbol,
          {
            id: info.contractId,
            base,
            symbol,
            quote: "USDC",
            settle: "USDC",
            swap: true,
            linear: true,
            active: true,
            contractSize: 1,
            taker: number(info.defaultTakerFeeRate),
            limits: { amount: { min: number(info.minOrderSize) } },
            info,
          },
        ];
      }),
    );
    return this.markets;
  }
  amountToPrecision(s, x) {
    return ccxt.decimalToPrecision(
      x,
      ccxt.TRUNCATE,
      this.markets[s].info.stepSize,
      ccxt.TICK_SIZE,
    );
  }
  priceToPrecision(s, x) {
    return ccxt.decimalToPrecision(
      x,
      ccxt.ROUND,
      this.markets[s].info.tickSize,
      ccxt.TICK_SIZE,
    );
  }
  async call(action, args = {}) {
    this.checkRequiredCredentials();
    return new Promise((resolve, reject) => {
      const p = execFile(
        this.config.pythonPath ||
          fileURLToPath(
            new URL(
              "../node_modules/.cache/perpwake-mainnet/edgex/bin/python",
              import.meta.url,
            ),
          ),
        [bridge],
        { timeout: 15000, maxBuffer: 1024 * 1024 },
        (err, out) => {
          if (err) return reject(Error("edgeX private response unavailable"));
          try {
            resolve(JSON.parse(out));
          } catch {
            reject(Error("Invalid edgeX response"));
          }
        },
      );
      p.stdin.on("error", reject);
      p.stdin.end(JSON.stringify({ config: this.config, action, args }));
    });
  }
  async fetchTradingFee(symbol) {
    const m = this.markets[symbol],
      d = await this.call("settings");
    if (d.status !== "NORMAL" || d.isLiquidating !== false)
      throw Error("Account unavailable");
    const settings = [
      d.contractIdToTradeSetting?.[m.id],
      d.defaultTradeSetting,
    ];
    const rule = settings.find((s) => s?.isSetFeeRate === true);
    return { taker: rule ? number(rule.takerFeeRate) : m.taker };
  }
  async fetchBalance() {
    const d = await this.call("balance");
    const a = d.collateralAssetModelList.find(
      (x) => String(x.coinId) === "1000",
    );
    return {
      free: { USDC: number(a.availableAmount) },
      total: { USDC: number(a.totalEquity) },
    };
  }
  async fetchPositions(symbols) {
    const d = await this.call("positions");
    return d.positionList
      .map((p) => {
        const m = Object.values(this.markets).find(
          (m) => m.id === p.contractId,
        );
        const qty = number(p.openSize);
        return {
          symbol: m?.symbol ?? String(p.contractId),
          contracts: Math.abs(qty),
          side: qty >= 0 ? "long" : "short",
        };
      })
      .filter((p) => !symbols || symbols.includes(p.symbol));
  }
  async fetchOpenOrders() {
    const d = await this.call("open");
    if (!Array.isArray(d.dataList)) throw Error("Missing active orders");
    return d.dataList;
  }
  async createOrder(s, type, side, size, price, params) {
    if (type !== "limit" || params.timeInForce !== "IOC")
      throw Error("Only IOC limits are supported");
    const d = await this.call("submit", {
      contract_id: this.markets[s].id,
      side: side.toUpperCase(),
      size: String(size),
      price: String(price),
      client_order_id: randomUUID().replaceAll("-", ""),
      reduce_only: params.reduceOnly,
    });
    return { id: d.orderId };
  }
  async fetchOrder(id, s) {
    const d = await this.call("receipt", { id });
    const r = d.find((o) => o.id === id && o.contractId === this.markets[s].id);
    if (!r) return { id, status: "open" };
    return {
      id,
      status:
        {
          FILLED: "closed",
          CANCELED: "canceled",
          REJECTED: "rejected",
          EXPIRED: "expired",
        }[r.status] ?? "open",
      filled: number(r.cumFillSize),
      average:
        number(r.cumFillSize) > 0
          ? number(r.cumFillValue) / number(r.cumFillSize)
          : null,
    };
  }
}
