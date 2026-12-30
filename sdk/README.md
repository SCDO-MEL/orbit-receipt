# @orbit-receipt/sdk

Isomorphic TypeScript SDK for **OrbitReceipt v2** on Stellar Soroban — verifiable compute bounty escrow, immutable `TRAIN / VERIFY / Settlement / Refund` receipts, whole-chain on-chain integrity audits, and composable Worker & Verifier reputation profiles.

Works in **Node.js 20+** and **browsers** with zero private keys required for read-only verification.

## Install & Test

```bash
cd sdk
npm install
npm test
```

## Quick Start

```ts
import {
  OrbitReceiptSDK,
  hashJsonCanonical,
  stroopsToXlm,
  xlmToStroops,
} from "@orbit-receipt/sdk";

// Defaults to Stellar Testnet v2 contract:
// CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP
const sdk = new OrbitReceiptSDK();

// 1. Live protocol health & whole-chain receipt audit (zero secrets required)
const health = await sdk.getNetworkHealth();
const stats = await sdk.getStats();
const chain = await sdk.verifyBountyReceiptChain(1);
console.log({ ledger: health.latestLedger, bounties: stats.bounties, chain });

// 2. Deterministic canonical JSON hashing for multi-agent verification
const taskSpec = { dataset: "bench-v1", metric: "accuracy_bps", seed: 42 };
const taskSpecHash = await hashJsonCanonical(taskSpec);

// 3. Build Soroban contract invocations + copy-ready stellar CLI commands
const createCall = sdk.buildCreateBountyParams({
  requester: "G...",
  amountStroops: xlmToStroops("50"),
  taskSpecHash,
  verifiers: ["G_VERIFIER_1", "G_VERIFIER_2"],
  quorum: 2,
  verifierFeeBps: 500, // 5% split across approving verifiers
  submitDeadline: Math.floor(Date.now() / 1000) + 3600,
  verifyDeadline: Math.floor(Date.now() / 1000) + 7200,
});

console.log(createCall.cliCommand);

// 4. Inspect on-chain Worker & Verifier reputation
const b1 = await sdk.getBounty(1);
const sub1 = await sdk.getSubmission(b1.current_submission);
const workerRep = await sdk.getWorkerProfile(sub1.worker);
const verifierRep = await sdk.getVerifierProfile(b1.verifiers[0]);
console.log("Worker earned:", stroopsToXlm(workerRep.total_earned), "XLM");
console.log("Verifier agreements:", verifierRep.settled_agreements.toString());
```

## API Surface

- **Read & Audit**: `getNetworkHealth`, `getStats`, `listBounties`, `getBounty`, `getSubmission`, `listBountySubmissions`, `getReceipt`, `listBountyReceipts`, `getReceiptDigest`, `verifyReceiptIntegrity`, `verifyBountyReceiptChain`, `getWorkerProfile`, `getVerifierProfile`, `getVote`
- **Canonical Hashing**: `sha256Hex`, `canonicalizeJson`, `hashJsonCanonical`
- **Invocation Builders**: `buildCreateBountyParams`, `buildSubmitResultParams`, `buildVerifyParams`, `buildCancelBountyParams`, `buildRefundExpiredParams`, `formatStellarCliCommand`
- **Wallet / Agent Signing**: `prepareInvocation`, `submitSigned`
