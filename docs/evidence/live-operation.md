# Live operation on December 4, 2026

Two independently bounded 90-second runs observed Arcus, Binance and Bybit across six instruments. The watcher wrote its journal inside the live packet handler. Replaying the raw files offline reproduced both complete journals and both report digests. The audit also recalculated an independent control with the reserve and onchain liquidity checks disabled. Each run returned a Hedera testnet pool quote, six two-size Uniswap comparisons and the Sepolia resolver state. The operating account was unset and the sponsored entry policy returned ACCOUNT_REQUIRED across all six markets.

| Start | Raw packets | Control market ticks | Fresh, warmed checks below the modeled cost threshold | Paper entries |
| --- | ---: | ---: | ---: | ---: |
| [10:36:29 IST](live-operation-01.json) | 321,137 | 5,364 | 3,047 | 0 |
| [10:38:03 IST](live-operation-02.json) | 208,673 | 5,370 | 2,703 | 0 |

Both controls also produced zero proposals. A zero-trade session yields no estimate of realized profitability. Market ticks count each instrument separately. Parallel books, warm-up and per-venue freshness can substantially reduce the usable sample. In the two sessions, BTC had three fresh books on 1,537 of 1,789 ticks. DOGE had them on 412 of 1,789. Repeated evaluations of the same books are correlated.

## Verify the operating path

Use Node.js 22 or newer, install the dependencies with npm ci and run the following from the repository. Each session directory contains capture.ndjson, preflight.json, journal.ndjson, report.json and audit.json.

```sh
npm run --silent agent:watch -- captures/operation 90 2
npm run --silent agent:audit -- "$SESSION"
npm run --silent agent:receipt -- 1796356262.178439105
```

Set SESSION to a completed directory printed by the watcher or to a session unpacked from the team's evidence archive. The audit requires the original raw file and can be run offline. The two-session archive provided to the team is 8,833,272 bytes with SHA-256 `5aa8e96cf57944a36eda4e4a71b8be17b0405a899b15bbab1f4dd76ee254c4f6`. A new network run will have a different hash. The saved audit includes both journals' digests, per-market decision counts and feed coverage. The venue hashes establish repeatability of the captured bytes. Receipt time comes from the recorder's clock. An additional live session was interrupted after journal writes began. The process exited unsuccessfully, preserved both partial files and produced neither a completed report nor an audit.

## Hedera receipt and actual fee

The receipt command matched the top-level transaction record and contract result for a successful scheduled call to the testnet SaucerSwap router at consensus time 1796356262.178439105. The contract record charged **75,600,000 tinybar (0.756 HBAR)**. Its HBAR transfer list debits account 0.0.11717257. The displayed caller corresponds to 0.0.11689387. [Receipt and balance detail](hedera-block-observation.json) The project’s configured maximum is 0.1 HBAR. This observation covers a different scheduled operation. The actual cost of the team's refill still requires its own eligible account, decision and settled transaction. The verifier labels a public call separately. An owner match requires the prepared decision, independently configured payer, matching native SDK transaction ID, calldata, successful result and fee checks. For swaps it also decodes and checks the router output. The balance command now looks up the canonical account alias and reads adjacent pinned blocks. The exact transaction’s transfer list is reported separately. [Transaction record](https://testnet.mirrornode.hedera.com/api/v1/transactions?timestamp=1796356262.178439105) · [Router result](https://testnet.mirrornode.hedera.com/api/v1/contracts/0.0.1414040/results/1796356262.178439105)

## Active responsibilities

Ambuj owns Web3 configuration and collection windows. The watcher performs market-data collection and produces the control comparison. Saad can independently replay the session archive, verify a deliberately altered copy fails and inspect a settled receipt. The original evidence archive stays available for repeat checks.
