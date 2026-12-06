# PerpWake

## RiskDesk (read-only)

Open **Terminal → RiskDesk**, choose a market, and enter a sell size in
base tokens. The price-impact check compares your requested size against a
roughly ten-times-smaller quote from the same Uniswap V3 pool and block.
It shows both quotes, the block and pool, and the verdict: **ALLOW (quote
check only)**, **REDUCE SIZE**, or **HOLD** when evidence is unavailable.
The displayed result counts down to expiry and becomes **STALE** until
rechecked. It never signs or sends orders. Spot quotes are not perp depth,
executable prices, or profit forecasts.

The tab uses the same-origin `GET /api/riskdesk?market=ETH-USD&amount=1`
Vercel function. A static-only preview cannot serve this endpoint.
Run `node --test test/riskdesk.test.js` for the read-only checks.

## HBAR funding and arbitrage agent

Run `npm run agent:cycle -- --dry-run` to compare 1,000, 5,000 and 20,000 HBAR on SaucerSwap, Hyperliquid and Lighter. The screen matches 24 hourly funding prints, models 48-hour carry and deducts round-trip costs. It assumes an unchanged exit basis and prefunded accounts. Rebalancing costs and execution depth must be verified before entry. A separate WETH check reports the pinned Uniswap quotes and the reason to skip if the matching Hedera reference is missing.

