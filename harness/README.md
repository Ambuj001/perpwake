# Connect a local Claude or Codex harness

Install Node 22+, clone this repository and run `npm run agent:connect` from its root. Run `npm ci --ignore-scripts` to install the connector dependencies. Install and sign into at least one current CLI on the same computer: [Claude Code](https://code.claude.com/docs/en/overview) or [Codex](https://developers.openai.com/codex/cli/). The CLI must support the flags in bridge.js.

Open the production dashboard, select an agent, open **Harness**, choose the CLI and paste the pairing code from the terminal. Allow the browser’s local-network prompt when shown. The connector listens only on 127.0.0.1:18789 and checks the exact dashboard origin and a random per-launch code. Pairing checks installation. The first successful reply verifies the CLI's model access. Provider usage counts against your own account. For a local development server set PERPWAKE_ORIGIN to its exact origin when starting the connector.

Each send passes the conversation, profile instructions, risk settings, public account and sampled market data shown in the workspace to the chosen provider through its CLI. Wallet signing stays in the dashboard. Chats and instructions are stored on the device per owner and profile. The pairing credential lives in page memory. Close the connector to revoke the code.

A model can propose a 15-minute shadow entry mandate. Review and save it as a new slot, then sign Start worker to activate it on the configured backend. Signals, fills and exits use the existing execution and risk engine. An expired mandate blocks fresh entries. Open positions still follow their exit and risk rules. Each saved slot reserves its own paper allocation. Background trading requires the persistent worker host. Browser Observe is a signal monitor.

### Autonomous sessions

**Start local shadow session** runs the selected strategy on real feeds in the companion for 15 minutes, even if the browser closes. It asks the chosen CLI for at most three posture decisions, five minutes apart, and holds if quotes or model output are unavailable. Model reviews use fresh public Arcus account data and the current books. Market checks continue between reviews. Stop ends new entries and closes an open paper position at available fresh depth. Session journals are written to a private temporary directory on the host. Local sessions end if the connector exits. Re-pair and select the same profile and owner to inspect a still-running session. These sessions use separate paper ledgers from hosted worker slots.

### Bring your own model

In the terminal that runs the connector, set `PERPWAKE_MODEL_BASE_URL` to the provider's complete API base (for example `http://127.0.0.1:11434/v1`), `PERPWAKE_MODEL` to your installed or hosted model ID, and optionally `PERPWAKE_MODEL_API_KEY`. Start the connector and select **My model endpoint**. Requests use the chat-completions message format. Remote endpoints require HTTPS. The provider receives the same selected conversation and wallet context as the CLI harnesses. API keys stay in the connector environment. Pairing confirms configuration; a successful reply confirms inference.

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

3. In **Terminal → Set up agent → Connections**, enter the local connector code and click **Link perp DEX APIs**. Sign the displayed owner challenge. Choose a strategy and a harness, review the manual controls, then choose the venue, contract and purpose. The six reference-mapped bases for these external sessions are BTC, ETH, SOL, XRP, DOGE and NEAR. Reference contracts use USDT. USDC cross-venue entries require a fresh Bybit USDC/USDT conversion. USD cross-venue entries wait for a verified conversion.
4. **Monitor signals** records qualifying decisions. **Simulate trades on live books** runs the risk engine without exchange orders. Simulated maker fills require a qualifying public trade-through. External sessions subscribe to the venue’s WebSocket book and fall back to timestamped snapshots. They read the venue’s order book and use actual account fees for an exchange order. Models receive the current strategy context. Secrets remain on-device.
5. **Trade · reduce an existing position** is opt-in for Hyperliquid, Paradex and Aster. It requires local `allowReduce: true`, accessible account fees/positions, **Limit IOC**, and a separate wallet signature for the exact plan. A matching model posture, strategy signal, fresh quotes, available depth and an opposing existing position are required. At most one IOC is submitted per authorization. The receipt distinguishes accepted, filled and unknown outcomes. Inspect the exchange after an ambiguous submission. Mainnet sessions can reduce real exposure. Opening new positions with real collateral is unavailable.
6. **Trade · open and close on testnet** supports an explicit Hyperliquid testnet authorization with `sandbox: true`, `allowTestOrders: true`, and **Limit IOC**. Start with a flat funded testnet account. One conditional entry is sized from actual test collateral, order cap and available depth. The connector reconciles positions and uses reduce-only IOC exits. Keep it running until the venue confirms flat. If the connector is interrupted, inspect the exchange before restarting.
7. The connector runs sessions for 15 minutes and performs up to three harness reviews. Keep it running when closing the page. Reconnect the same owner, connector and profile to see or stop a session. When a shadow position remains open, exits wait for fresh liquidity.

### WalletConnect deployment

The production build includes PerpWake’s public Reown project ID. Set `WALLETCONNECT_PROJECT_ID` to override it for another deployment, allow its exact origin in Reown, then rebuild. The app uses the official Ethereum Provider, loads it on demand, and requests optional EVM networks. Actual methods and networks depend on the wallet's approval.

### Relay arbitrage

Open **Terminal → Set up agent → Relay**. Choose **DEX to DEX** to compare a long on one perpetual DEX with a short on another, or **One-sided** to trade a DEX using Binance or Bybit as a reference. The scanner maps 26 crypto underlyings and five Arcus equity-linked contracts. Equity signals use only explicitly mapped references. The all-markets session rotates four instruments every 15 seconds and keeps open positions subscribed under one allocation. Asset identity, settlement conversion, depth, quote age and transport delay all affect coverage. The local connector also attempts ApeX, dYdX and Lighter.

The public dashboard shows a quote-based estimate. Defaults include at least 6 basis points per fill, one basis point of slippage per fill, a one-basis-point funding allowance, 400 ms of persistence and 200 ms of simulated latency. A one-sided entry also requires the reference midpoint to move in the proposed direction faster than the DEX midpoint. A three-minute observation can be run with `npm run agent:arbitrage -- ALL 180`. This uses public data and reports simulated results.

For an agent session, pair your local connector, link your owner wallet, choose the contract and set the limits. The model can authorize a particular route for up to 60 seconds. The connector rechecks the quotes at order time. A session accepts new risk for 15 minutes and runs while the connector process is alive. Monitor mode records reviews. Shadow mode models fills. Its reported P&L depends on the cost and latency assumptions.

For **mainnet orders**, fund separate, initially flat DEX accounts and set `"allowArbitrage": true` on each dedicated mainnet venue in the local venues file. Pick at least two accounts for paired orders and one for a directional position. Keep credentials local. The connector checks authenticated fees, balances, private order lookup and IOC support. The current CCXT capability checks admit Aster, Hyperliquid and Paradex subject to contract and account availability. Arcus supplies public prices. An all-markets order session reserves the first approved eligible instrument and its accounts for the rest of the session. Both paired accounts require collateral in advance. There is no bridge transfer during entry.

The owner signature binds the mode, venues, market and limits. A pair submits two independent IOC limits. Unequal fills trigger reduce-only recovery. After a lost acknowledgement or process crash, inspect the private order history, positions and the journal in `~/.config/perpwake/arbitrage/` before clearing its venue locks. Closing the browser leaves the companion running. Stopping the companion also stops active monitoring. Live fees, fills, venue access and network latency depend on the account.
