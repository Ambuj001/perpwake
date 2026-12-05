# Funding Relay from Hedera

Design decision, 5 December 2026. Hosted Relay uses simulated balances and real public quotes. The Profile reads native HBAR and Circle USDC on Hedera mainnet. The funding route below is proposed. A live transfer, venue credit, withdrawal and signed production order have yet to validate it.

## What the user sees

1. Sign into Profile. Resolve the wallet's EVM alias to a Hedera mainnet account. Show its account ID, HBAR balance and USDC association. If resolution fails, guide account activation before displaying deposit instructions. Keep a fee reserve in HBAR.
2. Choose a total allocation and a maximum allocation at each venue. Show the treasury balance, margin credited at Aster, margin credited at Lighter and transfers in progress separately. Money in transit contributes zero available trading margin.
3. Quote a transfer into the user's own Arbitrum wallet. Verify chain IDs, exact token contracts, recipient, expected and minimum output, expiry, fees, destination gas and recovery route. Ask the owner to approve that quote. A fresh quote is required if any material term changes.
4. Use Aster's current deposit configuration and Lighter's current deposit instructions for that specific account. Resolve the market collateral, convert only if required and check minimums. Reconcile the source transaction, destination receipt and venue account credit independently. A bridge success alone does not unlock trading. A timeout enters reconciliation before any retry.
5. Enable trading only once both accounts report enough free margin and gas reserves. Give each agent separate limits. Authorize a revocable order signer with the smallest permissions supported by the venue. Keep withdrawal and bridge authority with the user. Rebalancing needs its own approved limits, destinations and daily budget.
6. When the user stops Relay, disable entries, cancel resting orders, reconcile fills, close remaining exposure under its mandate and verify flat positions. Show withdrawable margin after pending settlement. Quote a return route separately and let the owner authorize it.

## Route decisions

| Question | Finding |
| --- | --- |
| Can Hedera be the home treasury? | Yes. Circle identifies native USDC as 0.0.456858. The mirror node can read balances independently of the wallet's selected EVM network. |
| Is there a common funding network? | Aster documents a source-chain vault on Arbitrum One. Lighter's live deposit-networks endpoint returned Arbitrum One, Base, HyperEVM, Avalanche C-Chain and Arc. Arbitrum One is the verified overlap. Each venue has its own collateral ledger. |
| How can funds leave Hedera? | Squid with Axelar is a candidate. Obtain a live quote for the exact outbound token, amount, recipient and chain, then verify a credited test round-trip with separate owner authorization. Circle's published CCTP domain table omits Hedera. Hashport was decommissioned in May 2026. |
| Which alternatives actually trade on one chain? | GMX and Gains both support trading on Arbitrum. Their execution models require separate research into oracle prices, order processing, price impact and fees. Their displayed prices cannot be treated as firm orders at the displayed size. |
| Does an omnichain service solve this? | Orderly offers common order-book infrastructure to its own builders. Two interfaces on that book may show the same liquidity. Orderly does not provide a pooled Aster/Lighter margin account. |

Sources checked on 5 December 2026. [Circle Hedera USDC](https://www.circle.com/multi-chain-usdc/hedera) · [Circle CCTP domains](https://developers.circle.com/cctp/concepts/supported-chains-and-domains) · [Hedera and Axelar](https://hedera.com/blog/axelar-connects-hedera-expanding-the-gateway-to-onchain-finance/) · [Squid quote API](https://docs.squidrouter.com/getting-started/integrator-quickstart) · [Hashport closure](https://www.hashport.network/) · [Aster deposit API](https://github.com/asterdex/api-docs/blob/master/V3%28Recommended%29/EN/aster-chain.md) · [Lighter live deposit networks](https://mainnet.zklighter.elliot.ai/api/v1/deposit/networks) · [GMX](https://gmx.io/trading) · [Gains](https://docs.gains.trade/) · [Orderly](https://github.com/OrderlyNetwork/documentation-public/blob/main/build-on-omnichain/building-on-omnichain.mdx)

## Trade execution and evidence

Keep bridges, treasury signing, external model calls and HCS publication outside the order loop. Measure venue event → VPS receive → decision → dispatch → exchange acknowledgement → fill separately for each leg. Use a monotonic clock for local intervals, record wall-clock skew and track p50, p95 and p99 under load. Public ticks measure only the first portion of this path.

Before entry, check both live bid/ask prices, sizes, quote age, inter-venue skew, stablecoin conversion, position limits, collateral and exchange status. Compare the executable sell bid with the executable buy ask. Deduct entry and exit fees on both venues, exit spread, adverse price movement during submission, funding and amortized rebalancing costs. A probability that a spread will narrow is only a filter. It does not measure the size of gains or losses.

Treat each leg as independently fallible. Persist intent and a per-venue client order identifier before dispatch. Size a hedge from confirmed filled quantity. Reconcile acknowledgements and fills before retrying. Bound unhedged notional and duration. If a leg fails, cancel its remainder, reconcile the hedge and reduce exposure under the signed loss budget. Stop new entries while any venue's order state is unknown.

The current hosted simulation evaluates every 100 ms and checkpoints about every five seconds. The hosted BTC release applies a 300 ms minimum modeled delay. That is the published standard-account taker delay before additional transport, queueing and software latency. The hosted scanner uses assumed fee floors. It has no live account fee or fill evidence. Require forward sessions across multiple market conditions, with fresh FX, quote-depth coverage and realistic asymmetric execution and exit costs. Report opportunities, rejects by reason, simulated partials and net P&L. A session with no trades is a valid outcome. [Lighter account-tier timings](https://nautechsystems.github.io/nautilus_docs/latest/integrations/lighter/)

## Release decision

Before enabling funded hosting, verify venue eligibility for the user and hosting location, delegated signers, durable order reconciliation after restart, capital isolation across agents, kill switch, actual account tiers, full funding and withdrawal recovery, and after-cost performance. The free VPS is currently a shadow host. A signed Hedera receipt attests to a checkpoint hash and consensus time. It does not certify venue fills, a profitable strategy or an execution latency.
