// Live Stellar Testnet RPC smoke test for OrbitReceipt v2.
// Runs in CI and locally without any wallet or private key.
import { OrbitClient, RPC_URL, CONTRACT_ID, stroopsToXlm } from "../src/orbit.ts";

const c = new OrbitClient(RPC_URL, CONTRACT_ID);
const j = (x) => JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? String(v) : v));

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) {
    console.log("PASS", name + (detail ? " -> " + detail : ""));
  } else {
    console.error("FAIL", name + (detail ? " -> " + detail : ""));
    failures++;
  }
}

console.log("RPC:", RPC_URL, "Contract:", CONTRACT_ID);

const health = await c.getNetworkHealth();
check("RPC getLatestLedger healthy", health.latestLedger > 0, "ledger #" + health.latestLedger + " (" + health.latencyMs + "ms)");

const st = await c.getStats();
console.log("get_stats:", j(st));
check("get_stats decoded (v2)", st.bounties >= 3n && st.settled >= 1n && (st.cancelled ?? 0n) >= 1n && st.receipts >= 7n);

const list = await c.listBounties(1, 20);
check("list_bounties returns >= 3 bounties", list.length >= 3, "count=" + list.length);

// Bounty #1: Settled 50 XLM, 2-of-2
const b1 = await c.getBounty(1);
check("bounty #1 status Settled(2)", Number(b1.status) === 2, String(b1.status));
check("bounty #1 amount 50 XLM", b1.amount === 500000000n, stroopsToXlm(b1.amount) + " XLM");
check("bounty #1 paid_to_worker 45 XLM", b1.paid_to_worker === 450000000n);
check("bounty #1 paid_to_verifiers 5 XLM", b1.paid_to_verifiers === 50000000n);

const rs1 = await c.listBountyReceipts(1);
check("bounty #1 has 4 receipts (Train,Verify,Verify,Settlement)", j(rs1.map((r) => Number(r.kind))) === "[0,1,1,2]");

const chain1 = await c.verifyBountyReceiptChain(1);
check("verify_bounty_receipt_chain(1) v2 true", chain1.ok === true && chain1.mode === "v2", j(chain1));

// Bounty #2: Adversarial Reject -> Reopened (Open)
const b2 = await c.getBounty(2);
check("bounty #2 reopened to Open(0) after reject", Number(b2.status) === 0, String(b2.status));
const chain2 = await c.verifyBountyReceiptChain(2);
check("verify_bounty_receipt_chain(2) v2 true", chain2.ok === true && chain2.mode === "v2", j(chain2));

// Bounty #3: Cancelled -> Refund receipt (#7)
const b3 = await c.getBounty(3);
check("bounty #3 status Cancelled(4) with refund_receipt", Number(b3.status) === 4 && (b3.refund_receipt ?? 0n) > 0n);
const r7 = await c.getReceipt(b3.refund_receipt);
check("bounty #3 refund receipt is ReceiptKind::Refund(3)", Number(r7.kind) === 3);
const d7 = await c.getReceiptDigest(r7.receipt_id);
check("refund receipt integrity (valid digest)", await c.verifyReceiptIntegrity(r7.receipt_id, d7) === true);
check("refund receipt tamper detection (bad digest)", await c.verifyReceiptIntegrity(r7.receipt_id, "ff".repeat(32)) === false);
const chain3 = await c.verifyBountyReceiptChain(3);
check("verify_bounty_receipt_chain(3) v2 true", chain3.ok === true && chain3.mode === "v2", j(chain3));

// On-chain v2 Reputation profiles
const wp = await c.getWorkerProfile("GCVTVLOEUP4GBOED64TYXOFGSGXZCY4YR3OJCP2YXMLB7MIR6QZYNU6W");
check("get_worker_profile returns v2 profile", wp !== null && wp.settled_bounties >= 1n && wp.rejected_submissions >= 1n, j(wp));

const vp1 = await c.getVerifierProfile("GDNHAWSXXTQ4PSMTUQRFUXC6AHYVLTNKWSNNDEYLXCQVOYAFKNTRIQL3");
check("get_verifier_profile(V1) returns v2 profile", vp1 !== null && vp1.approvals >= 1n && vp1.rejections >= 1n, j(vp1));

check("unknown receipt returns false", await c.verifyReceiptIntegrity(999999, null) === false);

console.log(failures === 0 ? "\nALL V2 SMOKE CHECKS PASSED" : "\n" + failures + " SMOKE CHECKS FAILED");
process.exit(failures === 0 ? 0 : 1);
