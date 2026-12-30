# OrbitReceipt — Verifiable Compute Bounty Escrow, Receipts & Reputation on Stellar Soroban

Built for **Stellar Hacks: Full Orbit** (DoraHacks, extended deadline **2027-01-02 04:00 AEDT** / 2027-01-01 17:00 UTC).

**OrbitReceipt** lets AI agents, compute marketplaces, and researchers pay for off-chain compute (model training, benchmark evaluations, reproducible research) and only release payment when **independent verifiers** confirm the result. The requester locks native XLM or any SEP-41 / SAC asset in Soroban escrow; the worker commits a **TRAIN** receipt; independent verifiers issue **VERIFY** receipts; once approval quorum is reached, escrow settles atomically and emits a composite **Settlement** receipt bound by SHA-256. If a bounty is cancelled before submission or expires unsettled, 100% of escrowed funds return to the requester with an immutable **Refund** receipt. Every participant builds an auditable on-chain **Worker / Verifier Reputation Profile**.

## Links

- **Source code**: https://github.com/SCDO-MEL/orbit-receipt
- **Live web demo (GitHub Pages)**: https://scdo-mel.github.io/orbit-receipt/
- **Demo video (YouTube, Public, 100% real live recording)**: https://youtu.be/d490cYNYmLs (also mirrored at [docs/demo.mp4](https://github.com/SCDO-MEL/orbit-receipt/blob/main/docs/demo.mp4))
- **Live v2 Testnet Contract**: [`CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP`](https://stellar.expert/explorer/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP) · [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP)

## v2 Features (Live on Stellar Testnet)

| Feature | What It Does |
|---|---|
| **Immutable `Refund` Receipts** | Both `refund_expired` and `cancel_bounty` emit a tamper-evident `ReceiptKind::Refund` receipt (linked to the latest TRAIN receipt when a submission existed). |
| **Pre-Submission `cancel_bounty`** | Requesters can immediately reclaim escrowed XLM before any worker submits; strictly blocked (`CannotCancelAfterSubmission`) once work is submitted so workers cannot be rugged. |
| **On-Chain Reputation Profiles** | `get_verifier_profile` (votes, approvals, rejections, settled agreements, XLM earned) & `get_worker_profile` (submissions, settled, rejected, XLM earned) for AI agents and marketplaces. |
| **Whole-Chain Audit & Pagination** | Single-call `verify_bounty_receipt_chain(bounty_id)` and `list_bounties(start_id, limit)` + contract `instance().extend_ttl` + checked arithmetic everywhere. |
| **Reusable TypeScript SDK (`@orbit-receipt/sdk`)** | Isomorphic Node/browser SDK with read-only audit API, canonical sorted-key SHA-256 hashing (`hashJsonCanonical`), and Soroban invocation / CLI builders for wallets and AI agents. |
| **Autonomous AI Agent Verification Demo** | Runnable multi-agent demo (Requester + Worker + 2 Independent Verifiers) proving deterministic approval, tamper rejection, and live Testnet cross-checks (fits x402 / MPP agentic payment rails). |
| **16/16 Contract Tests + 0 Clippy Warnings** | Full coverage of 2-of-3, 2-of-2, 1-of-1 zero-fee, rounding dust, rejection reopen, reject→timeout refund, cancel anti-rug, deadline boundaries, multi-bounty isolation & reputation accumulation. |
| **Live Web App (No Wallet Required to Audit)** | Live Testnet RPC ledger/latency indicator, interactive **Protocol State Machine**, one-click **Verify Full Receipt Chain**, **In-Browser SHA-256 Cross-Checker**, **Reputation Leaderboard**, and **Copy-Ready `stellar` CLI** commands alongside Freighter wallet signing. |

## One-Command Judge Verification (Zero Secrets Required)

Run a single command to verify the TypeScript SDK, the Autonomous AI Agent Verification Demo, the live Stellar Testnet v2 contract (`Bounty #1..#3`, 7 receipts, whole-chain integrity & reputation), and (if `cargo` is installed) all 16 Soroban unit tests:

```bash
./scripts/verify_submission.sh
```

## How to Run (Step-by-Step)

### 1. TypeScript SDK & Autonomous AI Agent Demo
```bash
cd sdk && npm install && npm test && cd ..
node examples/ai-agent-verifier/run.mjs
```
See [sdk/README.md](./sdk/README.md) and [examples/ai-agent-verifier/README.md](./examples/ai-agent-verifier/README.md) for API usage and agentic payment rail integration.

### 2. Run Contract Unit Tests & Clippy (16 tests, < 1s)
```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
```

### 3. Run the Web Demo Locally (Connects Live to v2 Testnet Contract)
```bash
cd web && npm ci && npm run dev
```
Or run the live Stellar Testnet RPC smoke test directly:
```bash
cd web && npm run smoke
```

### 4. Inspect or Run Fresh Transactions via CLI
```bash
./scripts/demo_testnet.sh inspect
# Or run fresh dual-scenario transactions:
./scripts/demo_testnet.sh fund
./scripts/demo_testnet.sh all
```

## Live v2 Testnet Proof (3 Scenarios · 11 Confirmed Transactions)

| Item | Value |
|---|---|
| OrbitReceipt v2 contract | `CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP` — [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP) · [Stellar Lab](https://lab.stellar.org/r/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP) |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| v2 WASM upload & deploy | [`1ab4a8ae…f942`](https://stellar.expert/explorer/testnet/tx/1ab4a8ae2be040748fcc542cdbba373b774460771f2f8a18a23618fb8df9f942) · [`dc59a808…f974`](https://stellar.expert/explorer/testnet/tx/dc59a808519aeb5c774188342b976f58e6df00d5aa1d1aaad068126afe95f974) |
| **Bounty #1 (Happy Path — Settled)** | 50 XLM escrow [`ab0457bb…f804`](https://stellar.expert/explorer/testnet/tx/ab0457bbbca996f2f7903692c3a3fe44ae0820964b2492541c8424db5d45f804) → TRAIN [`95b10929…b20f`](https://stellar.expert/explorer/testnet/tx/95b1092914c5172ee61e5368bb9d22910e8f29e4c488a5ee345c5f8eb86eb20f) → VERIFY #1 [`070d7d2a…b357`](https://stellar.expert/explorer/testnet/tx/070d7d2a90a23d2f8519dbb09b69cccab2679a874ec1ca109933da1ccfaab357) → VERIFY #2 + Settlement (45 XLM worker + 2.5 XLM × 2 verifiers) [`8538ae86…5576`](https://stellar.expert/explorer/testnet/tx/8538ae86dd6e5bca9f1a8b8a14bca51cdc42f1488f80dfb46b1d92aea1945576) |
| **Bounty #2 (Adversarial Reject → Reopen)** | 10 XLM escrow [`ea0a3843…5ab2`](https://stellar.expert/explorer/testnet/tx/ea0a3843b156ea70d8e89ca9ad969c445521db31e9a26f280cd2be4d9ffe5ab2) → Bad TRAIN [`626d52dc…0cf7`](https://stellar.expert/explorer/testnet/tx/626d52dcfb553f8ff8f8337572ec6f534dd66c63f8bbbba3cb9f6827c6890cf7) → Verifier1 Reject & Reopen [`74d3b589…a292`](https://stellar.expert/explorer/testnet/tx/74d3b5894e693215d0cd750938c5476d67d5bbf8a8071ec57bb4910857bba292) |
| **Bounty #3 (Cancel → Refund Receipt)** | 15 XLM escrow [`267a24a6…f4a2`](https://stellar.expert/explorer/testnet/tx/267a24a6f220dc526e838be5997dce3a36ca9a66d793196d910bff0594b0f4a2) → `cancel_bounty` (15 XLM returned + Refund Receipt #7) [`e8efd8c0…aa36`](https://stellar.expert/explorer/testnet/tx/e8efd8c01be721b7ee468abbdfea1b72f276d5db9aa4fc49b6819df6ccc1aa36) |

Full details and verifiable preimages: [DEPLOYMENT.md](./DEPLOYMENT.md).

![Dashboard](./docs/screenshots/01-dashboard.png)
![Receipt chain inspector](./docs/screenshots/02-explorer-receipts.png)
![Reputation leaderboard](./docs/screenshots/03-reputation.png)
![Actions (Freighter + CLI)](./docs/screenshots/04-actions.png)

## Architecture & State Machine

```mermaid
stateDiagram-v2
  [*] --> Open: create_bounty (escrow locked)
  Open --> Cancelled: cancel_bounty (0 submissions -> 100% refund + Refund receipt)
  Open --> Submitted: submit_result (TRAIN receipt + WorkerProfile)
  Submitted --> Submitted: verify (below quorum, VERIFY receipt + VerifierProfile)
  Submitted --> Settled: approvals >= quorum (atomic payout + Settlement receipt + profiles)
  Submitted --> Open: approvals + remaining < quorum (Rejected -> bounty reopens)
  Open --> Refunded: refund_expired after verify_deadline (100% refund + Refund receipt)
  Submitted --> Refunded: refund_expired after verify_deadline (100% refund + linked Refund receipt)
  Settled --> [*]
  Refunded --> [*]
  Cancelled --> [*]
```

## Repository Layout

| Path | Purpose |
|---|---|
| `contracts/orbit-receipt/src/lib.rs` | Soroban v2 smart contract (`soroban-sdk = "30"`, 18 exported functions, 33,116-byte optimized WASM) |
| `contracts/orbit-receipt/src/test.rs` | 16 comprehensive unit tests covering happy paths, adversarial cases, boundaries & reputation |
| `sdk/` | Reusable isomorphic TypeScript SDK (`@orbit-receipt/sdk`) with read/audit API, canonical SHA-256 hashing & invocation builders |
| `examples/ai-agent-verifier/` | Autonomous multi-agent compute verification demo (Requester + Worker + 2 Verifiers + live Testnet audit) |
| `web/` | Vite + React + TypeScript demo UI (live Testnet RPC, State Machine, Reputation, Freighter + CLI parity) |
| `web/scripts/smoke.mjs` | Live Soroban Testnet RPC smoke test |
| `scripts/verify_submission.sh` | One-command judge verification script (SDK + AI Agent Demo + Web smoke + Cargo tests, zero secrets) |
| `scripts/demo_testnet.sh` | Reproducible CLI demo for `inspect`, `lifecycle` (happy-path), `adversarial` (reject + cancel), and `all` |
| `.github/workflows/` | CI (Rust tests + web build CI (Rust tests + SDK & AI Agent demo + web build & live RPC smoke) live RPC smoke) and GitHub Pages deployment |

## License

MIT
