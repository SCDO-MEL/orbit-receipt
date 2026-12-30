#!/usr/bin/env node
// OrbitReceipt v2 — Autonomous Multi-Agent Verifiable Compute Demo
// Demonstrates Requester Agent + Worker Agent + 2 Independent Verifier Agents
// integrating with OrbitReceipt on Stellar Soroban (x402 / MPP agentic payment rails),
// followed by a live read-only cross-check against Stellar Testnet contract v2.
//
// Zero private keys required! Run: node examples/ai-agent-verifier/run.mjs

import assert from "node:assert/strict";
import {
  OrbitReceiptSDK,
  TESTNET_CONTRACT_ID,
  BOUNTY_STATUS_NAMES,
  RECEIPT_KIND_NAMES,
  BountyStatus,
  hashJsonCanonical,
  sha256Hex,
  stroopsToXlm,
  xlmToStroops,
} from "../../sdk/dist/index.js";

// Deterministic fixed-point compute benchmark (integer math => bit-for-bit identical across CPUs/OSes).
// Task: evaluate a quantized linear risk-scoring model over a 12-item Stellar transaction dataset.
const BENCHMARK_TASK_SPEC = {
  protocol: "orbit-receipt/agent-eval/v1",
  model_id: "stellar-risk-linear-q16-v1",
  weights: { amount_score: 3, velocity_score: 5, new_account_flag: 4, bias: -24 },
  threshold: 0,
  dataset: [
    { id: "tx-01", amount_score: 2, velocity_score: 1, new_account_flag: 0, label: 0 },
    { id: "tx-02", amount_score: 8, velocity_score: 4, new_account_flag: 1, label: 1 },
    { id: "tx-03", amount_score: 1, velocity_score: 2, new_account_flag: 0, label: 0 },
    { id: "tx-04", amount_score: 6, velocity_score: 5, new_account_flag: 1, label: 1 },
    { id: "tx-05", amount_score: 4, velocity_score: 2, new_account_flag: 1, label: 1 },
    { id: "tx-06", amount_score: 9, velocity_score: 3, new_account_flag: 0, label: 1 },
    { id: "tx-07", amount_score: 3, velocity_score: 1, new_account_flag: 1, label: 1 },
    { id: "tx-08", amount_score: 7, velocity_score: 4, new_account_flag: 0, label: 1 },
    { id: "tx-09", amount_score: 2, velocity_score: 3, new_account_flag: 0, label: 0 },
    { id: "tx-10", amount_score: 5, velocity_score: 4, new_account_flag: 1, label: 1 },
    { id: "tx-11", amount_score: 1, velocity_score: 1, new_account_flag: 0, label: 0 },
    { id: "tx-12", amount_score: 8, velocity_score: 5, new_account_flag: 1, label: 1 },
  ],
};

function runDeterministicEvaluation(taskSpec) {
  const { weights, threshold, dataset } = taskSpec;
  const predictions = dataset.map((row) => {
    const logit =
      row.amount_score * weights.amount_score +
      row.velocity_score * weights.velocity_score +
      row.new_account_flag * weights.new_account_flag +
      weights.bias;
    const pred = logit >= threshold ? 1 : 0;
    return { id: row.id, logit, pred, label: row.label, correct: pred === row.label };
  });

  const total = predictions.length;
  const correct = predictions.filter((p) => p.correct).length;
  const tp = predictions.filter((p) => p.pred === 1 && p.label === 1).length;
  const fp = predictions.filter((p) => p.pred === 1 && p.label === 0).length;
  const fn = predictions.filter((p) => p.pred === 0 && p.label === 1).length;

  const accuracy_bps = Math.floor((correct * 10_000) / total);
  const precision_bps = tp + fp === 0 ? 0 : Math.floor((tp * 10_000) / (tp + fp));
  const recall_bps = tp + fn === 0 ? 0 : Math.floor((tp * 10_000) / (tp + fn));

  return {
    outputArtifact: {
      model_id: taskSpec.model_id,
      predictions,
    },
    metrics: {
      total,
      correct,
      tp,
      fp,
      fn,
      accuracy_bps,
      precision_bps,
      recall_bps,
    },
  };
}

