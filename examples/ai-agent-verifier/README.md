# Autonomous AI Agent Verification Demo

Demonstrates how **AI Requester**, **Compute Worker**, and **Independent Verifier Agents** integrate with **OrbitReceipt v2** on Stellar Soroban (compatible with **x402 / MPP** agentic payment rails) with **zero private keys required**.

## What It Proves

1. **Deterministic Off-Chain Compute & Canonical Hashing**: Runs a fixed-point 12-item risk-scoring benchmark and hashes structured outputs/metrics via `hashJsonCanonical` so independent agents always produce bit-for-bit identical SHA-256 commitments.
2. **Scenario A (Honest Worker -> Quorum Approve -> Settlement)**: Two independent Verifier Agents replay the benchmark, match `output_hash` and `metrics_hash`, and emit `Approve` attestations triggering atomic settlement (45 XLM worker + 2.5 XLM × 2 verifiers).
3. **Scenario B (Tampered Worker Output -> Automatic Verifier Reject)**: A malicious worker inflates accuracy metrics; Verifier Agent #1 replays, detects the canonical SHA-256 mismatch, and emits a `Reject` attestation — protecting escrow and reopening the bounty (mirroring live Testnet Bounty #2).
4. **Live Stellar Testnet Cross-Check**: Uses `@orbit-receipt/sdk` to audit live contract `CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP` (`Bounty #1..#3`, `verify_bounty_receipt_chain`, and on-chain `WorkerProfile` / `VerifierProfile` reputation).

## Run

```bash
# Build SDK once (if not already built)
cd sdk && npm install && npm run build && cd ..

# Run the multi-agent demo + live Testnet audit
node examples/ai-agent-verifier/run.mjs
```
