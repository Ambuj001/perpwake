Run one worker replica with Node 22.13 or later and a durable writable disk. Build from the repository root using worker/Dockerfile. Set SHADOW_DB to the mounted database path and SHADOW_OWNERS to comma-separated public EVM owner addresses. SHADOW_BUDGET_USD is a virtual budget per owner, default 10000. An existing slot reserves its allocation while paused. A worker only accepts orders in simulation. No signer, transfer permission, or exchange key is required.

Point SHADOW_WORKER_URL on Vercel at the worker's HTTPS origin and redeploy. Start worker, Worker status and Pause worker use signed single-use commands. The separate Observe control runs in the browser. Each slot's settings are immutable after backend start. A risk stop latches, cancels pending entries and attempts to flatten at fresh executable depth. Price gaps can exceed the configured loss threshold. A restart with an unresolved resting order requires reconciliation. The SQLite journal and open positions survive restarts. Run exactly one instance against each database; configure automatic process restart and volume backups on the host.

### NetPositive project

PerpWake shares Google Cloud project `netpositive-54308` with NetPositive. In Cloud Shell, run `bash worker/netpositive/preflight.sh` from this repository to inspect project billing and Compute Engine inventory. This performs reads only.

The Compose configuration in `worker/netpositive` is for a dedicated Linux VM with a persistent boot disk. It uses a PerpWake-only SQLite volume and the verified Hedera EVM owner. The USD budget is simulated. The host port is bound to loopback for a separately configured HTTPS reverse proxy. Before deployment, verify venue access from the selected region and confirm the project-wide billing estimate. Once authorized, verify persistence across restart and set Vercel's SHADOW_WORKER_URL to the verified HTTPS origin. Keep NetPositive Hosting, Firestore and Auth configuration intact.

### Hosted Relay shadow pilot

Set PUBLIC_RELAY=1 on a dedicated worker to accept wallet-signed BTC Relay simulation commands from users, including Privy embedded wallets. The existing owner list still gates legacy strategies. Each user signs the virtual allocation, order size, drawdown and loss limits. Aster and Lighter share a public data subscription across slots. This pilot uses deterministic spread and liquidity checks with modeled costs. It needs no exchange credentials or model subscription. SQLite checkpoints preserve simulated cash, positions and risk stops. The worker requires persistent storage and one running replica. Pausing prevents new entries and continues to manage open simulations. Start the pilot only after verifying the regional feeds, monthly cost and HTTPS worker URL.

### Daily report spending

Profile → hosted Relay supports a wallet-signed daily limit for each owner and slot.
Zero (the default) disables purchases. Limits use exact tinybars and reset at 00:00 UTC
by authorization date. The SQLite worker reserves the full report price before sending
the signed x402 payment; restarts and simultaneous requests share the same limit.
Check budget and receipts reconciles pending transfers against Hedera testnet. If
settlement is uncertain the reservation stays charged against that day's allowance.

For purchases configure the worker with RELAY_REPORT_AGENT (lowercase owner address,
colon, exact worker slot), RELAY_REPORT_URL (HTTPS x402 v2 seller endpoint),
RELAY_REPORT_SELLER, RELAY_REPORT_FEE_PAYER, RELAY_REPORT_PAYER (three distinct
testnet account IDs), and RELAY_REPORT_KEY_DER (dedicated buyer's private DER key,
server secret). The facilitator pays network fees. Use the Buy report action for
one purchase. The daily limit covers purchases through this worker.
