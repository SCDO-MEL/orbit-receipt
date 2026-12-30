import test from "node:test";
import assert from "node:assert/strict";
import {
  OrbitReceiptSDK,
  TESTNET_CONTRACT_ID,
  TESTNET_XLM_SAC_ID,
  BountyStatus,
  ReceiptKind,
  canonicalizeJson,
  hashJsonCanonical,
  sha256Hex,
  stroopsToXlm,
  xlmToStroops,
  buildCreateBountyParams,
  buildSubmitResultParams,
  buildVerifyParams,
  buildCancelBountyParams,
  buildRefundExpiredParams,
} from "../dist/index.js";

const SAMPLE_ADDR_1 = "GB3RZ2LMPP6MUCIANXY6NDKXTVD3FAEK7NQHIHBPSSB7RR2S5GAOJF27";
const SAMPLE_ADDR_2 = "GCQ5P7Q4R4O4M2N4P2Q4R4O4M2N4P2Q4R4O4M2N4P2Q4R4O4M2N47A3I";

test("sha256Hex matches standard NIST vector", async () => {
  const empty = await sha256Hex("");
  assert.equal(empty, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  const hello = await sha256Hex("orbit-receipt");
  assert.equal(hello.length, 64);
  assert.match(hello, /^[0-9a-f]{64}$/);
});

test("canonicalizeJson & hashJsonCanonical are order-independent for nested objects", async () => {
  const a = { z: 1, a: { d: true, c: [3, 2, 1], drop: undefined }, m: "ok" };
  const b = { m: "ok", a: { c: [3, 2, 1], d: true }, z: 1 };
  assert.equal(canonicalizeJson(a), canonicalizeJson(b));
  assert.equal(canonicalizeJson(a), '{"a":{"c":[3,2,1],"d":true},"m":"ok","z":1}');
  const ha = await hashJsonCanonical(a);
  const hb = await hashJsonCanonical(b);
  assert.equal(ha, hb);
});

test("stroopsToXlm and xlmToStroops round-trip cleanly", () => {
  assert.equal(xlmToStroops("50"), 500_000_000n);
  assert.equal(xlmToStroops("2.5"), 25_000_000n);
  assert.equal(xlmToStroops("0.0000001"), 1n);
  assert.equal(stroopsToXlm(500_000_000n), "50");
  assert.equal(stroopsToXlm(25_000_000n), "2.5");
  assert.equal(stroopsToXlm(1n), "0.0000001");
  assert.throws(() => xlmToStroops("-1"));
});

test("invocation builders encode ScVals and format stellar CLI commands", async () => {
  const h1 = await sha256Hex("spec-v2");
  const h2 = await sha256Hex("output-v2");
  const h3 = await sha256Hex("uri-v2");
  const h4 = await sha256Hex("metrics-v2");

  const create = buildCreateBountyParams({
    requester: SAMPLE_ADDR_1,
    token: TESTNET_XLM_SAC_ID,
    amountStroops: xlmToStroops("50"),
    taskSpecHash: h1,
    verifiers: [SAMPLE_ADDR_1],
    quorum: 1,
    verifierFeeBps: 500,
    submitDeadline: 1_900_000_000n,
    verifyDeadline: 1_900_003_600n,
  });
  assert.equal(create.method, "create_bounty");
  assert.equal(create.toScVals().length, 9);
  assert.match(create.cliCommand, /-- create_bounty/);
  assert.match(create.cliCommand, /--task-spec-hash/);

  const submit = buildSubmitResultParams({
    worker: SAMPLE_ADDR_1,
    bountyId: 1,
    outputHash: h2,
    artifactUriHash: h3,
    metricsHash: h4,
  });
  assert.equal(submit.method, "submit_result");
  assert.equal(submit.toScVals().length, 5);
  assert.match(submit.cliCommand, /-- submit_result/);

  const verify = buildVerifyParams({
    verifier: SAMPLE_ADDR_1,
    bountyId: 1,
    approved: true,
    proofHash: h2,
    notesHash: h4,
  });
  assert.equal(verify.method, "verify");
  assert.equal(verify.toScVals().length, 5);
  assert.match(verify.cliCommand, /--approved true/);

  const cancel = buildCancelBountyParams({ requester: SAMPLE_ADDR_1, bountyId: 3 });
  assert.equal(cancel.toScVals().length, 2);
  assert.match(cancel.cliCommand, /-- cancel_bounty/);

  const refund = buildRefundExpiredParams({ requester: SAMPLE_ADDR_1, bountyId: 2 });
  assert.equal(refund.toScVals().length, 2);
  assert.match(refund.cliCommand, /-- refund_expired/);

  assert.throws(() =>
    buildSubmitResultParams({
      worker: SAMPLE_ADDR_1,
      bountyId: 1,
      outputHash: "not-a-hash",
      artifactUriHash: h3,
      metricsHash: h4,
    })
  );
  // Keep SAMPLE_ADDR_2 referenced for lint cleanliness
  assert.equal(SAMPLE_ADDR_2.startsWith("G"), true);
});

test("live read-only Stellar Testnet v2 contract verification", async () => {
  const sdk = new OrbitReceiptSDK({ contractId: TESTNET_CONTRACT_ID });

  const health = await sdk.getNetworkHealth();
  assert.ok(health.latestLedger > 0, "expected positive latestLedger");

  const stats = await sdk.getStats();
  assert.ok(stats.bounties >= 3n, `expected >= 3 bounties, got ${stats.bounties}`);
  assert.ok(stats.settled >= 1n, "expected >= 1 settled bounty");
  assert.ok((stats.cancelled ?? 0n) >= 1n, "expected >= 1 cancelled bounty");
  assert.ok(stats.receipts >= 7n, "expected >= 7 receipts");

  const bounties = await sdk.listBounties(1, 20);
  assert.ok(bounties.length >= 3);
  assert.equal(bounties[0].status, BountyStatus.Settled);
  assert.equal(bounties[1].status, BountyStatus.Open);
  assert.equal(bounties[2].status, BountyStatus.Cancelled);

  // Verify whole-chain on-chain receipt integrity for all 3 scenarios
  for (const id of [1, 2, 3]) {
    const chain = await sdk.verifyBountyReceiptChain(id);
    assert.equal(chain.ok, true, `Bounty #${id} chain verification failed`);
    assert.equal(chain.mode, "v2");
    assert.ok(chain.count >= 1);
  }

  // Verify individual receipt digest & tamper detection
  const settlementReceipt = await sdk.getReceipt(4);
  assert.equal(settlementReceipt.kind, ReceiptKind.Settlement);
  const digest = await sdk.getReceiptDigest(4);
  assert.equal(await sdk.verifyReceiptIntegrity(4, digest), true);
  assert.equal(await sdk.verifyReceiptIntegrity(4, "0".repeat(64)), false);

  // Verify on-chain Worker & Verifier reputation profiles
  const sub1 = await sdk.getSubmission(1);
  const workerProfile = await sdk.getWorkerProfile(sub1.worker);
  assert.ok(workerProfile.settled_bounties >= 1n);
  assert.ok(workerProfile.total_earned > 0n);

  const verifierProfile = await sdk.getVerifierProfile(bounties[0].verifiers[0]);
  assert.ok(verifierProfile.total_votes >= 1n);
  assert.ok(verifierProfile.settled_agreements >= 1n);
  assert.ok(verifierProfile.total_earned > 0n);
});
