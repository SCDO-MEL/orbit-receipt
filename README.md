# OrbitReceipt — Verifiable Compute Bounty Escrow with Independent TRAIN / VERIFY Receipts on Stellar

Built for **Stellar Hacks: Full Orbit** (DoraHacks, deadline 2026-12-30 07:00 AEDT).

**OrbitReceipt** lets anyone pay for compute (AI training runs, evaluations, research jobs, agent tasks) and only release payment when **independent verifiers** confirm the result. The requester locks tokens in a Soroban escrow; the worker commits a **TRAIN** receipt; independent verifiers issue **VERIFY** receipts; once the approval quorum is reached the escrow settles automatically and a composite **Settlement** receipt binds the whole chain with a SHA-256 commitment. Every receipt can be re-checked on-chain by anyone, with no wallet required.

## Links

- **Source code**: https://github.com/SCDO-MEL/orbit-receipt
- **Live web demo (GitHub Pages)**: https://scdo-mel.github.io/orbit-receipt/
- **Demo video**: [docs/demo.mp4](https://github.com/SCDO-MEL/orbit-receipt/blob/main/docs/demo.mp4)

## Live on Stellar Testnet

| Item | Value |
|---|---|
| OrbitReceipt contract | `CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET` — [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET) · [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET) |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| WASM upload | [`ba71f1ac…27d0`](https://stellar.expert/explorer/testnet/tx/ba71f1acda5f366a09ae42f313da2e7d44af2c9af8a63f227dbb17c5449827d0) |
| Contract deploy | [`1880ebc4…7c90`](https://stellar.expert/explorer/testnet/tx/1880ebc44b5646b3537bc4aeca5fa1a994bb5b4d3480ef9eb06d950dba247c90) |
| `create_bounty` (50 XLM escrow, 2-of-2, 10% verifier fee) | [`10954300…bb43`](https://stellar.expert/explorer/testnet/tx/10954300663729f0e8dcc11fb1be11ddf6925f7fe32425b11b612e0171bdbb43) |
| `submit_result` (TRAIN → receipt #1) | [`73435070…7f16`](https://stellar.expert/explorer/testnet/tx/734350703b3f5d6640697fe1e1daf23a299682b686eec9a5dffe657f0ac07f16) |
| `verify` #1 (VERIFY → receipt #2) | [`52b9032d…5323`](https://stellar.expert/explorer/testnet/tx/52b9032d896652c4f63ed4d7b28436ee081fa3f310b52335c690f27a67025323) |
| `verify` #2 (VERIFY → receipt #3 + Settlement receipt #4; 45 XLM to worker, 2.5 XLM per verifier) | [`9ca64a90…bd7`](https://stellar.expert/explorer/testnet/tx/9ca64a90ae3e2cc8695c8b6c84b384fcb572bb02a17c592bddc757a5fd71dbd7) |

Full details: [DEPLOYMENT.md](./DEPLOYMENT.md).

![Dashboard](./docs/screenshots/01-dashboard.png)
![Receipt chain inspector](./docs/screenshots/02-explorer-receipts.png)

## Architecture

```mermaid
flowchart LR
  R[Requester] -- create_bounty: lock SAC tokens --> E[(OrbitReceipt Escrow)]
  W[Compute Worker] -- submit_result: TRAIN commitment --> E
  V1[Independent Verifier 1] -- verify: VERIFY attestation --> E
  V2[Independent Verifier 2] -- verify: VERIFY attestation --> E
  E -- quorum reached --> P1[Worker payout]
  E -- verifier fee split --> P2[Approving verifiers]
  E -- immutable receipts --> RC[(TRAIN / VERIFY / Settlement receipts)]
  J[Anyone / Judge] -- verify_receipt_integrity --> RC
  E -- refund_expired after deadline --> R
```

### Escrow state machine

```mermaid
stateDiagram-v2
  [*] --> Open: create_bounty
  Open --> Submitted: submit_result (TRAIN)
  Submitted --> Submitted: verify (votes below quorum)
  Submitted --> Settled: approvals >= quorum (atomic payout + Settlement receipt)
  Submitted --> Open: rejections > verifiers - quorum (submission Rejected, bounty reopens)
  Open --> Refunded: refund_expired after verify_deadline
  Submitted --> Refunded: refund_expired after verify_deadline
  Settled --> [*]
  Refunded --> [*]
```

### Receipt chain

```mermaid
flowchart LR
  T["Receipt #1 TRAIN<br/>issuer: worker<br/>proof = output hash"] --> A["Receipt #2 VERIFY<br/>issuer: verifier 1<br/>approved"]
  T --> B["Receipt #3 VERIFY<br/>issuer: verifier 2<br/>approved"]
  A --> S["Receipt #4 Settlement<br/>issuer: contract<br/>proof = SHA-256(TRAIN + VERIFY digests)"]
  B --> S
```

## Repository layout

| Path | Purpose |
|---|---|
| `contracts/orbit-receipt/src/lib.rs` | Soroban contract (soroban-sdk 30) |
| `contracts/orbit-receipt/src/test.rs` | Contract tests |
| `web/` | Vite + React + TypeScript demo UI (read-only live Testnet views + Freighter writes) |
| `web/scripts/smoke.mjs` | Live Soroban RPC smoke test of the frontend client module |
| `scripts/demo_testnet.sh` | CLI demo: read-only inspection or a fresh Testnet lifecycle |
| `DEPLOYMENT.md` | Testnet deployment and transaction proof |
| `DORAHACKS_SUBMISSION.md` | Submission draft (not submitted) |
| `HACKATHON_RULES.md` | Official rules summary |

## How to run

Prerequisites: Rust ≥ 1.84 with `wasm32v1-none` (`rustup target add wasm32v1-none`), Stellar CLI ≥ 23, Node ≥ 20.

### a) Contract tests (5/5)
```bash
cargo test
```

### b) Build the WASM
```bash
stellar contract build
# -> target/wasm32v1-none/release/orbit_receipt.wasm
```

### c) Web demo (no wallet needed to inspect live state)
```bash
cd web
npm install
npm run dev        # open http://localhost:5173
# optional: npm run build && npm run preview
npm run smoke      # live Testnet RPC check of get_stats, get_bounty(1), receipts #1-#4, integrity
```
The Dashboard and Bounty Explorer read live Testnet state through `https://soroban-testnet.stellar.org`. The Actions tab needs the Freighter browser extension set to Testnet (fund with Friendbot).

### d) Inspect the live Testnet contract from the CLI
```bash
./scripts/demo_testnet.sh inspect        # read-only: stats, bounties, receipts, integrity checks
./scripts/demo_testnet.sh lifecycle      # optional: runs a fresh bounty lifecycle (submits Testnet transactions)

stellar contract invoke --id CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET \
  --network testnet --send=no --source <any-testnet-identity> -- get_stats
stellar contract invoke --id CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET \
  --network testnet --send=no --source <any-testnet-identity> -- verify_receipt_integrity --receipt_id 4
```

## Security invariants & auditability

- **Separation of duties**: a designated verifier cannot submit a TRAIN result for the same bounty (`VerifierIsWorker`); only listed verifiers can vote (`UnauthorizedVerifier`).
- **Replay / double-vote protection**: one vote per verifier per submission (`AlreadyVoted`); settled or refunded bounties reject further votes and refunds (`AlreadyFinalized`).
- **Deterministic settlement**: quorum triggers payout in the same transaction; verifier fee (≤ 50%) is split equally among approving verifiers, rounding dust goes to the worker.
- **Rejection and liveness**: if approvals become impossible the submission is rejected and the bounty reopens for another worker; after the verification deadline the requester can reclaim the full escrow.
- **Composite Settlement receipt**: `proof_hash` commits to the SHA-256 over the submission's TRAIN and VERIFY receipt digests; `verify_receipt_integrity` recomputes and checks it, plus TRAIN linkage and bounty membership.
- **No admin backdoor**: the contract has no admin, upgrade, pause or fee-skim entry point; funds move only through the state machine above, authorized by `require_auth` of the requester, worker or verifier.
- **Authorization**: every state-changing call requires the corresponding address's authorization.

## Status (honest scope)

- Done: contract, 5/5 tests, Testnet deployment, real end-to-end Testnet settlement, web demo UI with live read-only views and Freighter forms, CLI demo script.
- Not done / notes: the Freighter write flow is implemented but was not exercised end-to-end with a browser extension in this environment (the same lifecycle was executed with the Stellar CLI). No public web hosting yet. Verification attests independent reproduction by designated verifiers; it is not a cryptographic proof of computation (ZK verifiers could be added later).

## License
MIT — see [LICENSE](./LICENSE).
