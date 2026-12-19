// OrbitReceipt RPC client (read-only simulation + Freighter-signed writes).
// Environment-agnostic: used by the browser UI and by the Node smoke test (scripts/smoke.mjs).
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const CONTRACT_ID = "CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET";
export const XLM_SAC_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

// Public, well-known Testnet demo address used only as the *source* of read-only simulations.
// No secret is involved: simulations are never signed or submitted.
export const READ_SOURCE = "GB3RZ2LMPP6MUCIANXY6NDKXTVD3FAEK7NQHIHBPSSB7RR2S5GAOJF27";

export const explorerTx = (hash: string) => "https://stellar.expert/explorer/testnet/tx/" + hash;
export const explorerContract = (id: string) => "https://stellar.expert/explorer/testnet/contract/" + id;
export const explorerAccount = (id: string) => "https://stellar.expert/explorer/testnet/account/" + id;
export const labContract = (id: string) => "https://lab.stellar.org/r/testnet/contract/" + id;

// ---- Types (mirror contracts/orbit-receipt/src/lib.rs) ----

export const BountyStatus = { Open : 0, Submitted : 1, Settled : 2, Refunded : 3 } as const;
export type BountyStatus = (typeof BountyStatus)[keyof typeof BountyStatus];
export const SubmissionStatus = { Pending : 0, Approved : 1, Rejected : 2 } as const;
export type SubmissionStatus = (typeof SubmissionStatus)[keyof typeof SubmissionStatus];
export const ReceiptKind = { Train : 0, Verify : 1, Settlement : 2 } as const;
export type ReceiptKind = (typeof ReceiptKind)[keyof typeof ReceiptKind];

export interface Bounty {
  id: bigint;
  requester: string;
  token: string;
  amount: bigint;
  task_spec_hash: string;
  verifiers: string[];
  quorum: number;
  verifier_fee_bps: number;
  submit_deadline: bigint;
  verify_deadline: bigint;
  status: BountyStatus;
  current_submission: bigint;
  submission_count: number;
  created_ledger: number;
  created_at: bigint;
  settlement_receipt: bigint;
  paid_to_worker: bigint;
  paid_to_verifiers: bigint;
}

export interface Submission {
  id: bigint;
  bounty_id: bigint;
  worker: string;
  output_hash: string;
  artifact_uri_hash: string;
  metrics_hash: string;
  train_receipt: bigint;
  status: SubmissionStatus;
  approvals: number;
  rejections: number;
  submitted_ledger: number;
  submitted_at: bigint;
}

export interface VerificationReceipt {
  receipt_id: bigint;
  kind: ReceiptKind;
  bounty_id: bigint;
  submission_id: bigint;
  train_receipt_id: bigint;
  worker: string;
  issuer: string;
  approved: boolean;
  proof_hash: string;
  notes_hash: string;
  approvals_after: number;
  rejections_after: number;
  ledger: number;
  timestamp: bigint;
}

export interface Stats {
  bounties: bigint;
  submissions: bigint;
  receipts: bigint;
  settled: bigint;
  refunded: bigint;
  total_escrowed: bigint;
  total_paid_out: bigint;
  total_refunded: bigint;
}

export type ScArg =
  | { type: "address"; value: string }
  | { type: "u64"; value: bigint | number }
  | { type: "u32"; value: number }
  | { type: "i128"; value: bigint }
  | { type: "bytes32"; value: string }
  | { type: "bool"; value: boolean }
  | { type: "addresses"; value: string[] }
  | { type: "optBytes32"; value: string | null };

export function toScVal(a: ScArg): xdr.ScVal {
  switch (a.type) {
    case "address":
      return new Address(a.value).toScVal();
    case "u64":
      return nativeToScVal(BigInt(a.value), { type: "u64" });
    case "u32":
      return nativeToScVal(a.value, { type: "u32" });
    case "i128":
      return nativeToScVal(a.value, { type: "i128" });
    case "bytes32":
      return xdr.ScVal.scvBytes(hexToBytes(a.value));
    case "bool":
      return xdr.ScVal.scvBool(a.value);
    case "addresses":
      return xdr.ScVal.scvVec(a.value.map((v) => new Address(v).toScVal()));
    case "optBytes32":
      return a.value === null ? xdr.ScVal.scvVoid() : xdr.ScVal.scvBytes(hexToBytes(a.value));
  }
}

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.trim().replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(h)) {
    throw new Error("Expected a 32-byte hex hash (64 hex chars), got: " + hex);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

// Convert native decoded ScVal structures: bytes -> hex, unit enum variants -> number.
function normalize(v: unknown): unknown {
  if (v instanceof Uint8Array) return bytesToHex(v);
  if (Array.isArray(v)) {
    // Soroban unit enum variants decode as [ "VariantName" ]
    if (v.length === 1 && typeof v[0] === "string") return v[0];
    return v.map(normalize);
  }
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) out[k] = normalize(o[k]);
    return out;
  }
  return v;
}

