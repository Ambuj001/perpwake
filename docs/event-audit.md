# ETHGlobal Agentic Markets readiness

Reviewed December 4, 2026. This is a repository and public-rules audit. ETHGlobal decides track eligibility. Times below are India Standard Time (UTC+05:30).

## Timeline and provenance

| Time | Evidence | Treatment |
| --- | --- | --- |
| Dec 1–3, before kickoff | Project-specific wallet analysis, planning material, diagrams, a local recorder named `live.mjs`, and a Python replay experiment existed in the research workspace. The first raw wallet-study packet arrived Dec 3 at 3:01:35.633 p.m. The study covered NVDA and ETH. | Background disclosed. Its raw recording, earlier scripts and artwork are outside the current submission tree. The derived historical summary remains inspectable in Git history. |
| Dec 3, 10:30 p.m. | The ETHGlobal schedule lists the start of hacking in Asia/Calcutta. | Beginning of the event build window. |
| Dec 4, 1:16:59 a.m. | Initial PerpWake commit `fd29d62` contains the decision module, synthetic example and tests. | First public repository commit, 2 hours 46 minutes 59 seconds after kickoff. |
| Dec 4, 1:27:43 a.m. onward | New two-market recording followed by foundation commit `9d89e15` and the six-market implementation. The completed six-market recording began at 1:41:22.021 a.m. | Event-window code and market observations. Capture times come from raw packet receipts. The calendar date for these sessions is Dec 3 in UTC and Dec 4 in India. |