function shortHash(h) {
  return `${h.slice(0, 12)}...${h.slice(-8)}`;
}

function shortAddr(a) {
  return `${a.slice(0, 6)}...${a.slice(-6)}`;
}

async function main() {
  const sdk = new OrbitReceiptSDK({ contractId: TESTNET_CONTRACT_ID });

  // Fetch live Testnet Bounty #1 participant addresses so all built invocations use real Stellar G-addresses
  const [health, stats, b1] = await Promise.all([
    sdk.getNetworkHealth(),
    sdk.getStats(),
    sdk.getBounty(1),
  ]);
  const sub1 = await sdk.getSubmission(b1.current_submission);

  const REQUESTER_AGENT = b1.requester;
  const WORKER_AGENT = sub1.worker;
  const VERIFIER_AGENT_1 = b1.verifiers[0];
  const VERIFIER_AGENT_2 = b1.verifiers[1] ?? b1.verifiers[0];

  console.log("========================================================================");
  console.log(" OrbitReceipt v2 — Autonomous AI Agent Verification Demo");
  console.log(" Stellar Testnet Contract:", TESTNET_CONTRACT_ID);
  console.log(` Live RPC Ledger: #${health.latestLedger} (${health.latencyMs} ms)`);
  console.log("========================================================================");

  // ------------------------------------------------------------------
  // 1. AI Requester Agent posts canonical compute task spec
  // ------------------------------------------------------------------
  const taskSpecHash = await hashJsonCanonical(BENCHMARK_TASK_SPEC);
  const nowSec = Math.floor(Date.now() / 1000);
  const createCall = sdk.buildCreateBountyParams({
    requester: REQUESTER_AGENT,
    amountStroops: xlmToStroops("50"),
    taskSpecHash,
    verifiers: [VERIFIER_AGENT_1, VERIFIER_AGENT_2],
    quorum: 2,
    verifierFeeBps: 500, // 5% per-bounty fee split across approving verifiers (2.5 XLM each)
    submitDeadline: nowSec + 3600,
    verifyDeadline: nowSec + 7200,
  });

  console.log("\n[1] AI Requester Agent — Task Commitment & Escrow Spec");
  console.log("    Requester:      ", shortAddr(REQUESTER_AGENT));
  console.log("    Escrow:          50 XLM (quorum 2-of-2, verifier fee 500 bps)");
  console.log("    task_spec_hash: ", shortHash(taskSpecHash));
  console.log("    ScVal args:     ", createCall.toScVals().length, "encoded (ready for Soroban/x402 rail)");

  // ------------------------------------------------------------------
  // 2. Scenario A — Honest Worker -> 2 Independent Verifiers Approve -> Settlement
  // ------------------------------------------------------------------
  console.log("\n[2] Scenario A — Honest Compute Worker -> Quorum Approve -> Atomic Settlement");
  const honestRun = runDeterministicEvaluation(BENCHMARK_TASK_SPEC);
  const honestOutputHash = await hashJsonCanonical(honestRun.outputArtifact);
  const honestUriHash = await sha256Hex("ipfs://bafybeiorbitreceiptdemoartifactv2honest");
  const honestMetricsHash = await hashJsonCanonical(honestRun.metrics);

  const honestSubmit = sdk.buildSubmitResultParams({
    worker: WORKER_AGENT,
    bountyId: 1,
    outputHash: honestOutputHash,
    artifactUriHash: honestUriHash,
    metricsHash: honestMetricsHash,
  });
  assert.equal(honestSubmit.toScVals().length, 5);
  console.log(`    Worker executed benchmark: ${honestRun.metrics.correct}/${honestRun.metrics.total} correct (accuracy ${honestRun.metrics.accuracy_bps / 100}%)`);
  console.log("    TRAIN output_hash: ", shortHash(honestOutputHash));
  console.log("    TRAIN metrics_hash:", shortHash(honestMetricsHash));

  const verifierDecisionsA = [];
  for (const [idx, verifierAddr] of [VERIFIER_AGENT_1, VERIFIER_AGENT_2].entries()) {
    const replay = runDeterministicEvaluation(BENCHMARK_TASK_SPEC);
    const replayOutputHash = await hashJsonCanonical(replay.outputArtifact);
    const replayMetricsHash = await hashJsonCanonical(replay.metrics);
    const approved = replayOutputHash === honestOutputHash && replayMetricsHash === honestMetricsHash;
    assert.equal(approved, true, `Verifier #${idx + 1} expected exact match`);

    const proofHash = await hashJsonCanonical({
      verifier: verifierAddr,
      replay_output_hash: replayOutputHash,
      replay_metrics_hash: replayMetricsHash,
      match: approved,
    });
    const notesHash = await sha256Hex(`verifier-${idx + 1}:deterministic-match-ok`);
    const verifyCall = sdk.buildVerifyParams({
      verifier: verifierAddr,
      bountyId: 1,
      approved,
      proofHash,
      notesHash,
    });
    assert.equal(verifyCall.toScVals().length, 5);
    verifierDecisionsA.push({ verifier: verifierAddr, approved, proofHash });
    console.log(`    Verifier Agent #${idx + 1} (${shortAddr(verifierAddr)}): REPLAY MATCHED -> APPROVE (proof ${shortHash(proofHash)})`);
  }

  const approvalsA = verifierDecisionsA.filter((d) => d.approved).length;
  assert.equal(approvalsA, 2);
  console.log("    => Quorum 2/2 reached! Escrow settles atomically: 45 XLM Worker + 2.5 XLM x 2 Verifiers + Settlement Receipt.");

  // ------------------------------------------------------------------
  // 3. Scenario B — Tampered Worker Metrics -> Automatic Verifier Reject -> Escrow Protected
  // ------------------------------------------------------------------
  console.log("\n[3] Scenario B — Tampered Worker Metrics -> Automatic Verifier Reject -> Escrow Protected");
  const tamperedMetrics = {
    ...honestRun.metrics,
    correct: 12,
    accuracy_bps: 10000, // Worker lies and claims 100% accuracy!
  };
  const tamperedMetricsHash = await hashJsonCanonical(tamperedMetrics);
  assert.notEqual(tamperedMetricsHash, honestMetricsHash);
  console.log("    Malicious Worker claims accuracy: 100% (tampered metrics_hash:", shortHash(tamperedMetricsHash) + ")");

  const v1ReplayB = runDeterministicEvaluation(BENCHMARK_TASK_SPEC);
  const v1MetricsHashB = await hashJsonCanonical(v1ReplayB.metrics);
  const approvedB = v1MetricsHashB === tamperedMetricsHash;
  assert.equal(approvedB, false, "Verifier MUST reject tampered metrics");

  const rejectProofHash = await hashJsonCanonical({
    verifier: VERIFIER_AGENT_1,
    claimed_metrics_hash: tamperedMetricsHash,
    recomputed_metrics_hash: v1MetricsHashB,
    mismatch: true,
  });
  const rejectNotesHash = await sha256Hex("reject:metrics-hash-mismatch-inflated-accuracy");
  const rejectCall = sdk.buildVerifyParams({
    verifier: VERIFIER_AGENT_1,
    bountyId: 2,
    approved: false,
    proofHash: rejectProofHash,
    notesHash: rejectNotesHash,
  });
  assert.equal(rejectCall.toScVals().length, 5);
  console.log(`    Verifier Agent #1 (${shortAddr(VERIFIER_AGENT_1)}): MISMATCH DETECTED -> REJECT (proof ${shortHash(rejectProofHash)})`);
  console.log("    => Quorum 2-of-2 now unreachable! Submission marked Rejected, Bounty reopens, Escrow 100% protected.");

  // ------------------------------------------------------------------
  // 4. Live On-Chain Stellar Testnet Cross-Check (Zero Private Keys)
  // ------------------------------------------------------------------
  console.log("\n[4] Live On-Chain Stellar Testnet Audit (CCDQPQVMJHE7...73DT6DP)");
  console.log(
    `    Protocol Stats: bounties=${stats.bounties}, submissions=${stats.submissions}, receipts=${stats.receipts}, settled=${stats.settled}, cancelled=${stats.cancelled ?? 0n}, escrowed=${stroopsToXlm(stats.total_escrowed)} XLM, paid=${stroopsToXlm(stats.total_paid_out)} XLM, refunded=${stroopsToXlm(stats.total_refunded)} XLM`
  );

  const bounties = await sdk.listBounties(1, 20);
  assert.ok(bounties.length >= 3, "Expected >= 3 live Testnet bounties");

  for (const b of bounties.slice(0, 3)) {
    const [chain, receipts] = await Promise.all([
      sdk.verifyBountyReceiptChain(b.id),
      sdk.listBountyReceipts(b.id),
    ]);
    assert.equal(chain.ok, true, `Live Bounty #${b.id} receipt chain must verify true`);
    const kinds = receipts.map((r) => `#${r.receipt_id}:${RECEIPT_KIND_NAMES[r.kind]}`).join(" -> ");
    console.log(
      `    Bounty #${b.id} [${BOUNTY_STATUS_NAMES[b.status].padEnd(9)}] ${stroopsToXlm(b.amount).padStart(4)} XLM | chain_ok=${chain.ok} (${chain.mode}) | receipts: ${kinds}`
    );
  }

  assert.equal(bounties[0].status, BountyStatus.Settled);
  assert.equal(bounties[1].status, BountyStatus.Open);
  assert.equal(bounties[2].status, BountyStatus.Cancelled);

  const [workerProfile, v1Profile, v2Profile] = await Promise.all([
    sdk.getWorkerProfile(WORKER_AGENT),
    sdk.getVerifierProfile(VERIFIER_AGENT_1),
    sdk.getVerifierProfile(VERIFIER_AGENT_2),
  ]);

  console.log("\n    On-Chain Reputation Profiles (Live Testnet):");
  console.log(
    `    Worker   ${shortAddr(WORKER_AGENT)}: submissions=${workerProfile.submissions}, settled=${workerProfile.settled_bounties}, rejected=${workerProfile.rejected_submissions}, earned=${stroopsToXlm(workerProfile.total_earned)} XLM`
  );
  console.log(
    `    Verifier1 ${shortAddr(VERIFIER_AGENT_1)}: votes=${v1Profile.total_votes} (approve=${v1Profile.approvals}, reject=${v1Profile.rejections}), settled_agreements=${v1Profile.settled_agreements}, earned=${stroopsToXlm(v1Profile.total_earned)} XLM`
  );
  console.log(
    `    Verifier2 ${shortAddr(VERIFIER_AGENT_2)}: votes=${v2Profile.total_votes} (approve=${v2Profile.approvals}, reject=${v2Profile.rejections}), settled_agreements=${v2Profile.settled_agreements}, earned=${stroopsToXlm(v2Profile.total_earned)} XLM`
  );

  assert.ok(workerProfile.settled_bounties >= 1n);
  assert.ok(v1Profile.settled_agreements >= 1n);

  console.log("\n[PASS] Autonomous AI Agent Verification Demo + Live Testnet Cross-Check succeeded!");
}

main().catch((err) => {
  console.error("[FAIL] AI Agent Verification Demo failed:", err);
  process.exit(1);
});
