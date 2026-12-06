# Run the Watch meter

From an installed PerpWake checkout on Node 22+, run `npm run agent:local`. **Profile → Terminal pairing → Set up this computer** includes a single clone, install and start command for first-time users. Sign into Profile, enter the code printed in your terminal and approve the owner-pairing message. Open **Terminal → Strategies**, select **Price gaps** for BTC, ETH, SOL or ZEC, or **Funding carry · HBAR** and press **Start watching**. Both can run simultaneously. Re-pair with the same wallet to inspect a running watch after reopening the page. A model subscription, deposit and exchange keys are unnecessary for these two strategies.

Price gaps ranks fresh paired DEX books with a $50 target and simulated delayed entries. HBAR ranks spot/perp and perp/perp funding scenarios using the last 24 matched hourly rates, size-specific quotes and a 48-hour projection. The meter reports modeled costs and keeps missing inputs visible. Stop ends the selected recording, even if a simulated BTC position remains open. Closing the browser or disconnecting Profile leaves the watches running while the connector and network remain available. Quitting the connector ends both. Journals are stored in `~/.config/perpwake/watch/<owner>/<session>.ndjson`.

## Launch Relay with AI route selection

From **Terminal → Strategies → Set up AI agent**, select a paired model, add your instructions, set hard limits and choose **Automatic market selection**. Relay rotates through mapped contracts and asks the model to select one of up to six routes that passed the market checks, or to hold. The chosen route must still qualify when the response arrives. The 15-minute local session allows up to three reviews. Model-directed funding carry remains a separate research path.

Select **Amazon Bedrock** if your local connector is configured with AWS credentials and a permitted `PERPWAKE_BEDROCK_MODEL_ID`. The AWS client uses SigV4 on the connector. A successful response verifies inference access. Keep credentials in your AWS environment.

## Connect an optional local Claude or Codex harness

