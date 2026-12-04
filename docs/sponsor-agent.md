# How the PerpWake agent uses its three partners

PerpWake tests one-sided Arcus trades against earlier Binance and Bybit quotes. Its sponsored mode asks an additional question before admitting paper entries. Can this operator afford to publish evidence, and does a separate onchain spot pool have enough depth to serve as a reference for this market?

## One session from start to finish

1. **Observe before recording.** Read the Hedera testnet SaucerSwap pool, the operating account when supplied, six Uniswap pools and the Sepolia ENS resolver. Save the responses, chain IDs, block numbers, block hashes and observation time. The recorder then collects 18 public books. A failed venue capture stays partial.
2. **Evaluate each decision in arrival order.** Evaluate due 100 ms ticks in the socket handler, before applying the packet that advances the clock. Journal each receipt as the session runs. Eligibility expires 120 seconds after the older of the Hedera and market-specific Uniswap blocks. A missing Hedera reserve check pauses all new entries in sponsored mode. A missing or poor spot-depth check pauses new entries only in that market. Existing paper positions keep their exit path. Normal cost, basis, time and available-size checks still apply.
3. **Produce a verifiable report.** Save the paper fills or reasons for waiting, treasury decision, quote sizes, ENS discovery state, raw-file hash, journal hash and a digest of the complete report. Replay using the saved evidence, compare the live journal byte for byte by hash and calculate an ungated control on the same packets. Public quotes change between sessions. Independent verification of a past replay needs the original local capture.
4. **Publish under an operator identity.** The software can prepare an unsigned HCS message and verify a posted message against an independently supplied testnet topic, payer and sequence. The operator can publish an HTTPS report pointer via the ENS records below. A locally generated digest proves content consistency. A confirmed HCS receipt would also establish the payer, payload and consensus time.

## Hedera · operating reserve

Each session reads the 0.30% testnet SAUCE/WHBAR pool and obtains a quote for one test SAUCE. With a dedicated account, it resolves its EVM address using Mirror Node, reads its native HBAR, WHBAR and SAUCE at the quoted block, and calculates a reserve decision. Below the floor it first considers unwrapping existing WHBAR. If necessary it quotes the actual size of a SAUCE sale. New paper entries remain paused until a fresh balance confirms the reserve has recovered.

The team’s testnet defaults are 1 HBAR minimum, 2 HBAR target, 0.1 HBAR fee headroom, a maximum sale of 120 test SAUCE and a 1% minimum-output haircut. They are operating assumptions. The illustrative reserve covers the report service. Keep testnet treasury flows out of the Arcus paper P&L.

The refill command rereads the account. It checks existing allowance, contract code, simulation as the payer, gas estimate with 20% headroom, price of gas and time remaining. The WHBAR helper unwraps to the caller. The swap router receives the intermediate WHBAR and unwraps it to the same payer in one multicall. A draft contains a 60-second unsigned native Hedera transaction, zero payable HBAR and a 0.1 HBAR transaction-fee cap. An insufficient allowance returns the token, spender and required amount for review. No keys are needed for this command. The SDK transaction and calldata were verified with test fixtures. Read-only verification found deployed router and helper code at testnet block 43,904,881. The team’s funded-account simulation and settlement are pending.

| Testnet deployment | Hedera ID |
| --- | --- |
| SAUCE and WHBAR tokens | 0.0.1183558 and 0.0.15058 |
| V2 factory and quoter | 0.0.1197038 and 0.0.1390002 |
| V2 swap router | 0.0.1414040 |
| WHBAR helper | 0.0.5286055 |

