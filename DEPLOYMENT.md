# OrbitReceipt v2 — Stellar Testnet Deployment & On-Chain Proof

Deployed on **2026-12-29 (AEDT)** for **Stellar Hacks: Full Orbit** (extended deadline: **2027-01-02 04:00 AEDT**).

## Contract & Asset Identifiers (Stellar Testnet)
- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`)
- **OrbitReceipt v2 Contract ID**: `CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP`
  - Stellar Expert: https://stellar.expert/explorer/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP
  - Stellar Lab: https://lab.stellar.org/r/testnet/contract/CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP
- **Native XLM SAC Address**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **WASM Artifact**: `target/wasm32v1-none/release/orbit_receipt.wasm` (33,116 bytes optimized, 18 exported functions)
- **WASM SHA-256**: `7ed1636dccf683d2275b28f144e5c6096a3daf8af165832e9361d0d3b18804c0`
- *Previous v1 Testnet Contract (archived)*: `CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET`

## Public Testnet Demo Accounts (No Private Keys Stored Here)
| Role | Public Address |
|---|---|
| Deployer | `GB3RZ2LMPP6MUCIANXY6NDKXTVD3FAEK7NQHIHBPSSB7RR2S5GAOJF27` |
| Requester | `GARIPX3KQT57P7Z26LY6GHM62LPKUQ6WDRGWD374UIBOY4GTUMA3WNFZ` |
| Worker (`TRAIN`) | `GCVTVLOEUP4GBOED64TYXOFGSGXZCY4YR3OJCP2YXMLB7MIR6QZYNU6W` |
| Independent Verifier #1 (`VERIFY`) | `GDNHAWSXXTQ4PSMTUQRFUXC6AHYVLTNKWSNNDEYLXCQVOYAFKNTRIQL3` |
| Independent Verifier #2 (`VERIFY`) | `GDDJLN5QRRPTXV2UN3UNCCTJHSJXWDPCS5XMQE6WQ3BOO6ST6IKFU7HT` |

## Real End-to-End Testnet Transactions (v2)
| Scenario / Step | Action | Transaction Hash | Explorer Link |
|---|---|---|---|
| Deploy 0a | Upload v2 WASM | `1ab4a8ae2be040748fcc542cdbba373b774460771f2f8a18a23618fb8df9f942` | https://stellar.expert/explorer/testnet/tx/1ab4a8ae2be040748fcc542cdbba373b774460771f2f8a18a23618fb8df9f942 |
| Deploy 0b | Deploy v2 Contract | `dc59a808519aeb5c774188342b976f58e6df00d5aa1d1aaad068126afe95f974` | https://stellar.expert/explorer/testnet/tx/dc59a808519aeb5c774188342b976f58e6df00d5aa1d1aaad068126afe95f974 |
| Bounty #1 · 1 | `create_bounty` (50 XLM, 2-of-2, 10% fee) | `ab0457bbbca996f2f7903692c3a3fe44ae0820964b2492541c8424db5d45f804` | https://stellar.expert/explorer/testnet/tx/ab0457bbbca996f2f7903692c3a3fe44ae0820964b2492541c8424db5d45f804 |
| Bounty #1 · 2 | `submit_result` (TRAIN → Receipt #1) | `95b1092914c5172ee61e5368bb9d22910e8f29e4c488a5ee345c5f8eb86eb20f` | https://stellar.expert/explorer/testnet/tx/95b1092914c5172ee61e5368bb9d22910e8f29e4c488a5ee345c5f8eb86eb20f |
| Bounty #1 · 3 | `verify` #1 Approve (VERIFY → Receipt #2) | `070d7d2a90a23d2f8519dbb09b69cccab2679a874ec1ca109933da1ccfaab357` | https://stellar.expert/explorer/testnet/tx/070d7d2a90a23d2f8519dbb09b69cccab2679a874ec1ca109933da1ccfaab357 |
| Bounty #1 · 4 | `verify` #2 Approve → **Settled** (45 XLM worker + 2.5 XLM × 2 verifiers + Settlement Receipt #4) | `8538ae86dd6e5bca9f1a8b8a14bca51cdc42f1488f80dfb46b1d92aea1945576` | https://stellar.expert/explorer/testnet/tx/8538ae86dd6e5bca9f1a8b8a14bca51cdc42f1488f80dfb46b1d92aea1945576 |
| Bounty #2 · 1 | `create_bounty` (10 XLM, 2-of-2, adversarial reject path) | `ea0a3843b156ea70d8e89ca9ad969c445521db31e9a26f280cd2be4d9ffe5ab2` | https://stellar.expert/explorer/testnet/tx/ea0a3843b156ea70d8e89ca9ad969c445521db31e9a26f280cd2be4d9ffe5ab2 |
| Bounty #2 · 2 | `submit_result` (corrupted output → Receipt #5) | `626d52dcfb553f8ff8f8337572ec6f534dd66c63f8bbbba3cb9f6827c6890cf7` | https://stellar.expert/explorer/testnet/tx/626d52dcfb553f8ff8f8337572ec6f534dd66c63f8bbbba3cb9f6827c6890cf7 |
| Bounty #2 · 3 | `verify` Reject (Receipt #6 → `SubmissionRejected` → Bounty reopens to `Open`) | `74d3b5894e693215d0cd750938c5476d67d5bbf8a8071ec57bb4910857bba292` | https://stellar.expert/explorer/testnet/tx/74d3b5894e693215d0cd750938c5476d67d5bbf8a8071ec57bb4910857bba292 |
| Bounty #3 · 1 | `create_bounty` (15 XLM, cancel safety path) | `267a24a6f220dc526e838be5997dce3a36ca9a66d793196d910bff0594b0f4a2` | https://stellar.expert/explorer/testnet/tx/267a24a6f220dc526e838be5997dce3a36ca9a66d793196d910bff0594b0f4a2 |
| Bounty #3 · 2 | `cancel_bounty` → **Cancelled** (15 XLM returned + Refund Receipt #7) | `e8efd8c01be721b7ee468abbdfea1b72f276d5db9aa4fc49b6819df6ccc1aa36` | https://stellar.expert/explorer/testnet/tx/e8efd8c01be721b7ee468abbdfea1b72f276d5db9aa4fc49b6819df6ccc1aa36 |

## Verifiable Off-Chain Preimages (For In-Browser SHA-256 Cross-Checker)
- Bounty #1 `task_spec_hash`: `orbit-v2-task:fine-tune-qwen3-eval-v1`
- Bounty #1 `output_hash`: `orbit-v2-output:weights-epoch3-sha256`
- Bounty #1 `metrics_hash`: `{"val_loss":1.18,"accuracy":0.942}`
