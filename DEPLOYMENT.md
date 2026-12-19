# OrbitReceipt — Stellar Testnet Deployment & On-Chain Proof

Deployed on **2026-12-19 (AEDT)** for **Stellar Hacks: Full Orbit**.

## Contract & Asset Identifiers (Stellar Testnet)
- **Network**: Stellar Testnet (`Test SDF Network ; September 2015`)
- **OrbitReceipt Contract ID**: `CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET`
  - Stellar Expert: https://stellar.expert/explorer/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET
  - Stellar Lab: https://lab.stellar.org/r/testnet/contract/CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET
- **Native XLM SAC Address**: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **WASM Artifact**: `target/wasm32v1-none/release/orbit_receipt.wasm` (26,636 bytes)
- **WASM SHA-256**: `f04555701ba18c3931cd164819ed3d80d5e2c67599efb62b7aaca29721a508a5`

## Public Testnet Demo Accounts (No Private Keys Stored Here)
| Role | Public Address |
|---|---|
| Deployer | `GB3RZ2LMPP6MUCIANXY6NDKXTVD3FAEK7NQHIHBPSSB7RR2S5GAOJF27` |
| Requester | `GARIPX3KQT57P7Z26LY6GHM62LPKUQ6WDRGWD374UIBOY4GTUMA3WNFZ` |
| Worker (`TRAIN`) | `GCVTVLOEUP4GBOED64TYXOFGSGXZCY4YR3OJCP2YXMLB7MIR6QZYNU6W` |
| Independent Verifier #1 (`VERIFY`) | `GDNHAWSXXTQ4PSMTUQRFUXC6AHYVLTNKWSNNDEYLXCQVOYAFKNTRIQL3` |
| Independent Verifier #2 (`VERIFY`) | `GDDJLN5QRRPTXV2UN3UNCCTJHSJXWDPCS5XMQE6WQ3BOO6ST6IKFU7HT` |

## Real End-to-End Testnet Transactions
| Step | Action | Transaction Hash | Explorer Link |
|---|---|---|---|
| 0a | Upload WASM | `ba71f1acda5f366a09ae42f313da2e7d44af2c9af8a63f227dbb17c5449827d0` | https://stellar.expert/explorer/testnet/tx/ba71f1acda5f366a09ae42f313da2e7d44af2c9af8a63f227dbb17c5449827d0 |
| 0b | Deploy Contract | `1880ebc44b5646b3537bc4aeca5fa1a994bb5b4d3480ef9eb06d950dba247c90` | https://stellar.expert/explorer/testnet/tx/1880ebc44b5646b3537bc4aeca5fa1a994bb5b4d3480ef9eb06d950dba247c90 |
| 1 | `create_bounty` (50 XLM escrow, 2-of-2 quorum, 10% verifier fee) | `10954300663729f0e8dcc11fb1be11ddf6925f7fe32425b11b612e0171bdbb43` | https://stellar.expert/explorer/testnet/tx/10954300663729f0e8dcc11fb1be11ddf6925f7fe32425b11b612e0171bdbb43 |
| 2 | `submit_result` (Worker `TRAIN` commitment -> Receipt #1) | `734350703b3f5d6640697fe1e1daf23a299682b686eec9a5dffe657f0ac07f16` | https://stellar.expert/explorer/testnet/tx/734350703b3f5d6640697fe1e1daf23a299682b686eec9a5dffe657f0ac07f16 |
| 3 | `verify` #1 (Verifier 1 approves -> Receipt #2) | `52b9032d896652c4f63ed4d7b28436ee081fa3f310b52335c690f27a67025323` | https://stellar.expert/explorer/testnet/tx/52b9032d896652c4f63ed4d7b28436ee081fa3f310b52335c690f27a67025323 |
| 4 | `verify` #2 (Verifier 2 approves -> Receipt #3 + Settlement Receipt #4: 45 XLM worker, 2.5 XLM each verifier) | `9ca64a90ae3e2cc8695c8b6c84b384fcb572bb02a17c592bddc757a5fd71dbd7` | https://stellar.expert/explorer/testnet/tx/9ca64a90ae3e2cc8695c8b6c84b384fcb572bb02a17c592bddc757a5fd71dbd7 |

## On-Chain Receipt Integrity Verification (`verify_receipt_integrity`)
All 4 receipts on Bounty #1 verified `true` on-chain:
- **Receipt #1 (`Train`)**: `true` — digest `4a1d11397dc0c29264bcebb5f3b240c86bec2a519967294a6cd6dfd3c9b1c337`
- **Receipt #2 (`Verify`, Verifier #1)**: `true` — digest `772126d1ff29c532ed39e1b9bba9b98e627203bfd0c594e61736c08cb69f0a19`
- **Receipt #3 (`Verify`, Verifier #2)**: `true` — digest `27171db57156a9e5d281989e54e88fe4fb30c8817062f3532b6d3b2d39c4e460`
- **Receipt #4 (`Settlement`, composite)**: `true` — digest `2471fa2d2bd468433d87f448e9426083b86586b11e6c896e6c8672f2a575bb03`

## Judge Verification Commands (Read-Only, No Keys Needed Beyond Any Testnet Source)
```bash
stellar contract invoke \
  --id CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET \
  --network testnet --send=no --source <any-testnet-account> \
  -- get_bounty --bounty_id 1

stellar contract invoke \
  --id CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET \
  --network testnet --send=no --source <any-testnet-account> \
  -- verify_receipt_integrity --receipt_id 4
```
