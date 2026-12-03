# PerpWake

PerpWake is an early-stage execution agent for perpetual futures. The first target is Arcus NVDA-USD, using normalized reference prices from Binance and optional confirmation from Bybit.

The initial build evaluates decisions in paper mode. A visible price gap can persist across venues, so the policy adjusts for the normal basis and tests whether the remaining edge clears estimated fees, spread and an uncertainty buffer. Position size is bounded by available depth, order notional and current inventory. A trade that reduces exposure is capped at the existing position.

## Run locally

Requirements are Node.js 22 or later and npm. The current build uses Node's standard library and needs no API keys.

```sh
npm test
npm run --silent demo
```

The included NVIDIA scenario is synthetic. It produces four decision receipts for an opening proposal, a reduction proposal, a gap explained by normal basis, and a stale reference quote. Each receipt includes the input frame, policy, decision, and a SHA-256 hash of the preceding fields serialized as JSON. Repeat the run with the same input to reproduce the hashes.

To replay a different set of snapshots, use `node src/replay.js path/to/frames.json`. Follow the [example input](examples/nvda.json). Each frame supplies its own position snapshot. Quote times are local receipt times in milliseconds on the same clock as the decision. Prices must be in compatible quote and contract units. A basis offset expresses the usual Arcus midpoint minus the reference midpoint, estimated before the decision. A secondary reference, if supplied, needs its own offset.

## Integration milestones

1. Normalize and record timestamped Arcus, Binance, and Bybit quotes. Test on held-out captures with executable exit prices and simulated order latency.
2. Use a size-specific Uniswap quote in the pricing evidence.
3. Exercise a bounded DeFi action on Hedera testnet and anchor its decision receipt.
4. Publish a report endpoint discoverable through ENS.

The current replay evaluates intents and modeled costs. It does not simulate fills, report realized profit, send exchange orders, or settle transactions.
