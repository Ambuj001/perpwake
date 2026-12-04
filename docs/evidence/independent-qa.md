# Independent release QA · December 4, 2026

Codex ran this assignment on Saad's behalf. The baseline was a fresh public clone at `2df45ce8edb8306cc9ba19c474c31c340c2257e1` and an independently extracted copy of the three-session handoff (archive SHA-256 `9f08c7d44180b010b865207cd283ed99d82d188b62d27c7c5f212acf42a0dfb1`). The 41 repository tests passed in the clone.

| Recorded session | Packets | Published reference |
| --- | ---: | --- |
| First | 321,137 | [Audit](live-operation-01.json) |
| Second | 208,673 | [Audit](live-operation-02.json) |
| Third | 243,541 | [Audit](reader-session-03.json) |

All three complete audit objects matched the published versions. Independent byte-level SHA-256 checks also matched each raw capture and journal. Across the six markets, the sponsor-disabled control held 6,589 evaluations for missing or stale books, 1,149 for basis warm-up and 8,360 for insufficient edge after costs. Both policies recorded zero entries. All sponsored positions were flat with zero outstanding intents at each session close. These observations provide no estimate of realized trading profitability.

**Integrity.** On separate copies, edits to the capture, journal, preflight, report and saved audit each caused a nonzero exit. The respective reasons were `REPLAY_MISMATCH`, `LIVE_JOURNAL_MISMATCH`, `PREFLIGHT_MISMATCH`, `REPORT_DIGEST_MISMATCH` and `SAVED_AUDIT_MISMATCH`. A browser served a changed report body hid the report and displayed an integrity error.

**Risk controls.** A deliberate client-side close of the real Arcus socket produced `Arcus disconnected`. The session retained a partial capture and journal and published no final audit or report. After the stop, a new recording independently reproduced 66,652 packets. It began flat. Recovery of an outstanding order on a funded Arcus account remains unverified. Regression fixtures separately exercised a $175 cap (1.16 units at $150.42), competing Hedera intents and tracking 0.40 units after a partial entry and exit.

**Sponsor evidence.** All 18 session–market combinations rendered the stored Uniswap spot inputs, outputs and staleness counts correctly. The browser rejected an unknown Sepolia name with no endpoint link. A signed-out visitor could read Uniswap source and the root feedback file. The mirror record and block-tagged balance reads reproduced the published external Hedera reference. HashScan rendered SUCCESS, contract `0.0.1414040`, and a 0.756 HBAR fee. The native record debited payer `0.0.11717257` by 1.419453 HBAR including the fee. These figures belong to a third-party transaction. [Published receipt](hedera-block-observation.json) · [HashScan](https://hashscan.io/testnet/transaction/1796356262.178439105) · [Mirror Node](https://testnet.mirrornode.hedera.com/api/v1/contracts/0.0.1414040/results/1796356262.178439105)

**Release blockers.** Two fresh signed-out profiles received HTTP 401 from the hosted reader. The revised reader was verified in the local export. The hosting connector could not locate the existing project in the currently selected account. Team-owned Hedera settlement, HCS publication and positive ENS discovery still require the owner's identifiers and completed onchain actions. [Operator setup](../operator-setup.md)

