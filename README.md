# PerpWake

PerpWake measures whether a price move on Binance or Bybit could support a one-sided trade on Arcus after latency, spread, available size and fees. The foundation records public data and replays it through a deterministic paper account for **NVDA-USD** and **ETH-USD**.

[Architecture and research](HACKATHON-PRD.md) · [Architecture diagram](docs/architecture.svg) · [Team design references](docs/design-references.md)

## Run from a clean checkout

Use **Node.js 22 or newer** and npm. This milestone uses the Node standard library. No packages, accounts or API keys are required.

```sh
npm test
node examples/make-capture.js | node src/capture-replay.js --synthetic -
```

The example invents a reference-price shock and an executable exit to exercise the ledger. The report labels it synthetic. For the original four standalone frame decisions, run `npm run --silent demo`. That older format accepts an externally supplied position per frame and has optional Bybit confirmation. The market-session replay requires all three venues for a new entry.

## Record a real session

```sh
mkdir -p captures
npm run --silent record -- captures/session-001.ndjson 90
npm run --silent replay:capture -- captures/session-001.ndjson captures/session-001-journal.ndjson
```

The recorder streams public Arcus BBO, Binance USD-M book ticker and Bybit linear level-one snapshots into a new local file. Each row has `v` (venue), `recv` (local UTC epoch milliseconds) and the original `msg`. The recording command requires network access to all three venues. Choose a fresh output filename each time. A failed or disconnected capture leaves a marked partial file. Existing completed files are never overwritten.

Replay reads the input once, optionally writes a tick-by-tick journal, and prints a JSON summary. Set the output journal argument to a new file or omit it to print only the summary. Verify `journalSha256` against `shasum -a 256 captures/session-001-journal.ndjson` or an equivalent SHA-256 utility. Use the same input bytes and code revision to reproduce both hashes. Raw files stay under the ignored `captures/` directory.

If you have the team’s December 3 wallet-audit ZIP, you can reproduce the archived summary without extracting the data to disk.

```sh
unzip -p "Arcus wallet audit - data and replay.zip" raw/forward.ndjson | node src/capture-replay.js -
```

## Read the result

- **Coverage** counts raw input rows once and decision ticks per instrument. The per-venue unavailable counts can overlap within a tick.
- **Proposals, entries and closes** are different metrics. A simulated entry may miss its limit or fill partially. An unpriced or partial exit leaves open risk and stops further entries on that market.
- **Net flat USD** is gross closed P&L less modeled fees when the book ends flat. It is null with open exposure. Basis-point return is also null when nothing traded. The core excludes funding and impact beyond displayed size.
- **Research finding** across the two captured sessions was zero proposals on 2,723 fully priced post-warm-up checks. The [archived summary](docs/evidence/archived-session.json) and [fresh summary](docs/evidence/fresh-session.json) include the hashes and results.

## Implementation

| File | Responsibility |
| --- | --- |
| [Recorder](src/record.js) | Bounded public sessions and local receipt timestamps |
| [Feed adapters](src/market-data.js) | Instrument mapping, exchange timestamps, sequences and quote validity |
| [Replay](src/capture-replay.js) | Arrival ordering, clock ticks, receipts and hashes |
| [Policy](src/decision.js) | Fee-adjusted signal, reference confirmation and order sizing |
| [Paper ledger](src/paper-session.js) | Prior basis, delayed fills, inventory and P&L |
| [Foundation tests](test/capture.test.js) | Clock ties, stale feeds, profitable and losing synthetic examples, partial fills and open risk |

Hedera testnet treasury execution, Uniswap pricing evidence and ENSv2 discovery are the next integration milestones. The first milestone has no signer or exchange order transport.
