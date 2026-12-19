# DoraHacks Submission Draft — OrbitReceipt

> Draft only. Not submitted. Requires owner (Ying Zhang) approval before any external submission.

## Project Name
OrbitReceipt

## One-liner / Tagline
Verifiable compute bounty escrow on Stellar: pay workers only after independent verifiers approve, with immutable TRAIN / VERIFY / Settlement receipts anyone can check on-chain.

## Category / Tags
Stellar · Soroban · Smart Contracts · AI Agents · Verifiable Compute · Escrow · Developer Tooling · Payments

## Links
- Source code: https://github.com/SCDO-MEL/orbit-receipt
- Live demo: https://scdo-mel.github.io/orbit-receipt/
- Demo video: https://github.com/SCDO-MEL/orbit-receipt/blob/main/docs/demo.mp4
- Contract: https://stellar.expert/explorer/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET

## Problem
Buyers of off-chain compute (model training, benchmark evaluations, research reproduction, agent tasks) must either pay upfront and trust the worker, or run their own verification. Results and evaluation logs live off-chain, so disputes have no shared, tamper-evident record of who claimed what and who checked it. Payment rails for agents (x402, MPP) move money quickly but do not answer "was the work actually correct?".

## Solution
OrbitReceipt is a Soroban escrow that separates **doing the work** from **checking the work**:

1. **create_bounty** — the requester locks any SAC/SEP-41 token (native XLM SAC on Testnet) and fixes the task spec hash, the independent verifier set, the approval quorum, the verifier fee (basis points) and the submission/verification deadlines.
2. **submit_result (TRAIN)** — the worker commits output, artifact URI and metrics hashes. An immutable TRAIN receipt is recorded. Designated verifiers cannot submit.
3. **verify (VERIFY)** — each authorized verifier independently reproduces or audits the work and records an approval or rejection receipt linked to the TRAIN receipt. One vote per verifier.
4. **Settlement** — when approvals reach quorum, the escrow pays the worker and splits the verifier fee among approving verifiers in the same transaction, and records a composite Settlement receipt whose proof hash is the SHA-256 over the TRAIN + VERIFY receipt digests.
5. **Rejection / refund** — if approvals become impossible the submission is rejected and the bounty reopens for another worker; after the deadline the requester reclaims the escrow.
6. **verify_receipt_integrity** — anyone can re-check any receipt's linkage and digest on-chain.

A web UI reads live Testnet state without a wallet and offers a "Verify Integrity On-Chain" button per receipt; Freighter is used for write actions.

## Innovation
- Brings a **separation-of-duties receipt model (TRAIN vs VERIFY)** to Soroban, turning off-chain evaluation into an auditable on-chain chain of custody.
- **Composite Settlement receipt** cryptographically binds the worker commitment and all verifier attestations into one digest that third parties (marketplaces, auditors, agents) can reference.
- Uses **Stellar SAC tokens** so the same escrow works for XLM and Stellar stablecoins, and fits agent payment flows where an agent escrows funds and pays only on verified completion.
- Deterministic, single-transaction settlement with built-in re-submission and timeout refunds; no admin key or backdoor.

## Market Fit
- **AI/ML compute pools and decentralized evaluation**: pay GPU workers for training/eval runs that independent nodes reproduce.
- **Agentic payments (x402 / MPP)**: agents can escrow task payments and release them only against verified results.
- **Verifiable research and data bounties**: reproducibility checks with a public receipt trail.
- **Freelance / QA marketplaces on Stellar stablecoins**: milestone escrow with independent QA sign-off.

## Technical Architecture
- Contract: Rust + soroban-sdk 30, 26,636-byte WASM. Storage holds bounties, submissions, receipts, per-bounty receipt lists and per-(submission, verifier) votes.
- Frontend: Vite + React + TypeScript, `@stellar/stellar-sdk` (Soroban RPC `simulateTransaction` for reads) and `@stellar/freighter-api` for signing writes.
- CLI: `scripts/demo_testnet.sh` for read-only inspection or a fresh lifecycle.

## Live Testnet Proof
- Network: Stellar Testnet
- Contract ID: `CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET` — https://stellar.expert/explorer/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET
- Native XLM SAC: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

| # | Step | Transaction |
|---|---|---|
| 1 | WASM upload | https://stellar.expert/explorer/testnet/tx/ba71f1acda5f366a09ae42f313da2e7d44af2c9af8a63f227dbb17c5449827d0 |
| 2 | Contract deploy | https://stellar.expert/explorer/testnet/tx/1880ebc44b5646b3537bc4aeca5fa1a994bb5b4d3480ef9eb06d950dba247c90 |
| 3 | create_bounty (50 XLM) | https://stellar.expert/explorer/testnet/tx/10954300663729f0e8dcc11fb1be11ddf6925f7fe32425b11b612e0171bdbb43 |
| 4 | submit_result (TRAIN) | https://stellar.expert/explorer/testnet/tx/734350703b3f5d6640697fe1e1daf23a299682b686eec9a5dffe657f0ac07f16 |
| 5 | verify #1 | https://stellar.expert/explorer/testnet/tx/52b9032d896652c4f63ed4d7b28436ee081fa3f310b52335c690f27a67025323 |
| 6 | verify #2 → settlement | https://stellar.expert/explorer/testnet/tx/9ca64a90ae3e2cc8695c8b6c84b384fcb572bb02a17c592bddc757a5fd71dbd7 |

On-chain result: Bounty #1 Settled, 45 XLM to the worker, 2.5 XLM to each of the two approving verifiers; receipts #1–#4 all pass `verify_receipt_integrity`.

## Judging Criteria Self-Checklist
- **Working product (30)**: contract deployed on Testnet with a full real lifecycle; 5/5 tests pass; web UI shows live state and verifies receipts on-chain; CLI demo script. Known gaps are stated in the README.
- **Innovation (25)**: TRAIN/VERIFY separation-of-duties receipts plus a composite Settlement receipt on Soroban; complements agent payment rails with verification-gated release.
- **Market fit (25)**: compute buyers, eval providers, AI agents and research bounty platforms that need pay-on-verified-result settlement in XLM or stablecoins.
- **Code quality (20)**: typed errors, explicit state machine, authorization on every write, tests for happy path, rejection/reopen, unauthorized/duplicate votes, double settlement and refunds; README with architecture diagrams and run instructions.

## 2-Minute Demo Script (optional video)
1. **0:00–0:15** — Problem: paying for compute you cannot check. Introduce OrbitReceipt.
2. **0:15–0:35** — Open the web Dashboard: live `get_stats` cards and the contract badge linking to Stellar Expert.
3. **0:35–1:10** — Bounty Explorer, Bounty #1: show Settled status, 50 XLM escrow, 45 / 5 XLM payout, and the TRAIN → VERIFY → VERIFY → Settlement receipt chain.
4. **1:10–1:30** — Click "Verify Integrity On-Chain" on each receipt; show `true`, including the composite Settlement receipt.
5. **1:30–1:50** — Actions tab: connect Freighter (Testnet), create a new bounty using the SHA-256 helper (optional live transaction).
6. **1:50–2:00** — Terminal: `cargo test` (5/5) and `./scripts/demo_testnet.sh inspect`. Close with repo and contract links.

## Team
Ying Zhang — 9Y9 PTY LTD, Australia — GitHub: SCDO-MEL