`npm run agent:cycle -- --watch` appends shadow decisions to `captures/part-a/cycles.ndjson` once per minute after each cycle, and stops on a treasury proposal requiring a signature. This is a foreground worker command. It uses the public Hedera account by default. Model review is optional and can call Bedrock once per cycle when configured. Set `AWS_REGION`, `PERPWAKE_BEDROCK_MODEL_ID` and `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in `/home/container/.bedrock.env` on Nodaroo (region `us-east-1`) and restart it to load changes.

Run `node scripts/hedera-setup.js` to inspect balances and token associations and prepare unsigned testnet setup proposals. Topic setup is distinct from trade execution. The owner must add a verified topic ID before the account page can display on-chain decisions.

Public market inputs → estimated funding and costs → model review → risk checks → shadow journal. The separate testnet reserve check can produce a simulated SaucerSwap transaction for owner review. Its final result is verified against the Hedera mirror. [Wallet lookup](reader/agent.html) · [Recorded decision and limitations](docs/evidence/part-a-hbar.json) · [Receipt verifier](src/sponsors/receipt.js)

PerpWake compares executable prices across perpetual DEXs. **Relay** evaluates two strategies: a long and short on two DEXs, or a one-sided DEX position informed by Binance and Bybit. The public scanner shows estimated spreads after costs. The local connector supports monitoring, shadow sessions and owner-authorized orders on eligible funded accounts. [Live scanner](https://perpwake.vercel.app/terminal.html#opportunities) · [31-market forward test](docs/evidence/relay-universe-forward.json) · [Six-market observation](docs/evidence/relay-six-market-forward.json) · [Relay setup](harness/README.md#relay-arbitrage)

**December 5, 2026 · Mainnet connector update.** Relay looks for price gaps. Vector follows a rise or fall confirmed across venues. Both can use dedicated Hyperliquid, Lighter, Aster, edgeX, GRVT and Paradex accounts after private checks and an owner signature. [Account setup and verification](harness/README.md#mainnet-setup)

The [Profile](https://perpwake.vercel.app/dashboard.html#profile) holds wallet access, connector pairing, exchange configuration status, agent memory and Hedera mainnet journal receipts. The local connector supports HCS publication with a signed fee cap and Mirror Node verification. Historical research commands and recordings below use their original networks. [Hedera mainnet setup](harness/README.md#hedera-mainnet)


The original Arcus recorder independently reproduces its decisions for BTC, ETH, SOL, XRP, DOGE and the NVDA equity-linked perpetual.

[Owner setup and requirements](docs/operator-setup.md) · [Hosted session reader](https://perpwake.vercel.app) · [How the three sponsors work](docs/sponsor-agent.md) · [End-product diagram](docs/end-product.svg) · [Architecture and research](HACKATHON-PRD.md) · [ETHGlobal audit and AI attribution](docs/event-audit.md) · [Design references](docs/design-references.md) · [MIT license](LICENSE)

## Run from a clean checkout

Use **Node.js 22 or newer** and npm. Public reads and offline paper replay require no API keys. The lockfile pins the viem and Hiero SDK dependencies.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

## Observe live markets

```sh
npm run --silent agent:watch -- captures/sponsored 90 2
```

Each cycle saves its sponsor checks, opens 18 public books and appends decisions to `journal.ndjson.partial` as packets arrive. Each 100 ms decision uses only earlier packets. A quiet connection can delay journal writes until the next packet. New entries need the dedicated Hedera testnet reserve and usable reference depth. Closing an existing paper position still follows the exit policy. Missing accounts, feeds and quotes appear as explicit outcomes.

The agent saves a completed `audit.json` after replaying the same bytes, matching the live journal and full report, checking all 18 books and calculating a second result with the sponsor checks disabled. A disconnected capture retains partial files. Each bounded session starts flat. The watcher stops between cycles if its sponsored account has an unresolved paper position or order.

```sh
# Set SESSION to the directory printed by the watcher.
npm run --silent agent:audit -- "$SESSION"
```

Saad can run this offline on a copied session directory. Keep the raw capture, journal, preflight, report and audit together. The audit includes the number of ticks with three fresh books, individual feed gaps, entry proposals, fills, open exposure, modeled fees and the control results. These hashes detect altered local artifacts. The venue feeds do not sign the recordings. [Verified session evidence](docs/evidence/live-operation.md)

`HEDERA_ACCOUNT_ID` enables the team reserve check and `ENS_NAME` enables name discovery. Both are public identifiers. A funded account is required for an eligible refill. To prepare one locally, run `npm run agent:prepare-refill`.

A second command, `npm run agent:decide-refill`, asks a configured model to accept or decline the exact simulated refill. It supplies only numeric treasury economics and the asset type. The output binds its choice to the candidate and releases the unsigned draft for owner review only after a valid acceptance. Set `PERPWAKE_MODEL_BASE_URL` and `PERPWAKE_MODEL`; an authenticated endpoint may also require `PERPWAKE_MODEL_API_KEY`. Model inference runs only for an eligible candidate. [Decision code](src/treasury-agent.js) · [Model setup and controls](docs/sponsor-agent.md#bounded-ai-decision)

For report discovery, run `npm run agent:discover -- <name.eth>`. For publication, `npm run agent:prepare-anchor -- <report.json> <testnet-topic-id>` rechecks the adjacent capture, journal, preflight and audit, then builds an unsigned HCS message for a funded operator and a topic without custom fees. After posting, `npm run agent:verify -- <report.json> <topic-id> <sequence> <expected-payer-id>` checks the public receipt. `agent:run -- <capture>` can enrich an older recording with current observations. Its report is marked retrospective and held from publication.

| Sponsor | Integration in the running agent |
| --- | --- |
| Hedera | [Read a SaucerSwap quote and operating balances](src/sponsors/hedera.js), [prepare a bounded reserve refill](src/sponsors/refill.js), [check entry eligibility](src/session-policy.js) and [prepare an HCS report digest](src/sponsors/hcs.js). |
| Uniswap | [Six routes, deployed factory and quoter addresses, token units and two-size simulations](src/sponsors/uniswap.js). A size-impact warning can veto new paper entries. [Developer feedback](FEEDBACK.md) |
| ENS | [Sepolia name and report endpoint discovery](src/sponsors/ens.js) for operators and report readers. |

Two 20-second sessions received **136,988 packets** and reproduced their reports from local raw data. With and without the sponsor filter, both produced zero paper entries. See the [first report](docs/evidence/sponsor-session-01.json), [second report](docs/evidence/sponsor-session-02.json) and [technical walkthrough](docs/sponsor-agent.md).

## Record a real session

```sh
mkdir -p captures
npm run --silent record -- captures/session-001.ndjson 90
npm run --silent replay:capture -- captures/session-001.ndjson captures/session-001-journal.ndjson
```

The recorder streams public Arcus BBO, Binance USD-M book ticker and Bybit linear level-one snapshots into a new local file. New recordings declare six instruments in the first line. Each subsequent packet has `v` (venue), `recv` (local UTC epoch milliseconds) and the original `msg`. The recording command requires network access to all three venues. Choose a fresh output filename each time. A failed or disconnected capture leaves a marked partial file. Existing completed files are never overwritten.

Replay reads the input once, optionally writes a tick-by-tick journal, and prints a JSON summary. Set the output journal argument to a new file or omit it to print only the summary. Verify `journalSha256` against `shasum -a 256 captures/session-001-journal.ndjson` or an equivalent SHA-256 utility. Use the same input bytes and code revision to reproduce both hashes. Raw files stay under the ignored `captures/` directory.

Headerless first-generation captures replay under the original NVDA/ETH settings, preserving their original hashes. The first two markets were chosen to match the original research capture. The six-market profile subscribes to 18 books and requires a usable quote on each before publishing a completed file.

## Read the result

- **Coverage** counts raw input rows once and decision ticks per instrument. The per-venue unavailable counts can overlap within a tick.
- **Proposals, entries and closes** are different metrics. A simulated entry may miss its limit or fill partially. An unpriced or partial exit leaves open risk and stops further entries on that market.
- **Net flat USD** is gross closed P&L less modeled fees when the book ends flat. It is null with open exposure. Basis-point return is also null when nothing traded. The core excludes funding and impact beyond displayed size.
- **Event-window evidence.** The six-market session received 227,519 packets across 18 live books and proposed zero trades. No profitability estimate is available from this run. [Six-market result](docs/evidence/six-market-session.json) · [Earlier two-market event-window result](docs/evidence/fresh-session.json)

## Implementation

| File | Responsibility |
| --- | --- |
| [Recorder](src/record.js) | Bounded public sessions and local receipt timestamps |
| [Feed adapters](src/market-data.js) | Instrument mapping, exchange timestamps, sequences and quote validity |
| [Replay](src/capture-replay.js) | Arrival ordering, clock ticks, receipts and hashes |
| [Policy](src/decision.js) | Fee-adjusted signal, reference confirmation and order sizing |
| [Paper ledger](src/paper-session.js) | Prior basis, delayed fills, inventory and P&L |
| [Foundation tests](test/capture.test.js) | Clock ties, stale feeds, profitable and losing synthetic examples, partial fills and open risk |

To inspect a settled Hedera testnet call to the supported SaucerSwap router or WHBAR helper, run `npm run agent:receipt -- <consensus-timestamp>`. Add the original model-approved decision file as the second argument and set `HEDERA_ACCOUNT_ID` to match the successful native call to the team’s exact prepared transaction. Without a decision file the verifier reports a public network call. It checks two Mirror Node records and returns the charged network fee. [Receipt verifier](src/sponsors/receipt.js)

The hosted reader includes four audited recordings. The owner CLI can authorize an eligible transaction, sign locally, persist the intent, submit on testnet and reconcile its receipt. A funded team-account settlement, real model acceptance and a team ENS endpoint remain unverified. Arcus execution is paper-only. [Setup, commands and operating limits](docs/operator-setup.md)

The original team software is MIT-licensed. Third-party market data, partner APIs and linked design guides retain their respective terms.

The [independent QA record](docs/evidence/independent-qa.md) covers replay integrity, risk controls, anonymous access and sponsor receipts. The public Vercel reader supports wallet-free report access and optional EIP-6963 browser-wallet selection. Connection reads the address and chain. Native Hedera operations use the separate owner signing workflow. In the exported reader, choose **Inspect market** to see both spot quote amounts, the source block and the count of decisions held for stale data or costs.


The [overview and recording archive](https://perpwake.vercel.app/) lead into the [research desk](https://perpwake.vercel.app/sessions.html). Select a market to inspect control decisions and both onchain spot quotes. Use [Profile](https://perpwake.vercel.app/dashboard.html#profile) for current connections and mainnet receipt checks. Existing root URLs with a session digest continue to open the matching report.

Vercel runs `npm run build` and serves `dist/`. The build checks the indexed report and audit hashes in `reader/release/`. To publish a new set of recordings, first run `npm run reader:export -- <new-directory> <session-directory> [...]` against the raw sessions. Use the resulting `data/` contents as the next release snapshot. Git builds and raw-session exports share the same page renderer.

### Live markets and ANT shadow research

The terminal’s Live market view opens a read-only server-sent event stream at
`/api/books?market=ANT-USD`. The relay subscribes to each exchange’s public
WebSocket and streams half-second display snapshots. It closes idle upstream
connections when a viewer leaves and renews bounded connections automatically.
Arcus quotes USD perpetuals and the two reference venues quote USDT perpetuals. The display relay is separate
from the event-level research agent.

Run a prospective session with Node 22+ and audit it with Python 3:

```sh
node src/ant-shadow.js /tmp/ant-session.ndjson 360
python3 src/audit-ant-shadow.py /tmp/ant-session.ndjson
```

Use a new journal path for each session. The runner records three exchange books,
public wallet fills, decision inputs and timestamped virtual order placements.
It reserves the full possible holding period after a post to avoid overlapping
simulated positions. The auditor reconciles those placements with the Arcus trade
tape and writes sibling tape and result JSON files. Every run is bounded by the
requested duration. The public terminal links to the latest published completed
audit. Neither the recorder nor the relay requires a wallet key.

### Part A decision preflight
Run `HEDERA_ACCOUNT_ID=0.0.YOUR_ID npm run agent:cycle -- --dry-run` from the repository root. The command reads public market inputs and evaluates a testnet reserve refill. A sufficient reserve ends the cycle with HOLD before model inference. An eligible simulated refill can use Bedrock through the configured local AWS access key and secret (and session token for temporary credentials), with `AWS_REGION` and `PERPWAKE_BEDROCK_MODEL_ID`. If using a compatible endpoint instead, set both `PERPWAKE_MODEL_BASE_URL` and `PERPWAKE_MODEL`. Paired Studio Codex does not configure the treasury model. Never commit credentials. Review the exact transaction with `npm run agent:owner -- refill` on the signing machine. Reconcile a submitted intent with `npm run agent:owner -- reconcile`. Perpetual venues are shadow references. This preflight does not establish a funded swap, HCS publication, or cross-venue trading profit.
