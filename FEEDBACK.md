# Uniswap developer feedback

**December 4, 2026 · documentation review.** PerpWake is evaluating a size-specific reference quote for its report. The published deployment registry identifies a deployment by chain ID, protocol, contract and status, and exposes its source revision. That gives a reviewer a reproducible way to identify the quoter. The v3 quoting guide explains how to simulate the call. [Deployment registry](https://developers.uniswap.org/deployments.json) · [Quoting guide](https://developers.uniswap.org/docs/sdks/v3/guides/swapping/quoting)

For an equity-linked token, the output is an amount of the quote token for the input amount at a specified block. To compare it with a perpetual price, an integrator also needs token decimals, the issuer’s current shares-per-token adjustment, the quote currency and the timestamp. A worked example displaying these fields next to the pool fee and output amount would make cross-market comparisons easier to verify.

**Submission status.** This records documentation feedback. The report integration, deployment link and developer feedback form submission are pending. Add the tested code path, block, sizes, observations and form confirmation when those exist. [Official feedback form](https://developers.uniswap.org/hackathon-feedback)