Earlier and current implementations share the venue choice, public subscription protocols, capture-envelope convention and broad replay hypothesis. Earlier sponsor research also included read-only quote experiments and design proposals. The repository adds its own session recorder, timing and quality checks, basis policy, paper ledger, tests and fresh evidence. The six-market run is independent of the earlier raw session. Disclosing the relationship keeps the repository chronology accurate. Reusing an earlier project-specific asset as judged work raises a separate eligibility question under Classic. No organizer determination is recorded. [Kickoff schedule](https://ethglobal.com/events/agenticmarkets#schedule) · [First commit](https://github.com/Ambuj001/perpwake/commit/fd29d62) · [Historical summary at its original revision](https://github.com/Ambuj001/perpwake/blob/9d89e15/docs/evidence/archived-session.json)

## Requirements checked against the repository

| Requirement | Verified status and remaining action |
| --- | --- |
| Start from Scratch and disclosures | The repository starts during the event. Classic requires event-window project work and permits public libraries or starter kits. ETHGlobal asks for written disclosure of pre-existing work to its team and details in the history, description and video. This page provides the factual record. Sending the disclosure and recording any organizer response remain pending. Changing the public contents does not change the history. |
| Development history | The original commits remain intact. The 937-line foundation commit combines several components. Retain it and make subsequent commits as real milestones occur. The event warns about missing histories and large single-commit submissions. |
| AI and human participation | Codex generated or assisted with the files listed below. The owner directed the product, reference wallet, venues, first implementation, expanded market scope and license choice. Meaningful engineering, validation and demo contributions by individual teammates should be documented as they happen. Current assignments are in the PRD. |
| Spec-driven workflow | The PRD, build directions, diagrams and design-source register are linked below. The rules require all specs, prompts and planning artifacts used in a spec-driven submission. Check the final inventory with each contributor, preserve actual build prompts as work proceeds and keep credentials or private unrelated communications out of any public artifact. Completeness of historical prompts remains unverified. |
| Team and conduct | Teams may have up to five members. Three proposed members fit. Each must be accepted, stake individually and follow event check-ins and the Code of Conduct. The public repo cannot verify members’ dashboard status. Rules also cover under-18 consent where applicable, third-party rights and event media. |
| Submission and judging | Submit via the Hacker Dashboard before Dec 6, 10:30 p.m. IST. Include project details, repo, evidence, attribution and accurate partner descriptions. Choose up to three partners. Finalist consideration is a separate selection with a live presentation if advanced. The five judging categories cover technical work, originality, practicality, usability and overall impact. |
| Demo | Prepare a human-narrated 2–4 minute screen recording at 720p or higher. Show the running project at normal speed. Use a screen recorder. Music and text alone, phone footage and synthetic voiceover do not meet the guidance. Prepare four minutes of demo plus three minutes of questions for live finalist judging. Video and submission are pending. |

[Event submission and AI rules](https://ethglobal.com/events/agenticmarkets/info/details) · [Participation and check-ins](https://ethglobal.com/events/agenticmarkets/info/start) · [General rules, disclosure and conduct](https://ethglobal.com/rules)

## AI and third-party attribution

| Files | How they were produced |
| --- | --- |
| `src/decision.js`, `src/replay.js`, `src/record.js`, `src/market-data.js`, `src/capture-replay.js`, `src/paper-session.js` | Codex generated and revised implementation from the owner’s brief, venue documentation, research findings and observed packet formats. The market capture and replay modules use the Node standard library. |
| `src/sponsors/`, `src/treasury-agent.js`, `src/agent-session.js`, `src/report-digest.js`, `src/session-policy.js`, `src/watch.js`, `src/live-audit.js`, sponsor tests and lockfile | Codex implemented the event-window sponsor integrations with viem and the Hiero SDK, ran live public reads, checked decision journals written during capture, compared them to disk replay and verified a public third-party Hedera receipt. Test fixtures cover the unsigned transaction paths. |
| `reader/`, `src/export-reader.js`, `src/owner.js`, `src/owner-ledger.js`, historical balance reconciliation | Codex implemented the browser report reader, local single-key authorization workflow and historical RPC checks. The reader uses actual replayed sessions. Public third-party receipts exercise reconciliation. Generated disposable keys test local signing. |
| `examples/`, `test/`, `package.json`, `.gitignore` | Codex generated the fixtures, tests and package configuration. Invented prices serve only the explicitly synthetic scenario. |
| Relay scanner, venue connector and trading UI | Codex implemented both arbitrage modes, the market mappings, signed account mandates and shadow ledger. Public market sessions and browser checks ran during the event. Private IOC and recovery paths were tested with controlled venue responses. [Forward-test result](evidence/relay-universe-forward.json) |
| `docs/evidence/` | The recorder observed real public venue packets. The Node replay computed the published aggregates and hashes. Codex ran and checked the results. |
| README, PRD, build directions, readiness audit, FEEDBACK.md, design references and both SVGs | Codex assisted with research, writing and illustration. The team supplied the goals and requested scope. The architecture guides informed diagram layout. The designs are original to this repository. |
| `LICENSE` | The owner authorized the standard MIT text for original project software. Data-provider terms, linked resources and third-party rights still apply. |

[Product spec](../HACKATHON-PRD.md) · [Build directions](build-directions.md) · [Pinned design guides](design-references.md) · [MIT license](../LICENSE)

## Partner evidence

| Selected target | Current state | Required before claiming the integration |
| --- | --- | --- |
| Hedera Smartest DeFi Agent | Real testnet pool reads, reserve policy, simulated unsigned transaction preparation and HCS verification are implemented. A bounded model adapter is covered by fixture-based tests. A real model decision for the funded team account and settlement are pending. | Show an AI agent deciding and executing a genuine Hedera DeFi action on testnet or mainnet, with inspectable receipt, README and demo. An HCS entry alone would only show logging. The separate profitability prize requires independent customer revenue, an agent-paid input and a demonstrable ledger. |
| Uniswap Foundation, Classic | MIT and FEEDBACK.md are present. The agent queried six pools at two sizes during both recorded sponsor sessions. | Submit the developer feedback form with the FEEDBACK.md link and show the gating decisions in the demo. |
| ENSv2 | Sepolia resolver code was observed in both sessions. The discovery client and tests are implemented. The deployed reader includes a dynamic Sepolia name lookup. A registered team name, its HTTPS pointer and participant-facing access remain to be verified. | Register a name on Sepolia or mainnet, demonstrate dynamic resolution that improves discovery, and provide a working public demo URL. |

Recheck the event guide and partner pages when preparing the submission. Update this record when an external step has evidence. Contribution assignments, paper P&L and planned network actions should be described with their actual status. [Official partner criteria](https://ethglobal.com/events/agenticmarkets/prizes)

## Prepared organizer note

PerpWake’s first public commit was on December 4 at 1:16:59 a.m. IST, after the December 3, 10:30 p.m. kickoff. Before kickoff we researched a public Arcus wallet, recorded public NVDA and ETH quotes using an experimental script, explored replay assumptions and prepared diagrams and sponsor research. The event repository builds on those findings and uses the same venue protocols and raw-message convention. During the event we built and tested a paper decision engine and six-market recorder and captured new data. The linked audit identifies the prior work and the dated event outputs. Could you confirm how to present this under Start from Scratch, and whether any component should be excluded from judging? [PerpWake repository](https://github.com/Ambuj001/perpwake)
