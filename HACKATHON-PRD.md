# PerpWake foundation

**Engineering decision · 4 December 2026 IST.** Build an instrument that can answer one trader’s question reliably. After a reference venue moves, could a specific size have traded on Arcus in time, and what would remain after crossing out and paying fees? The product covers BTC, ETH, SOL, XRP and DOGE, plus NVDA as an equity-linked comparison. The operator can inspect why the system acted, what it could have known then, and how much exposure remains.

![Paper replay with partner checks, testnet transaction preparation and public receipt verification](docs/architecture.svg)

## What motivated the build

The team’s pre-kickoff wallet study motivated two hypotheses. A reference move might support a directional trade after costs or help a maker reduce exposed inventory. The wallet’s private trigger is unknown. The current implementation tests the directional hypothesis. Testing inventory protection needs queue and cancellation evidence, including the value of both avoided adverse fills and missed beneficial fills. The earlier study and prototype are documented in the [timeline and provenance](docs/event-audit.md). The wallet provides publicly inspectable activity. [Wallet](https://arcusscan.xyz/address/0x00cb7b8d4b50061677c170b8c69a7ea2eb25aad1)

## First release and its boundaries

| Component | Implemented contract |
| --- | --- |
| Recorder | Three public WebSockets, six explicit markets, newline-delimited raw messages with local receipt time. Each completed capture covers all 18 venue/market combinations. A disconnect terminates that capture. A partial file remains distinguishable from a completed one. |
| Market mapping | Arcus USD perps for BTC, ETH, SOL, XRP, DOGE and NVDA against the corresponding USDT instruments on Binance and Bybit. USD/USDT parity and one underlying unit are research assumptions. Estimate a separate normal price offset for each reference. |
| Time and feed quality | Arcus timestamps use microseconds. Binance transaction time and Bybit matching-engine time use milliseconds. Reject unknown shapes, out-of-order arrival and regressed update IDs. Invalidate empty or crossed books. Equal-millisecond arrivals become available on the next tick. Count missing or stale feeds individually. |
| Decision policy | Check every 100 ms. All three books must be within 200 ms of local receipt and 500 ms of source time. Ten earlier observations are needed for a rolling median basis. Sample at most once a second and expire samples after 30 seconds. Subtract both taker fees, an estimated exit half-spread and a 2 bp uncertainty buffer. Require more than 1 bp residual edge plus independent directional support from Bybit. |
| Paper execution | Allow one open order or position per instrument. Entry is a limit IOC arriving after 100 ms. Size is capped by a market-specific inventory limit, $250 per order and displayed liquidity. Simulate the opposite touch two seconds after entry plus exit latency. A partial or unpriced exit blocks new entries on that market and keeps the residual visible. Full-session net is unknown while inventory is open. |
| Audit | Store the raw input SHA-256, implementation schema, settings, market parameters, ordered book IDs, decision reasons and fill outcomes. A journal digest binds the serialized header and every tick. The raw digest and code revision are also necessary to independently reproduce it. |

The research profile uses 2.25 bp per NVDA taker leg and 4.5 bp for each of the five cryptocurrencies, verified against Arcus market metadata on December 4. It intentionally rounds order size to coarser lots than the venue permits. Quotes on each feed are independent. Public L1 shows displayed size and cannot guarantee a fill, a queue position or actual order latency. Spot FX, stock adjustment factors, funding, capital costs, market impact beyond top of book, exchange minimums for every live order and cross-market margin require separate production models. The simulator reports approximate USD using JavaScript numbers. Monetary settlement needs exact scaled units. [Arcus BBO](https://docs.arcus.xyz/api-reference/market-data/bbo.md) · [Binance book ticker](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Individual-Symbol-Book-Ticker-Streams) · [Bybit order book](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook)

## What happened on real data

All runs below began after the December 3, 10:30 p.m. IST kickoff. The earlier wallet-study capture is separately identified in the provenance record.

| Start, December 4 IST | Instruments | Raw packets | Result |
| --- | --- | ---: | --- |
| 1:27:43 a.m. | NVDA and ETH | 55,262 | 479 fully priced checks after warm-up, zero entries |
| 1:41:22 a.m. | BTC, ETH, SOL, XRP, DOGE and NVDA | 227,519 | Usable quotes on all 18 feeds, zero entries |

An earlier six-market capture attempt ended at a Binance disconnect. The recorder kept a partial file and the table excludes that attempt. The completed 30-second subscription test establishes connectivity and repeatability. Its flat paper balance provides no evidence of profitable execution. [Two-market session](docs/evidence/fresh-session.json) · [Six-market session](docs/evidence/six-market-session.json)

## Architecture after the foundation

Keep one process and one event writer while establishing reproducibility. Raw input and the journal remain append-only local files. A market registry will version contract multipliers, quote FX, session calendar, funding, tick tiers and account fee class at a known timestamp. The next recorder should also capture monotonic nanoseconds, clock-offset estimates, session IDs, reconnect boundaries and dropped-message counters. Start a new epoch on reconnect, warm up again, and reconcile any open orders before enabling execution. Preserve the current reader for archived packets.

Use the same decision and state transitions for paper, shadow and supervised execution. A future live adapter must implement client order IDs, bounded time in force, partial execution, cancel/replace, late acknowledgment and restart reconciliation. Persist intent before transmission. Deduplicate fills by venue, account and trade ID. On ambiguous submission, query the venue by the existing ID before any retry. Arm the Arcus dead-man’s switch for resting orders. Apply operator pause, order-rate, max inventory, daily loss and exposure caps across markets. Canceling resting orders leaves open exposure to reconcile. Live mode requires authoritative balances, position and fill streams plus explicit owner authorization. [Arcus authentication](https://docs.arcus.xyz/api-reference/authentication.md) · [Arcus trading WebSocket](https://docs.arcus.xyz/guides/websocket-trading.md) · [Schedule cancel-all](https://docs.arcus.xyz/api-reference/exchange/schedule-cancel-all-dead-mans-switch.md)

The sponsored paper session now reads its operating reserve and onchain depth before capturing market data. The exact checks and their expiry accompany the journal. A bounded model adapter can accept or decline a simulated refill. Running it on the funded team account and integrating owner-authorized signing remain the next stage. The signer must independently revalidate the proposed action and reconcile actual fees and balance changes before rearming the strategy.

## Three sponsor integrations

| Partner | Implemented | Next demonstration |
| --- | --- | --- |
| Hedera | Read a testnet SAUCE/WHBAR quote, assess the HBAR reserve, size a capped refill, and pause new paper entries until the reserve is funded. Prepare an unsigned simulated refill when eligible. Prepare an HCS report digest and verify a receipt. | Demonstrate an AI-selected, signed, settled DeFi action and positive or negative balance changes in the team account. Verify the separately published report receipt. |
| Uniswap Foundation | Quote two sizes across six direct v3 pools. Apply the result as a per-market check at decision time. The linked reports retain block, token units, pool, fees and quoted outputs. | Compare the filter on held-out sessions. Show the result in the demo and submit the developer feedback form. |
| ENS | Resolve a Sepolia onchain name's agent context and HTTPS report pointer at runtime. | Configure a registered team name, deploy the public reader and demonstrate changing the endpoint. |

[Evidence and exact partner workflows](docs/sponsor-agent.md)

The Hedera Smartest DeFi Agent track requires an agent-decided, executed Hedera DeFi action. The separate profitability track requires genuine non-builder income, an agent-paid input and inspectable accounts. Pursue Smartest DeFi Agent first. The testnet swap serves treasury operations. Trading P&L and report-service revenue have separate ledgers. Submission closes **December 6 at 10:30 p.m. IST**. [Official partner criteria](https://ethglobal.com/events/agenticmarkets/prizes) · [Submission details](https://ethglobal.com/events/agenticmarkets/info/details) · [SaucerSwap deployments](https://docs.saucerswap.finance/developers/contracts) · [Uniswap quoter guide](https://developers.uniswap.org/docs/sdks/v3/guides/swapping/quoting) · [Stock-token mechanics](https://docs.robinhood.com/chain/stock-tokens/) · [ENS agent records](https://docs.ens.domains/ensip/26/)

## Team handoff and decision gates

| Owner | Next deliverable | Acceptance |
| --- | --- | --- |
| Ujjawal · market data | Record distinct sessions covering US equity hours and after-hours for NVDA, plus liquid and quiet periods for all five crypto markets. Supply raw checksums, time ranges, observed fee metadata, symbol/contract identity and per-feed availability. | Another teammate reproduces the packet counts and digest. Report missing intervals, clock anomalies and the share of checks with all three fresh books. Freeze the split by session before evaluating holdout results. |
| Saad · QA and demo | Reproduce a clean install, run both demo paths, independently hash a journal and narrate one simulated fill, a cost refusal and an unpriced exit. Exercise a disconnect, an existing output path and a malformed input. | Provide observed versus expected output, raw/session IDs, failing line for any defect, and a short recorded walkthrough that clearly labels synthetic, real observation, paper execution and testnet settlement. |
| Ambuj · Web3 and policy | Connect owner identifiers, run the bounded model and integrate local signing, reconcile the testnet transaction and publish the report via ENS. | One allowlisted, bounded testnet transaction with public confirmation and a genuine blocked action. Sponsor links and actual costs appear in the demo. No production keys needed for the foundation. |

**Hackathon cut line.** On December 4, verify the Hedera read-only treasury quote and rejection paths and gather independent captures. On December 5, prioritize one verified testnet action and a shareable report. On December 6, run a clean-machine check and record the evidence before submission. Ship only integrations the team can demonstrate. For the testnet step Ambuj will need a funded testnet account, fee balance, required token associations and a locally controlled signer. ENS will need a Sepolia account, registration resources and a public HTTPS endpoint. Teammate GitHub invitations can use the addresses or handles Ambuj provides later.

**Profitability gate.** Freeze parameters before evaluating additional sessions. Compare a no-trade baseline, a naive Binance-move rule, the current basis-and-cost filter and, once depth or queue evidence exists, an inventory-protection rule. Report attempts, misses, partial fills, unpriced exits, open risk, fees, realized net, drawdown and session-level confidence intervals. Stress 50/100/250 ms latency, fee tiers and lower executable depth. Suggested research minimums are 10 distinct holdout sessions and 200 completed held-out round trips before interpreting directional returns. Any conclusion needs positive after-cost results under sensitivity tests, sufficient coverage and a defensible treatment of open risk. These are team research milestones. Persistent abstention is a reason to revisit the product hypothesis.