const STATUS_BY_NAME: Record<string, number> = { Open: 0, Submitted: 1, Settled: 2, Refunded: 3 };
const SUB_BY_NAME: Record<string, number> = { Pending: 0, Approved: 1, Rejected: 2 };
const KIND_BY_NAME: Record<string, number> = { Train: 0, Verify: 1, Settlement: 2 };

function enumNum(v: unknown, map: Record<string, number>): number {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string" && v in map) return map[v];
  return Number(v);
}

function fixBounty(b: Bounty): Bounty {
  return { ...b, status: enumNum(b.status, STATUS_BY_NAME) as BountyStatus };
}
function fixSubmission(s: Submission): Submission {
  return { ...s, status: enumNum(s.status, SUB_BY_NAME) as SubmissionStatus };
}
function fixReceipt(r: VerificationReceipt): VerificationReceipt {
  return { ...r, kind: enumNum(r.kind, KIND_BY_NAME) as ReceiptKind };
}

export class OrbitClient {
  readonly server: rpc.Server;
  readonly contractId: string;

  constructor(rpcUrl: string = RPC_URL, contractId: string = CONTRACT_ID) {
    this.server = new rpc.Server(rpcUrl);
    this.contractId = contractId;
  }

  private buildTx(source: Account, method: string, args: ScArg[]) {
    const contract = new Contract(this.contractId);
    return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
      .addOperation(contract.call(method, ...args.map(toScVal)))
      .setTimeout(60)
      .build();
  }

  /** Read-only call via simulateTransaction. Never signed, never submitted. */
  async read<T = unknown>(method: string, args: ScArg[] = [], source: string = READ_SOURCE): Promise<T> {
    let seq = "0";
    try {
      const acct = await this.server.getAccount(source);
      seq = acct.sequenceNumber();
    } catch {
      // Fall back to sequence 0: simulation does not require a live sequence number.
    }
    const tx = this.buildTx(new Account(source, seq), method, args);
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(method + " simulation failed: " + sim.error);
    }
    if (!sim.result) throw new Error(method + " returned no result");
    return normalize(scValToNative(sim.result.retval)) as T;
  }

  async getStats(): Promise<Stats> {
    return this.read<Stats>("get_stats");
  }

  async getBounty(id: bigint | number): Promise<Bounty> {
    return fixBounty(await this.read<Bounty>("get_bounty", [{ type: "u64", value: id }]));
  }

  async getSubmission(id: bigint | number): Promise<Submission> {
    return fixSubmission(await this.read<Submission>("get_submission", [{ type: "u64", value: id }]));
  }

  async listBountySubmissions(bountyId: bigint | number): Promise<bigint[]> {
    return this.read<bigint[]>("list_bounty_submissions", [{ type: "u64", value: bountyId }]);
  }

  async getReceipt(id: bigint | number): Promise<VerificationReceipt> {
    return fixReceipt(await this.read<VerificationReceipt>("get_receipt", [{ type: "u64", value: id }]));
  }

  async listBountyReceipts(bountyId: bigint | number): Promise<VerificationReceipt[]> {
    const rs = await this.read<VerificationReceipt[]>("list_bounty_receipts", [{ type: "u64", value: bountyId }]);
    return rs.map(fixReceipt);
  }

  async getReceiptDigest(id: bigint | number): Promise<string> {
    return this.read<string>("get_receipt_digest", [{ type: "u64", value: id }]);
  }

  async verifyReceiptIntegrity(id: bigint | number, expected: string | null = null): Promise<boolean> {
    return this.read<boolean>("verify_receipt_integrity", [
      { type: "u64", value: id },
      { type: "optBytes32", value: expected },
    ]);
  }

  /** Prepare (simulate + assemble) a write transaction for wallet signing. */
  async prepareWrite(source: string, method: string, args: ScArg[]) {
    const acct = await this.server.getAccount(source);
    const tx = this.buildTx(acct, method, args);
    return this.server.prepareTransaction(tx);
  }

  async submitSigned(signedXdr: string): Promise<{ hash: string; returnValue: unknown }> {
    const tx = TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status !== "PENDING") {
      throw new Error("Transaction rejected by RPC: " + sent.status + " " + (sent.errorResult ? sent.errorResult.toXDR("base64") : ""));
    }
    const res = await this.server.pollTransaction(sent.hash, { attempts: 30 });
    if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error("Transaction " + sent.hash + " failed on-chain: " + res.status);
    }
    return { hash: sent.hash, returnValue: res.returnValue ? normalize(scValToNative(res.returnValue)) : null };
  }
}

export function stroopsToXlm(v: bigint | number | string): string {
  const n = BigInt(v);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

export function xlmToStroops(xlm: string): bigint {
  const s = xlm.trim();
  if (!/^\d+(\.\d{0,7})?$/.test(s)) throw new Error("Invalid XLM amount: " + xlm);
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}
