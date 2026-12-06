import { createHash } from "node:crypto";

export function strategyProof(owner, slot, config) {
  const strategy = {
    schema: "perpwake.strategy.v1", owner: owner.toLowerCase(), slot,
    strategy: "Relay BTC paired shadow", venues: ["Aster", "Lighter"],
    initialMode: "rules-only", config: { ...config, latency: Math.max(config.latency, 300) },
  };
  const journal = JSON.stringify(strategy);
  return { journal, digest: createHash("sha256").update(journal).digest("hex") };
}
