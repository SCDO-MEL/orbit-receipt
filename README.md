# OrbitReceipt — Verifiable Compute Bounty Escrow & Independent Verification Receipts on Stellar

Built for **Stellar Hacks: Full Orbit** (DoraHacks, Dec 2026).

## What It Does
**OrbitReceipt** is a Soroban smart contract for **verifiable AI / compute bounties** with strict separation of duties between execution (`TRAIN`) and independent verification (`VERIFY`):

1. **Escrow (`create_bounty`)**: A requester locks any SAC/SEP-41 token (e.g., native XLM SAC or USDC) on Stellar, fixing the task specification hash, authorized independent verifier set, approval quorum, verifier reward split (bps), and submission/verification deadlines.
2. **Execution Commitment (`submit_result`)**: An independent compute worker submits a `TRAIN` commitment (`output_hash`, `artifact_uri_hash`, `metrics_hash`). Designated verifiers are blocked from submitting as workers (`VerifierIsWorker`). An immutable `Train` receipt is stored on-chain.
3. **Independent Verification (`verify`)**: Authorized verifiers independently reproduce/audit the work and submit `VERIFY` attestations linked to the `Train` receipt. Duplicate voting and unauthorized verifiers are rejected on-chain.
4. **Deterministic Settlement & Composite Receipt**:
   - Once the approval quorum is reached, escrow settles deterministically in a single atomic transaction: worker payout + equal split of the verifier fee pool among approving verifiers, plus an immutable `Settlement` composite receipt committing to the SHA-256 over the `TRAIN` + `VERIFY` receipt digests.
   - If approval becomes mathematically impossible due to rejections, the submission is marked `Rejected` and the bounty automatically reopens to `Open` for another worker before `submit_deadline`.
   - If deadlines expire without settlement, `refund_expired` returns 100% of escrowed tokens to the requester.
5. **Cryptographic Auditability (`verify_receipt_integrity`)**: Anyone can verify the linkage and SHA-256 digest of any `Train`, `Verify`, or `Settlement` receipt directly on-chain.

## Who It Is For
- AI research labs, agent orchestration networks, and DePIN compute buyers paying untrusted GPU/CPU workers in XLM or Stellar stablecoins.
- Independent verification nodes earning deterministic verification fees for reproducing benchmark/training runs.

## Live Stellar Testnet Deployment
- **Contract ID**: `CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET`
- **Explorer**: https://stellar.expert/explorer/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET
- **Full Transaction Proof & Receipt Digests**: See [DEPLOYMENT.md](./DEPLOYMENT.md)

## Status (Honest Scope)
- **Completed (Phase 1)**: Full Soroban smart contract (`contracts/orbit-receipt`), 5 comprehensive unit/integration tests (all passing, 0 warnings), optimized 26.6 KB release WASM, live Stellar Testnet deployment, and real end-to-end Testnet settlement with on-chain receipt integrity verification.
- **Planned (Phase 2)**: Lightweight web UI for creating bounties, submitting `TRAIN`/`VERIFY` receipts, and inspecting composite receipt proofs via Freighter/Varial wallet.

## How to Run

### Prerequisites
- Rust toolchain with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- Stellar CLI (`stellar --version` >= 22 / 30)

### 1. Run Unit & Integration Tests (One Command)
```bash
cargo test
```

### 2. Build Release WASM
```bash
stellar contract build
```
Output: `target/wasm32v1-none/release/orbit_receipt.wasm`.

### 3. Inspect Live Testnet Deployment
```bash
stellar contract invoke \
  --id CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET \
  --network testnet --send=no --source <your-testnet-identity> \
  -- get_stats
```

## License
MIT — see [LICENSE](./LICENSE).
