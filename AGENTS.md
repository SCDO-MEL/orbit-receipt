# Agent Instructions — OrbitReceipt (Stellar Soroban)

This repository contains the **OrbitReceipt v2** verifiable compute bounty escrow protocol on Stellar Soroban, along with its TypeScript SDK, autonomous AI agent verification demo, and live web UI.

## Layout

- `Cargo.toml` — Rust workspace root (`soroban-sdk = "30"`)
- `contracts/orbit-receipt/src/lib.rs` — Soroban smart contract (`#![no_std]`, 18 exported functions)
- `contracts/orbit-receipt/src/test.rs` — 16 host-side unit tests
- `sdk/` — `@orbit-receipt/sdk` isomorphic TypeScript SDK (read/audit API, canonical SHA-256 hashing, invocation & CLI builders)
- `examples/ai-agent-verifier/` — Autonomous multi-agent verification demo (honest settlement, tampered metrics rejection, live Testnet cross-check)
- `web/` — Vite + React + TypeScript demo UI + live RPC smoke test (`web/scripts/smoke.mjs`)
- `scripts/verify_submission.sh` — One-command judge verification script (zero secrets required)
- `scripts/demo_testnet.sh` — End-to-end Stellar Testnet CLI runner

## Live Testnet Deployment (v2)

- **Contract ID**: `CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP`
- **Network**: Stellar Testnet (`https://soroban-testnet.stellar.org`)
- **Native XLM SAC**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

## Build & Verify

One-command full verification (SDK + AI Agent Demo + Web Smoke + Cargo tests):

```sh
./scripts/verify_submission.sh
```

Individual components:

```sh
# Smart contract tests, lint, and WASM build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
stellar contract build

# TypeScript SDK & AI Agent demo
cd sdk && npm install && npm test && cd ..
node examples/ai-agent-verifier/run.mjs

# Web build & live Testnet RPC smoke test
cd web && npm ci && npm run build && npm run smoke
```

Do not substitute `stellar contract build` with `cargo build --target wasm32v1-none`; `stellar contract build` applies the flags and metadata Stellar expects.

## Further Reading

- https://developers.stellar.org/docs/build/smart-contracts/overview
- https://github.com/stellar/soroban-examples
