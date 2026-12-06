# Uniswap developer feedback

**December 6, 2026.** At Ethereum block 26,569,766, QuoterV2 returned 139.554606 USDC for 0.1 WETH and 1,395.492576 USDC for 1 WETH. A size-specific quote let us measure the price change per unit. We keep the WETH comparison on hold until we have a matching Hedera WETH quote. An ETH quote cannot establish whether HBAR carry is profitable. [Decision check](agent/reference.js)

**December 4, 2026 · two recorded PerpWake sessions.** We used the v3 deployment registry, factory and QuoterV2 to quote a small sale and a ten-times-larger sale through six direct pools. The registry identified the deployed contracts. Checking token decimals and pinning both simulations to the same block made the comparison reproducible. We retained the input and output integers, pool, fee and block in each session report. [Implementation](src/sponsors/uniswap.js) · [Second report](docs/evidence/sponsor-session-02.json) · [Deployment registry](https://developers.uniswap.org/deployments.json) · [Quoting guide](https://developers.uniswap.org/docs/sdks/v3/guides/swapping/quoting)

**Where the integration changed the product.** The larger WETH quote lost at most one additional basis point per unit after rounding. The selected Binance-Peg SOL pool lost 4,541 bp and the selected DOGE pool lost 4,487 bp. A successful quote can still be a poor benchmark. A worked example comparing two sizes at one block, including the pool fee and a warning when the larger quote deteriorates materially, would have saved us time. It would help integrators distinguish pool discovery from usable reference depth.

**Equity-linked instruments.** Showing token units, quote currency, price timestamp, market hours and shares per token next to each other would make it easier to interpret the NVDA/USDG quote alongside a perpetual.

The developer feedback form and public demo are pending. [Official feedback form](https://developers.uniswap.org/hackathon-feedback)
