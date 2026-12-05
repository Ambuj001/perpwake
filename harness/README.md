# Connect a local Claude or Codex harness

Install Node 22+, clone this repository and run `npm run agent:connect` from its root. The connector uses Node's standard library. Install and sign into at least one current CLI on the same computer: [Claude Code](https://code.claude.com/docs/en/overview) or [Codex](https://developers.openai.com/codex/cli/). The CLI must support the flags in bridge.js.

Open the production dashboard, select an agent, open **Harness**, choose the CLI and paste the pairing code from the terminal. Allow the browser’s local-network prompt when shown. The connector listens only on 127.0.0.1:18789 and checks the exact dashboard origin and a random per-launch code. Pairing checks installation. The first successful reply verifies the CLI's model access. Provider usage counts against your own account. For a local development server set PERPWAKE_ORIGIN to its exact origin when starting the connector.

Each send passes the conversation, profile instructions, risk settings, public account and sampled market data shown in the workspace to the chosen provider through its CLI. Wallet signing stays in the dashboard. Chats and instructions are stored on the device per owner and profile. The pairing credential lives in page memory. Close the connector to revoke the code.

A model can propose a 15-minute shadow entry mandate. Review and save it as a new slot, then sign Start worker to activate it on the configured backend. Signals, fills and exits use the existing execution and risk engine. An expired mandate blocks fresh entries. Open positions still follow their exit and risk rules. Each saved slot reserves its own paper allocation. Background trading requires the persistent worker host. Browser Observe is a signal monitor.

### Autonomous sessions

**Start local shadow session** runs the selected strategy on real feeds in the companion for 15 minutes, even if the browser closes. It asks the chosen CLI for at most three posture decisions, five minutes apart, and holds if quotes or model output are unavailable. Model reviews use fresh public Arcus account data and the current books. Market checks continue between reviews. Stop ends new entries and closes an open paper position at available fresh depth. Session journals are written to a private temporary directory on the host. Local sessions end if the connector exits. Re-pair and select the same profile and owner to inspect a still-running session. These sessions use separate paper ledgers from hosted worker slots.

### Bring your own model

In the terminal that runs the connector, set `PERPWAKE_MODEL_BASE_URL` to the provider's complete API base (for example `http://127.0.0.1:11434/v1`), `PERPWAKE_MODEL` to your installed or hosted model ID, and optionally `PERPWAKE_MODEL_API_KEY`. Start the connector and select **My model endpoint**. Requests use the chat-completions message format. Remote endpoints require HTTPS. The provider receives the same selected conversation and wallet context as the CLI harnesses. API keys stay in the connector environment. Pairing confirms configuration; a successful reply confirms inference.