Install Node 22+, clone this repository and run `npm run agent:connect` from its root. Run `npm ci --ignore-scripts` to install the connector dependencies. Install and sign into at least one current CLI on the same computer: [Claude Code](https://code.claude.com/docs/en/overview) or [Codex](https://developers.openai.com/codex/cli/). The CLI must support the flags in bridge.js.

Open **Profile → Terminal pairing**, pair the terminal, then choose the CLI under **Local models**. Allow the browser’s local-network prompt when shown. The connector listens only on 127.0.0.1:18789 and checks the exact dashboard origin and a random per-launch code. Pairing checks installation. The first successful reply verifies the CLI's model access. Provider usage counts against your own account. For a local development server set PERPWAKE_ORIGIN to its exact origin when starting the connector.

Each send passes the conversation, profile instructions, risk settings, public account and sampled market data shown in the workspace to the chosen provider through its CLI. Wallet signing stays in the dashboard. Chats and instructions are stored on the device per owner and profile. The pairing credential lives in page memory. Close the connector to revoke the code.

A model can propose a 15-minute shadow entry mandate. Review and save it as a new slot, then sign Start worker to activate it on the configured backend. Signals, fills and exits use the existing execution and risk engine. An expired mandate blocks fresh entries. Open positions still follow their exit and risk rules. Each saved slot reserves its own paper allocation. Background trading requires the persistent worker host. Browser Observe is a signal monitor.

### Autonomous sessions

**Start local shadow session** runs the selected strategy on real feeds in the companion for 15 minutes, even if the browser closes. It asks the chosen CLI for at most three posture decisions, five minutes apart, and holds if quotes or model output are unavailable. Model reviews use fresh public Arcus account data and the current books. Market checks continue between reviews. Stop ends new entries and closes an open paper position at available fresh depth. Session journals are written to a private temporary directory on the host. Local sessions end if the connector exits. Re-pair and select the same profile and owner to inspect a still-running session. These sessions use separate paper ledgers from hosted worker slots.

### Bring your own model

In the terminal that runs the connector, set `PERPWAKE_MODEL_BASE_URL` to the provider's complete API base (for example `http://127.0.0.1:11434/v1`), `PERPWAKE_MODEL` to your installed or hosted model ID, and optionally `PERPWAKE_MODEL_API_KEY`. Start the connector and select **My model endpoint**. Requests use the chat-completions message format. Remote endpoints require HTTPS. The provider receives the same selected conversation and wallet context as the CLI harnesses. API keys stay in the connector environment. Pairing confirms configuration; a successful reply confirms inference.

### Email sign-in

PerpWake uses Privy email codes and embedded Ethereum wallets. In the [Privy dashboard](https://dashboard.privy.io/), enable email login and Ethereum embedded wallets, add the production origin, and use **Continue with email** in the Terminal. The production app ID is public. For another deployment, set `PRIVY_APP_ID` to that deployment’s Privy app ID before building. The email user signs the same PerpWake owner challenge as an external wallet. A new provider can give a returning email a different wallet address. Existing agents remain associated with their original address.

### Connect Codex

From the PerpWake checkout, run `npm ci --ignore-scripts`, then `codex login status`. If a login is needed, run `codex login`. Start `npm run agent:connect` and leave this terminal open. In **Terminal → Set up agent**, connect the EVM owner, choose a strategy, select **Codex**, and enter the connector's code. **Send** in the agent conversation verifies inference. The same connector supports Claude Code and the model endpoint described above.

### Perpetual exchange accounts

The local connector uses CCXT to discover linear perpetuals on Hyperliquid, dYdX, Lighter, Paradex, Aster, GRVT and ApeX. Reachability, timestamps, testnets and order capabilities depend on the adapter and the exchange. The exchange account can be different from the EVM owner who signs the PerpWake authorization.

1. Create a dedicated exchange API or agent credential on the selected venue. Keep it on the computer running the connector. For market monitoring, the public adapters work without a credential.
2. For an account connection, save the following format at `~/.config/perpwake/venues.json` and run `chmod 600 ~/.config/perpwake/venues.json`. Set `PERPWAKE_VENUES_FILE` to use a different private file. Use the credential fields required by your venue. Restart the connector after editing it. A Hyperliquid API wallet uses the account's public wallet address and its delegated API signing key. Use a dedicated signer.

   ```json
   {
     "owner": "YOUR_EVM_OWNER_ADDRESS",
     "venues": {
       "hyperliquid": {
         "walletAddress": "YOUR_EXCHANGE_ACCOUNT_ADDRESS",
         "privateKey": "YOUR_DEDICATED_API_SIGNING_KEY",
         "sandbox": true,
         "allowTestOrders": false,
         "allowReduce": false
       }
     }
   }
   ```

3. In **Profile → Model harness**, enter the local connector code and click **Pair harness**. Sign the displayed owner challenge. Choose a strategy and a harness, review the manual controls, then choose the venue, contract and purpose. The six reference-mapped bases for these external sessions are BTC, ETH, SOL, XRP, DOGE and NEAR. Reference contracts use USDT. USDC cross-venue entries require a fresh Bybit USDC/USDT conversion. USD cross-venue entries wait for a verified conversion.
4. **Monitor signals** records qualifying decisions. **Simulate trades on live books** runs the risk engine without exchange orders. Simulated maker fills require a qualifying public trade-through. External sessions subscribe to the venue’s WebSocket book and fall back to timestamped snapshots. They read the venue’s order book and use actual account fees for an exchange order. Models receive the current strategy context. Secrets remain on-device.
5. **Trade · reduce an existing position** is opt-in for Hyperliquid, Paradex and Aster. It requires local `allowReduce: true`, accessible account fees/positions, **Limit IOC**, and a separate wallet signature for the exact plan. A matching model posture, strategy signal, fresh quotes, available depth and an opposing existing position are required. At most one IOC is submitted per authorization. The receipt distinguishes accepted, filled and unknown outcomes. Inspect the exchange after an ambiguous submission. Mainnet sessions can reduce real exposure. Relay and Vector can open new positions using their separately signed mainnet mandate.
6. The connector runs sessions for 15 minutes and performs up to three harness reviews. Keep it running when closing the page. Reconnect the same owner, connector and profile to see or stop a session. When a shadow position remains open, exits wait for fresh liquidity.

### WalletConnect deployment

The production build includes PerpWake’s public Reown project ID. Set `WALLETCONNECT_PROJECT_ID` to override it for another deployment, allow its exact origin in Reown, then rebuild. The app uses the official Ethereum Provider, loads it on demand, and requests optional EVM networks. Actual methods and networks depend on the wallet's approval.

### Relay testnet

Relay uses Hyperliquid and Paradex testnet order books for paired BTC and ETH perpetuals. Automatic market selection compares both assets. USD and USDC are treated as the same accounting denomination in this test environment. The scanner rejects stale and one-sided books. Shadow mode models fills, while **Trade on dedicated testnet accounts** submits venue test orders after preflight and a wallet signature.

1. Create separate venue accounts and trading signers on [Hyperliquid testnet](https://app.hyperliquid-testnet.xyz/) and [Paradex testnet](https://app.testnet.paradex.trade/). Use test collateral only. The Paradex testnet runs on Sepolia.
2. Store each signer locally in the mode-600 owner-bound venues file. For both venues set `"sandbox": true` and `"allowTestOrders": true`. Hyperliquid uses `walletAddress` and its delegated `privateKey`. Paradex uses a `paradexAccount` object with the testnet trading `address` and `privateKey`.
3. Run `npm run agent:testnet-check`, restart `npm run agent:local`, and pair the connector in Profile. Choose **Deploy Testnet Relay**, select both configured venues, and use **Check testnet accounts and sign**. An eligible route must pass fresh depth, costs and model approval before Relay submits either leg. Testnet order journals are stored under `~/.config/perpwake/testnet-arbitrage/`.

### Relay arbitrage

Open **Terminal → Set up agent → Relay**. Choose **DEX to DEX** to compare a long on one perpetual DEX with a short on another, or **One-sided** to trade a DEX using Binance or Bybit as a reference. The scanner maps 26 crypto underlyings and five Arcus equity-linked contracts. Equity signals use only explicitly mapped references. The all-markets session rotates four instruments every 15 seconds and keeps open positions subscribed under one allocation. Asset identity, settlement conversion, depth, quote age and transport delay all affect coverage. The local connector also attempts ApeX, dYdX and Lighter.

The public dashboard shows a quote-based estimate. Defaults include at least 6 basis points per fill, one basis point of slippage per fill, a one-basis-point funding allowance, 400 ms of persistence and 200 ms of simulated latency. A one-sided entry also requires the reference midpoint to move in the proposed direction faster than the DEX midpoint. A three-minute observation can be run with `npm run agent:arbitrage -- ALL 180`. This uses public data and reports simulated results.

For an agent session, pair your local connector, link your owner wallet, choose the contract and set the limits. The model can authorize a particular route for up to 60 seconds. The connector rechecks the quotes at order time. A session accepts new risk for 15 minutes and runs while the connector process is alive. Monitor mode records reviews. Shadow mode models fills. Its reported P&L depends on the cost and latency assumptions.

For **mainnet orders**, fund separate, initially flat DEX accounts and set `"allowArbitrage": true` on each dedicated mainnet venue in the local venues file. Pick at least two accounts for paired orders and one for a directional position. Keep credentials local. The connector checks authenticated fees, balances, private order lookup and IOC support. The supported execution venues and local account settings are listed below. Arcus supplies public prices. An all-markets order session reserves the first approved eligible instrument and its accounts for the rest of the session. Both paired accounts require collateral in advance. There is no bridge transfer during entry.

The owner signature binds the mode, venues, market and limits. A pair submits two independent IOC limits. Unequal fills trigger reduce-only recovery. After a lost acknowledgement or process crash, inspect the private order history, positions and the journal in `~/.config/perpwake/arbitrage/` before clearing its venue locks. Closing the browser leaves the companion running. Stopping the companion also stops active monitoring. Live fees, fills, venue access and network latency depend on the account.

### Mainnet setup

**Release date: December 5, 2026.** Relay looks for price gaps. Vector follows a short-term trend and checks whether the observed move exceeds the estimated costs. The model must approve a specific route before either agent can open a position. Each session runs on the operator’s computer.

1. Update the local checkout, run `npm ci --ignore-scripts`, then `npm run agent:install-mainnet`. The latter installs the pinned CCXT Lighter signing runtime and the [official edgeX V2 SDK](https://github.com/edgex-Tech/edgex-python-sdk/tree/487274d97cd1b77e05a759dbdf75e191582adefc) under `node_modules/.cache`.
2. Fund a dedicated, initially flat account **at each DEX** you intend to use. Create trading credentials there. Store them in the existing local owner-bound `~/.config/perpwake/venues.json` file with permissions 600. Use `sandbox: false` and `allowArbitrage: true` on each selected account. The latter enables the signed execution path used by both agents. The Sepolia vault holds test ETH only.
3. Run `npm run agent:mainnet-check` for a read-only check of credentials, funds, fees and open positions. Then run `npm run agent:connect`. In Profile, select Relay or Vector, pair your model, review the exchange accounts and choose **Set up agent** to enter allocation and loss limits. At deployment choose **Trade on dedicated mainnet accounts**, select the venues, and use **Check accounts and sign**. Relay checks each chosen account before presenting the wallet prompt. Automatic market selection preflights BTC on each account and checks the selected contract again before placing an order. A two-DEX route needs both accounts funded. A one-sided or trend trade needs one.
4. Keep the connector online. Execution records live under `~/.config/perpwake/arbitrage/`. An unresolved acknowledgement locks the affected account for manual reconciliation.

| Mainnet venue | Local configuration fields |
| --- | --- |
| Hyperliquid | `walletAddress` of the trading account and its dedicated API signer’s `privateKey` |
| Aster | `walletAddress` of the funded dedicated account and `privateKey` of its authorized V3 signer |
| Lighter | Numeric `accountIndex`, numeric `apiKeyIndex` (4–254), `lighterPrivateKey` for that key slot, and `takerFeeBudgetBps` |
| edgeX | `accountId`, `apiKey`, `password` (API passphrase), `secret` (REST API secret) and `tradingPrivateKey` |
| GRVT | `apiKey`, `privateKey` (trade signer), `accountId` (subaccount), and `takerFeeBudgetBps` |
| Paradex | `paradexAccount` object with `address`, `privateKey` and optional `publicKey` for the dedicated Paradex account |

Lighter and GRVT require an explicit fee budget of 6–100 basis points per fill. Set it at or above your current taker fee. The scanner uses the larger of the budget and any published market rate. edgeX reads account fee settings. Missing authenticated data, depth, funds or confirmed order outcomes block further entries.

By reported 30-day perp volume, the December 5 leaders were Hyperliquid, Lighter, Variational, Aster and edgeX. Variational documents public data access and a pending trading API. GRVT and Paradex provide additional execution choices. Public quotes and offline order-flow checks do not establish that an individual account can fill an order. [Volume rankings](https://defillama.com/perps) · [Variational API status](https://help.variational.io/en/articles/14766804-variational-api-access)

### Hedera mainnet

Open **Profile** and pair the local harness. Each completed mainnet order session seals its local journal with the owner address. Profile can publish its SHA-256 digest to a Hedera Consensus Service topic using the Hiero SDK. Each publication requires a fresh signature identifying the digest, payer, topic and a maximum network fee of **0.05 HBAR**. The exchange order flow runs independently. Only the schema and digest are public.

Configure a dedicated funded Hedera mainnet operator and an existing mainnet HCS topic with no custom fees. The operator key must be permitted to submit to the topic. On the connector machine, create a mode-600 file at `~/.config/perpwake/hedera-mainnet.json` with these fields:

| Field | Value |
| --- | --- |
| owner | EVM address used to sign into PerpWake |
| account | Hedera mainnet payer account ID |
| topic | Hedera mainnet HCS topic ID |
| operatorKeyDer | Dedicated operator private key in DER hex, stored locally |

Choose **Check mainnet connection** in Profile to read the payer balance, topic and this owner's completed journals. Choose a journal to sign a publication, then **Verify journal on mainnet** to compare its digest, payer, topic and sequence with the Mirror Node record. A pending publication is locked against resubmission. Inspect its transaction ID in HashScan after an interrupted request. Older unsigned journals and historical testnet captures are ineligible.