[Account and quote reads](../src/sponsors/hedera.js) · [Refill preparation](../src/sponsors/refill.js) · [HCS preparation](../src/sponsors/hcs.js) · [SaucerSwap deployments](https://docs.saucerswap.finance/developers/contracts) · [Token-to-HBAR swaps](https://docs.saucerswap.finance/developers/v2/swap/swap-tokens-for-hbar) · [WHBAR helper](https://docs.saucerswap.finance/developers/whbar/unwrap-whbar-for-hbar)

## Bounded AI decision

Run `npm run agent:decide-refill` to combine the deterministic treasury preflight with a model choice. The command passes only the proposed operation, token units, current reserve, minimum output, estimated gas, fee cap and reserve targets to the configured inference provider. It asks for a choice of REFILL or HOLD and a reason. The model cannot supply a recipient, new amount, different contract or arbitrary action. An invalid reply, timeout, missing model or expiring draft ends the attempt. A valid acceptance releases the same unsigned draft with the model name, inputs, output and candidate hash. The operator still controls signing.

Configure a compatible chat-completions server using `PERPWAKE_MODEL_BASE_URL` (origin or origin plus /v1) and `PERPWAKE_MODEL` (the provider's model name). For example a local llama.cpp server can use http://127.0.0.1:8080 and its configured model alias. Authenticated HTTPS services can use `PERPWAKE_MODEL_API_KEY` in the local environment. A remote service receives the treasury amounts and may charge for inference. The test suite uses scripted model replies to exercise acceptance, refusal, malformed responses, expiry and outages. A real model decision on the team's funded account is pending. [Decision implementation](../src/treasury-agent.js) · [llama.cpp server API](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)

## Uniswap · test whether a reference is usable

The agent calls the Uniswap v3 factory and QuoterV2 for two fixed sell sizes in each of six direct pools. It verifies token decimals and pins both quote calls to one block per chain. It records the mean output per unit lost when size increases 10×, rounded up to whole basis points. An extra loss above 10 bp disqualifies that reference for the cycle. This experimental threshold can discard a real Arcus opportunity when only the comparison pool is thin. Replay with the filter disabled on identical data to measure its effect.

| Instrument / quote | Network | Probe sizes | Additional loss in session 2 |
| --- | --- | ---: | ---: |
| WBTC / USDC | Ethereum | 0.002 and 0.02 | 1 bp |
| WETH / USDC | Ethereum | 0.1 and 1 | 1 bp |
| Binance-Peg SOL / Binance-Peg USDT | BNB Chain | 1 and 10 | 4,541 bp |
| Binance-Peg XRP / Binance-Peg USDT | BNB Chain | 50 and 500 | 11 bp |
| Binance-Peg DOGE / Binance-Peg USDT | BNB Chain | 500 and 5,000 | 4,487 bp |
| Robinhood NVDA token / USDG | Robinhood Chain | 1 and 10 | 3 bp |

The large SOL and DOGE readings identify poor depth for those specific routes and sizes. Estimating a tradeable spread across these instruments would require peg checks, issuer adjustments, executable quotes, account fees and a model of settlement and funding. [Routes and implementation](../src/sponsors/uniswap.js) · [Uniswap deployments](https://developers.uniswap.org/deployments.json) · [BNB token identifiers](https://github.com/pancakeswap/token-list/blob/main/src/tokens/pancakeswap-extended.json) · [NVDA token mechanics](https://docs.robinhood.com/chain/stock-tokens/)

## ENS · find the operator’s current report

The discovery command reads ENSIP-26 text keys `agent-context` and `agent-endpoint[web]` from Sepolia at a recorded block. It supplies a validated HTTPS link to the reader. Configure an onchain resolver for these records. The agent does not fetch arbitrary URLs. A reader can look up the same name again when the endpoint changes. The resolver contract was reachable during both sessions. A separate lookup of the candidate name perpwake.eth returned no report endpoint at Sepolia block 12,267,154. Ownership and registration availability were not inferred from that result. Verifying this team's identity and a changed endpoint requires its registered name and records. [Discovery implementation](../src/sponsors/ens.js) · [ENS agent records](https://docs.ens.domains/ensip/26/) · [Sepolia ENSv2 deployments](https://docs.ens.domains/learn/deployments/)

## Operating evidence and responsibilities

Two 20-second cycles starting at 02:00:59 and 02:01:29 IST on December 4 received 66,697 and 70,291 packets respectively. Both obtained all twelve Uniswap quotes and a testnet quote of 0.02060774 WHBAR per test SAUCE. The operator account was unset. The reported reason was ACCOUNT_REQUIRED on all markets. Replaying the identical raw files with the sponsor filter disabled also produced zero proposals in both cycles. These observations establish connectivity and reproducibility. They furnish no estimate of profitability. [First report](evidence/sponsor-session-01.json) · [Second report](evidence/sponsor-session-02.json)

| Owner | Next deliverable | Evidence to keep |
| --- | --- | --- |
| Ambuj · Web3 | Connect the dedicated testnet account. Run the bounded model on an eligible refill. Use the implemented local signer and verify the team’s first settled receipt. Publish one approved report on HCS and resolve the owner’s ENS name to its public endpoint. | Model input, selected action, deterministic policy check, transaction ID, Mirror Node receipt, actual balance deltas and fees, report digest, ENS lookup before and after an endpoint change. |
| Data collection · automated watcher | Collect and verify real sessions across markets. Ambuj selects the windows. | Raw capture, preflight, journal, session report and audit with both policies. |
| Saad · independent QA | Reproduce an exported session offline, test altered evidence, and check real Hedera receipts. | Matching packet and journal hashes, accepted or rejected receipts and recorded reasons. |

Deterministic preflight and bounded model selection are implemented. The Hedera Smartest DeFi Agent track still needs evidence of a real model’s decision and the resulting settled DeFi action. The hosted report reader is deployed. ENS still needs the team's registered name, endpoint records and a successful public read. Uniswap's onchain integration is running and its feedback form remains pending. [Event prize criteria](https://ethglobal.com/events/agenticmarkets/prizes) · [Event audit](event-audit.md)

[Live operating evidence and verification commands](evidence/live-operation.md)

[Owner requirements and hosted reader operations](operator-setup.md)
