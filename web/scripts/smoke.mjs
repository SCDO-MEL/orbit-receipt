// Live Soroban Testnet RPC smoke test for the frontend client module (src/orbit.ts).
// Read-only: simulates calls only; never signs or submits transactions.
import { OrbitClient, CONTRACT_ID, RPC_URL, stroopsToXlm } from "../src/orbit.ts";

const c = new OrbitClient();
let failures = 0;
const check = (name, cond, detail) => {
  console.log((cond ? "PASS " : "FAIL ") + name + (detail !== undefined ? " -> " + detail : ""));
  if (!cond) failures++;
};
const j = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

console.log("RPC:", RPC_URL, "Contract:", CONTRACT_ID);

const stats = await c.getStats();
console.log("get_stats:", j(stats));
check("get_stats decoded", stats.bounties >= 1n && stats.receipts >= 4n);

const b = await c.getBounty(1);
console.log("get_bounty(1):", j(b));
check("bounty #1 id", b.id === 1n);
check("bounty #1 status decoded as Settled(2)", Number(b.status) === 2, String(b.status));
check("bounty #1 amount 50 XLM", b.amount === 500000000n, stroopsToXlm(b.amount) + " XLM");
check("bounty #1 paid_to_worker 45 XLM", b.paid_to_worker === 450000000n);
check("bounty #1 paid_to_verifiers 5 XLM", b.paid_to_verifiers === 50000000n);
check("bounty #1 verifiers decoded as addresses", b.verifiers.length === 2 && b.verifiers.every((v) => v.startsWith("G")));
check("bounty #1 hashes are 64-hex", /^[0-9a-f]{64}$/.test(b.task_spec_hash));

const subs = await c.listBountySubmissions(1);
const s1 = await c.getSubmission(1);
console.log("get_submission(1):", j(s1));
check("submission #1 Approved(1)", subs.length >= 1 && Number(s1.status) === 1, String(s1.status));

const rs = await c.listBountyReceipts(1);
console.log("list_bounty_receipts(1): count =", rs.length);
check("receipt list has 4 receipts", rs.length === 4);
const kinds = rs.map((r) => Number(r.kind));
check("receipt kinds Train,Verify,Verify,Settlement", j(kinds) === "[0,1,1,2]", j(kinds));

for (const id of [1, 2, 3, 4]) {
  const r = await c.getReceipt(id);
  const d = await c.getReceiptDigest(id);
  const ok = await c.verifyReceiptIntegrity(id, null);
  const okWithDigest = await c.verifyReceiptIntegrity(id, d);
  const badDigest = await c.verifyReceiptIntegrity(id, "ff".repeat(32));
  console.log("receipt #" + id + ":", j(r));
  check("receipt #" + id + " kind", Number(r.kind) === kinds[id - 1], "kind=" + r.kind);
  check("receipt #" + id + " integrity (None)", ok === true);
  check("receipt #" + id + " integrity (on-chain digest)", okWithDigest === true, d);
  check("receipt #" + id + " wrong digest rejected", badDigest === false);
}
const missing = await c.verifyReceiptIntegrity(999999, null);
check("unknown receipt returns false", missing === false);

console.log(failures === 0 ? "\nALL SMOKE CHECKS PASSED" : "\n" + failures + " SMOKE CHECKS FAILED");
process.exit(failures === 0 ? 0 : 1);
