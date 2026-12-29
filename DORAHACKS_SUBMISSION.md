# DoraHacks Submission — OrbitReceipt (v2 Live on Stellar Testnet)

> Ready for DoraHacks BUIDL #55619 update (pending final video review & BUIDL edit step).
> **BUIDL Edit Checklist**:
> 1. Add `AI` tag alongside `Crypto / Web3`.
> 2. Review/update Discord contact field (currently `@WillamAU (Telegram)`).

## Project Name
OrbitReceipt

## One-liner / Tagline
Verifiable compute bounty escrow on Stellar: pay workers only after independent verifiers approve, with immutable TRAIN / VERIFY / Settlement / Refund receipts and on-chain reputation anyone can audit.

## Category / Tags
Crypto · Web3 · AI · Stellar · Soroban · Smart Contracts · AI Agents · Verifiable Compute · Escrow

## Links
- Source code: https://github.com/SCDO-MEL/orbit-receipt
- Live demo: https://scdo-mel.github.io/orbit-receipt/
- Demo video: https://github.com/SCDO-MEL/orbit-receipt/blob/main/docs/demo.mp4
- Live v2 Testnet Contract: https://stellar.expert/explorer/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP

## Problem
Buyers of off-chain compute (AI model training, benchmark evaluations, reproducible research, agentic tasks) face a trust gap: pay upfront and risk bogus outputs, or spend their own compute re-checking everything. Agent payment rails (x402, MPP) move funds quickly, but they do not answer **"was the compute result actually reproduced and verified by independent parties?"**

## Solution (v2 — Live on Stellar Testnet)
OrbitReceipt is a permissionless Soroban escrow & receipt protocol that strictly separates **doing the work (TRAIN)** from **checking the work (VERIFY)**:

1. **`create_bounty` & `cancel_bounty`**: Requesters lock any SAC / SEP-41 asset (native XLM or Stellar stablecoins) with a SHA-256 task spec hash, independent verifier set, M-of-N approval quorum, verifier reward split (bps), and submit/verify deadlines. Unsubmitted bounties can be cancelled immediately with an immutable `Refund` receipt; once any worker submits, cancellation is blocked (`CannotCancelAfterSubmission`) so workers cannot be rugged.
2. **`submit_result` (TRAIN)**: Workers commit output, artifact URI, and metrics hashes. Designated verifiers cannot submit as workers. An immutable `Train` receipt is stored and `WorkerProfile` is updated on-chain.
3. **`verify` (VERIFY)**: Authorized verifiers cast Approve or Reject attestations linked to the TRAIN receipt (one vote per verifier; self-verification rejected). `VerifierProfile` tracks votes, approvals, rejections, settled agreements, and XLM earned.
4. **Deterministic Settlement or Reopen**: Reaching approval quorum atomically pays the worker + splits the verifier fee among approving verifiers (zero locked dust), emits a SHA-256 composite `Settlement` receipt, and updates on-chain profiles. If approval becomes mathematically impossible, the submission is `Rejected` and the bounty reopens before `submit_deadline`.
5. **`refund_expired`**: After `verify_deadline`, unsettled escrow returns 100% to the requester with an immutable `Refund` receipt (linked to the latest TRAIN receipt if submitted).
6. **Whole-Chain Auditability**: Anyone can call `verify_receipt_integrity` or `verify_bounty_receipt_chain` on-chain, and cross-check raw off-chain artifacts via SHA-256 right inside the web UI — no wallet required.

## Live Testnet Proof (v2)
- **Contract**: `CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP`
- **Bounty #1 (Settled 50 XLM)**: 45 XLM worker + 2.5 XLM × 2 verifiers + Settlement Receipt #4 — tx `8538ae86dd6e5bca9f1a8b8a14bca51cdc42f1488f80dfb46b1d92aea1945576`
- **Bounty #2 (Adversarial Reject → Reopen)**: Verifier1 rejected corrupted weights → Bounty reopened to `Open` — tx `74d3b5894e693215d0cd750938c5476d67d5bbf8a8071ec57bb4910857bba292`
- **Bounty #3 (Cancelled → Refund Receipt)**: 15 XLM returned + Refund Receipt #7 — tx `e8efd8c01be721b7ee468abbdfea1b72f276d5db9aa4fc49b6819df6ccc1aa36`
- **On-Chain Chain Checks**: `verify_bounty_receipt_chain(1..3)` all return `true`.

## Judging Criteria Alignment
- **Working Product (30 pts)**: Live v2 Stellar Testnet contract with 3 real end-to-end scenarios (11 confirmed tx), 16/16 passing Rust unit tests, 0 Clippy warnings, live RPC smoke test, Freighter wallet integration, and copy-ready `stellar` CLI parity.
- **Innovation (25 pts)**: Separation-of-duties **TRAIN → VERIFY → SETTLEMENT / REFUND** cryptographic receipt chains and composable **Worker / Verifier Reputation Profiles** on Stellar Soroban — purpose-built for AI agent payments (x402 / MPP) and decentralized evaluation pools.
- **Market Fit (25 pts)**: Serves AI/ML compute pools, decentralized evals, verifiable research bounties, and agentic task marketplaces settling in XLM or Stellar stablecoins.
- **Code Quality (20 pts)**: Clean `#![no_std]` Rust (`soroban-sdk = "30"`), explicit `#[contracterror]` & `#[contractevent]`, checked arithmetic, persistent & instance TTL extensions, 33,116-byte optimized WASM, and automated CI + GitHub Pages deployment.
