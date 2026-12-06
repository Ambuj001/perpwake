# What the owner needs to provide

Start with the dedicated public Hedera testnet account ID. Data collection, offline audits and report reading can run before the other inputs arrive. Ambuj controls Web3. Saad can verify session evidence and the reader without a signer. No step is assigned to Ujjwal while he is away.

| Order | What to prepare | What it unlocks |
| --- | --- | --- |
| 1 | The public Hedera testnet account ID, formatted as `0.0.…`. Set `HEDERA_ACCOUNT_ID` on the operator machine. | Check the real HBAR, WHBAR and test SAUCE balances and the reserve decision. A new dedicated account can be created in the Hedera Portal. |
| 2 | The intended audience for the hosted report reader. The initial deployment is owner-only. | Anyone with the link can open it once the owner selects public access. A private deployment requires an authorized viewer. |
| 3 | A model service base URL and model identifier. Set `PERPWAKE_MODEL_BASE_URL` and `PERPWAKE_MODEL`. Keep any `PERPWAKE_MODEL_API_KEY` in the operator's local environment. | A genuine model can accept or decline a policy-eligible refill. A gateway must support chat completions and JSON object responses. A local server can use loopback HTTP. A hosted server must support HTTPS. Inference can incur provider charges. |
| 4 | An owner-controlled Sepolia ENS name and control of its text records. The public name is enough for verification. | Set `ENS_NAME`. Publish `agent-context` and `agent-endpoint[web]` with the deployed report URL. Verify resolution from the reader. Updating records requires the name manager and Sepolia gas. |
| 5 | A dedicated single-key Hedera testnet signer on the operator's machine. The current adapter accepts an **encrypted PKCS#8 PEM** for Ed25519 or secp256k1. Set `PERPWAKE_TESTNET_PEM_FILE` to its path outside the repository and restrict file access to the owner. | The CLI compares the signer’s public key with the testnet account, displays the exact action and fee cap, and asks for local confirmation. The passphrase is entered at a hidden terminal prompt. Keep the file, secret key, seed phrase, wallet pairing and passphrase on your device. Wallet-only and multisig accounts need a different signing adapter. |
| 6 | A public testnet Hedera Consensus Service topic ID you can post to, with zero custom fees. If it has a submit key, the single-key signer must be able to satisfy it. | Publish the digest of an audited report. A refill can operate without a topic. Only a real confirmed message establishes publication. |

[Hedera testnet account](https://portal.hedera.com/register/) · [Sepolia ENS manager](https://sepolia.app.ens.domains/) · [ENS agent records](https://docs.ens.domains/ensip/26/) · [Hedera transaction submission](https://docs.hedera.com/native/transactions/submit)

## Operating sequence

1. Run `npm ci --ignore-scripts --no-audit --no-fund` and `npm run agent:owner -- status`. The status distinguishes a reachable network, a missing account, and a configured model or signer. Configured means the setting exists. The live path verifies each service when it is used.
2. Run `npm run agent:watch -- captures/operation 90 1`. Keep the directory printed by the watcher. It holds the raw capture, live journal, sponsor observations, report and replay audit. The six-market public recorder, Uniswap quotes and replay require no exchange key.
3. For a reserve refill, run `npm run agent:owner -- refill` in a local terminal. It holds when native HBAR is already sufficient or when it cannot cover the fee. Its defaults are a 1 HBAR floor, 2 HBAR target, 0.1 HBAR maximum fee, up to 120 test SAUCE and a 1% minimum-output haircut. It prefers existing WHBAR. When insufficient, it quotes test SAUCE and evaluates a swap. An eligible action needs the corresponding token balance and an existing adequate allowance to the specified contract. Let the real balance decide whether a refill is warranted.
4. For an HCS message, run `npm run agent:owner -- anchor <report.json> <topic-id>`. The owner reviews the topic and digest. The CLI replays the adjacent raw session, confirms the funding and topic constraints, and checks the report again before signing.
5. A typed `SUBMIT` authorizes the displayed testnet transaction. Signing, explicit user approval, fresh preflight, local intent persistence and submission are distinct stages. A 60-second draft may expire during review. The command stops in that case. A fee estimate over policy or an actual network fee above policy requires investigation. The operator can decline any action.
6. Run `npm run agent:owner -- reconcile` to recover a submitted or uncertain transaction. The client binds the Mirror Node record to the original signed bytes, payer, transaction ID and operation. A confirmed swap includes the router output. An anchor includes its sequence number and consensus time. If historical RPC reads are available, a refill also reports native HBAR, WHBAR and SAUCE balance observations on the adjacent blocks.
7. Use the same persistent state directory for one operating account across CLI invocations. The default is `captures/owner` in this checkout. A single-host override is `PERPWAKE_OWNER_STATE_DIR`. Back it up and preserve it across restarts. The CLI refuses to send a new action while an intent is unresolved. If an ID never appears, `release-expired <pending-id>` requires an explicit owner command, a sufficiently advanced Mirror Node consensus time and two missing lookups before returning the account to service. This records an operator release after expiry. It cannot certify that a single mirror has indexed every transaction. Concurrent operators on separate hosts require shared coordination before use.

## Report reader and evidence

The public [agent page](https://perpwake.vercel.app/agent.html) has separate Hedera
account and Sepolia ENS lookups. For ENS evidence, the name manager sets
`agent-context` and `agent-endpoint[web]` on the team-controlled .eth name,
then tests the lookup signed out and opens the resolved report. An unset
record is not a successful name-to-agent demo.

The reader exports a release only after replaying every supplied recording. At load time it checks the JSON file hashes, the report digest and the audit references. Those checks establish consistency with the published index. A visitor can download both files. Full replay requires the local raw session or its byte-identical archive. Each release is a dated snapshot. Publishing another completed run produces a new release.

```sh
npm run reader:export -- <new-output-directory> <session-directory> [additional-session-directories]
npm run agent:audit -- <session-directory>
npm run agent:balances -- 1796356262.178439105
```

The December 4 release contains three audited sessions with **773,351 packets**, **8,360** fresh, warmed evaluations below the modeled cost threshold in the control, and **zero paper entries**. The third session adds 243,541 packets. An additional recorded observation reconciles the onchain cost for a third-party scheduled call. Its contract record charged 75,600,000 tinybar. Account 0.0.11717257 supplied 141,945,300 tinybar in that record, including the amount routed to the WHBAR contract. Looking only at the displayed EVM sender would have assigned the debit to the wrong account. RPC observations record balances at block tags and include other activity and provider reporting semantics. Individual transaction transfers are the source for a claim about that record. [Third session audit](evidence/reader-session-03.json) · [Hedera receipt and balance observations](evidence/hedera-block-observation.json)

Arcus order placement remains paper-only. A production execution milestone needs the venue adapter, isolated account and delegated signing design, reconciliation of partial fills and failed orders, operator-defined exposure and loss limits, a kill switch and independent evidence of after-cost performance. Trading capital and exchange credentials are unnecessary for the current release.
