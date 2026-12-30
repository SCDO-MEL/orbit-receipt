// @orbit-receipt/sdk — Isomorphic TypeScript SDK for OrbitReceipt v2 on Stellar Soroban.
// Works in Node.js (20+) and browsers with zero private keys required for read/audit operations.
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

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_NETWORK_PASSPHRASE = Networks.TESTNET;
export const TESTNET_CONTRACT_ID = "CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP";
export const TESTNET_XLM_SAC_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

// Public Testnet address used strictly as simulation source for read-only calls (never signed/submitted).
export const DEFAULT_READ_SOURCE = "GB3RZ2LMPP6MUCIANXY6NDKXTVD3FAEK7NQHIHBPSSB7RR2S5GAOJF27";

export const explorerTx = (hash: string): string =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerContract = (id: string = TESTNET_CONTRACT_ID): string =>
  `https://stellar.expert/explorer/testnet/contract/${id}`;
export const explorerAccount = (id: string): string =>
  `https://stellar.expert/explorer/testnet/account/${id}`;

// ---- Contract types (mirror contracts/orbit-receipt/src/lib.rs v2) ----

export const BountyStatus = {
  Open: 0,
  Submitted: 1,
  Settled: 2,
  Refunded: 3,
  Cancelled: 4,
} as const;
export type BountyStatus = (typeof BountyStatus)[keyof typeof BountyStatus];

export const SubmissionStatus = {
  Pending: 0,
  Approved: 1,
  Rejected: 2,
} as const;
export type SubmissionStatus = (typeof SubmissionStatus)[keyof typeof SubmissionStatus];

export const ReceiptKind = {
  Train: 0,
  Verify: 1,
  Settlement: 2,
  Refund: 3,
} as const;
export type ReceiptKind = (typeof ReceiptKind)[keyof typeof ReceiptKind];

export const BOUNTY_STATUS_NAMES: Record<BountyStatus, string> = {
  0: "Open",
  1: "Submitted",
  2: "Settled",
  3: "Refunded",
  4: "Cancelled",
};

export const SUBMISSION_STATUS_NAMES: Record<SubmissionStatus, string> = {
  0: "Pending",
  1: "Approved",
  2: "Rejected",
};

export const RECEIPT_KIND_NAMES: Record<ReceiptKind, string> = {
  0: "Train",
  1: "Verify",
  2: "Settlement",
  3: "Refund",
};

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
  refund_receipt?: bigint;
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

export interface VerifierProfile {
  total_votes: bigint;
  approvals: bigint;
  rejections: bigint;
  settled_agreements: bigint;
  total_earned: bigint;
}

export interface WorkerProfile {
  submissions: bigint;
  settled_bounties: bigint;
  rejected_submissions: bigint;
  total_earned: bigint;
}

export interface Stats {
  bounties: bigint;
  submissions: bigint;
  receipts: bigint;
  settled: bigint;
  refunded: bigint;
  cancelled?: bigint;
  total_escrowed: bigint;
  total_paid_out: bigint;
  total_refunded: bigint;
}

export interface NetworkHealth {
  latestLedger: number;
  latencyMs: number;
}

export interface ChainVerificationResult {
  ok: boolean;
  count: number;
  mode: "v2" | "v1-fallback";
}

export type ScArg =
  | { type: "address"; value: string }
  | { type: "u64"; value: bigint | number }
  | { type: "u32"; value: number }
  | { type: "i128"; value: bigint | number | string }
  | { type: "bytes32"; value: string }
  | { type: "bool"; value: boolean }
  | { type: "addresses"; value: string[] }
  | { type: "optBytes32"; value: string | null };

export interface ContractInvocation {
  contractId: string;
  method: string;
  args: ScArg[];
  namedArgs: Record<string, string | number | bigint | boolean | string[]>;
  toScVals(): xdr.ScVal[];
  cliCommand: string;
}

export interface CreateBountyInput {
  requester: string;
  token?: string;
  amountStroops: bigint | number | string;
  taskSpecHash: string;
  verifiers: string[];
  quorum: number;
  verifierFeeBps: number;
  submitDeadline: bigint | number;
  verifyDeadline: bigint | number;
}

export interface SubmitResultInput {
  worker: string;
  bountyId: bigint | number;
  outputHash: string;
  artifactUriHash: string;
  metricsHash: string;
}

export interface VerifyInput {
  verifier: string;
  bountyId: bigint | number;
  approved: boolean;
  proofHash: string;
  notesHash: string;
}

export interface CancelBountyInput {
  requester: string;
  bountyId: bigint | number;
}

export interface RefundExpiredInput {
  requester: string;
  bountyId: bigint | number;
}

export interface CliFormatOptions {
  network?: string;
  sourceAccount?: string;
}

export interface OrbitReceiptSDKOptions {
  rpcUrl?: string;
  contractId?: string;
  networkPassphrase?: string;
  readSource?: string;
}

// ---- Deterministic off-chain commitment & encoding helpers ----

export function isBytes32Hex(hex: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(hex.replace(/^0x/i, "").trim());
}

export function assertBytes32Hex(hex: string, label: string = "bytes32"): string {
  const clean = hex.replace(/^0x/i, "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error(`${label} must be 64 hex characters (32 bytes), got "${hex}"`);
  }
  return clean;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = assertBytes32Hex(hex);
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, "0");
  }
  return s;
}

/**
 * Computes lowercase 64-char SHA-256 hex digest using Web Crypto (Node 20+ & browsers).
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const buf = new Uint8Array(data.byteLength);
  buf.set(data);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Deterministic canonical JSON serializer (recursive lexicographical key sort).
 * Guarantees independent AI agents hash identical structured artifacts to the exact same SHA-256.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("canonicalizeJson does not allow NaN or Infinity");
    }
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") {
    return JSON.stringify(value.toString());
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => (item === undefined ? "null" : canonicalizeJson(item))).join(",") + "]";
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return "{" + keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(",") + "}";
  }
  throw new Error(`canonicalizeJson unsupported type: ${typeof value}`);
}

/**
 * Hashes any JSON-serializable object deterministically using canonical sorted-key JSON + SHA-256.
 */
export async function hashJsonCanonical(value: unknown): Promise<string> {
  return sha256Hex(canonicalizeJson(value));
}

export function stroopsToXlm(v: bigint | number | string): string {
  const n = BigInt(v);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

export function xlmToStroops(xlm: string | number): bigint {
  const s = String(xlm).trim();
  if (!/^\d+(\.\d{0,7})?$/.test(s)) {
    throw new Error(`Invalid XLM amount: "${xlm}"`);
  }
  const [w, f = ""] = s.split(".");
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}

export function toScVal(arg: ScArg): xdr.ScVal {
  switch (arg.type) {
    case "address":
      return new Address(arg.value).toScVal();
    case "u64":
      return nativeToScVal(BigInt(arg.value), { type: "u64" });
    case "u32":
      return nativeToScVal(arg.value, { type: "u32" });
    case "i128":
      return nativeToScVal(BigInt(arg.value), { type: "i128" });
    case "bytes32":
      return xdr.ScVal.scvBytes(hexToBytes(arg.value));
    case "bool":
      return xdr.ScVal.scvBool(arg.value);
    case "addresses":
      return xdr.ScVal.scvVec(arg.value.map((a) => new Address(a).toScVal()));
    case "optBytes32":
      return arg.value ? xdr.ScVal.scvBytes(hexToBytes(arg.value)) : xdr.ScVal.scvVoid();
  }
}

// ---- Transaction / invocation builders & CLI formatter ----

export function formatStellarCliCommand(
  invocation: Pick<ContractInvocation, "contractId" | "method" | "namedArgs">,
  options: CliFormatOptions = {}
): string {
  const network = options.network ?? "testnet";
  const source = options.sourceAccount ?? "<SOURCE_IDENTITY>";
  const lines = [
    "stellar contract invoke \\",
    `  --id ${invocation.contractId} \\`,
    `  --source-account ${source} \\`,
    `  --network ${network} \\`,
    `  -- ${invocation.method}`,
  ];
  const entries = Object.entries(invocation.namedArgs);
  for (let i = 0; i < entries.length; i++) {
    const [key, raw] = entries[i];
    const flag = `--${key.replace(/_/g, "-")}`;
    let rendered: string;
    if (Array.isArray(raw)) {
      rendered = `'${JSON.stringify(raw)}'`;
    } else if (typeof raw === "boolean") {
      rendered = raw ? "true" : "false";
    } else {
      rendered = String(raw);
    }
    const prev = lines[lines.length - 1];
    lines[lines.length - 1] = prev + " \\";
    lines.push(`  ${flag} ${rendered}`);
  }
  return lines.join("\n");
}

function makeInvocation(
  contractId: string,
  method: string,
  args: ScArg[],
  namedArgs: Record<string, string | number | bigint | boolean | string[]>,
  cliOptions?: CliFormatOptions
): ContractInvocation {
  const base = { contractId, method, namedArgs };
  return {
    contractId,
    method,
    args,
    namedArgs,
    toScVals: () => args.map(toScVal),
    cliCommand: formatStellarCliCommand(base, cliOptions),
  };
}

export function buildCreateBountyParams(
  input: CreateBountyInput,
  contractId: string = TESTNET_CONTRACT_ID,
  cliOptions?: CliFormatOptions
): ContractInvocation {
  const token = input.token ?? TESTNET_XLM_SAC_ID;
  const amount = BigInt(input.amountStroops);
  const taskSpecHash = assertBytes32Hex(input.taskSpecHash, "taskSpecHash");
  const submitDeadline = BigInt(input.submitDeadline);
  const verifyDeadline = BigInt(input.verifyDeadline);
  if (amount <= 0n) throw new Error("amountStroops must be > 0");
  if (input.verifiers.length === 0) throw new Error("verifiers must be non-empty");
  if (input.quorum < 1 || input.quorum > input.verifiers.length) {
    throw new Error(`quorum (${input.quorum}) must be in [1, ${input.verifiers.length}]`);
  }
  if (input.verifierFeeBps < 0 || input.verifierFeeBps > 5000) {
    throw new Error("verifierFeeBps must be in [0, 5000]");
  }
  if (verifyDeadline <= submitDeadline) {
    throw new Error("verifyDeadline must be > submitDeadline");
  }

  const args: ScArg[] = [
    { type: "address", value: input.requester },
    { type: "address", value: token },
    { type: "i128", value: amount },
    { type: "bytes32", value: taskSpecHash },
    { type: "addresses", value: input.verifiers },
    { type: "u32", value: input.quorum },
    { type: "u32", value: input.verifierFeeBps },
    { type: "u64", value: submitDeadline },
    { type: "u64", value: verifyDeadline },
  ];
  return makeInvocation(
    contractId,
    "create_bounty",
    args,
    {
      requester: input.requester,
      token,
      amount,
      task_spec_hash: taskSpecHash,
      verifiers: input.verifiers,
      quorum: input.quorum,
      verifier_fee_bps: input.verifierFeeBps,
      submit_deadline: submitDeadline,
      verify_deadline: verifyDeadline,
    },
    { sourceAccount: input.requester, ...cliOptions }
  );
}

export function buildSubmitResultParams(
  input: SubmitResultInput,
  contractId: string = TESTNET_CONTRACT_ID,
  cliOptions?: CliFormatOptions
): ContractInvocation {
  const bountyId = BigInt(input.bountyId);
  const outputHash = assertBytes32Hex(input.outputHash, "outputHash");
  const artifactUriHash = assertBytes32Hex(input.artifactUriHash, "artifactUriHash");
  const metricsHash = assertBytes32Hex(input.metricsHash, "metricsHash");

  const args: ScArg[] = [
    { type: "address", value: input.worker },
    { type: "u64", value: bountyId },
    { type: "bytes32", value: outputHash },
    { type: "bytes32", value: artifactUriHash },
    { type: "bytes32", value: metricsHash },
  ];
  return makeInvocation(
    contractId,
    "submit_result",
    args,
    {
      worker: input.worker,
      bounty_id: bountyId,
      output_hash: outputHash,
      artifact_uri_hash: artifactUriHash,
      metrics_hash: metricsHash,
    },
    { sourceAccount: input.worker, ...cliOptions }
  );
}

export function buildVerifyParams(
  input: VerifyInput,
  contractId: string = TESTNET_CONTRACT_ID,
  cliOptions?: CliFormatOptions
): ContractInvocation {
  const bountyId = BigInt(input.bountyId);
  const proofHash = assertBytes32Hex(input.proofHash, "proofHash");
  const notesHash = assertBytes32Hex(input.notesHash, "notesHash");

  const args: ScArg[] = [
    { type: "address", value: input.verifier },
    { type: "u64", value: bountyId },
    { type: "bool", value: input.approved },
    { type: "bytes32", value: proofHash },
    { type: "bytes32", value: notesHash },
  ];
  return makeInvocation(
    contractId,
    "verify",
    args,
    {
      verifier: input.verifier,
      bounty_id: bountyId,
      approved: input.approved,
      proof_hash: proofHash,
      notes_hash: notesHash,
    },
    { sourceAccount: input.verifier, ...cliOptions }
  );
}

export function buildCancelBountyParams(
  input: CancelBountyInput,
  contractId: string = TESTNET_CONTRACT_ID,
  cliOptions?: CliFormatOptions
): ContractInvocation {
  const bountyId = BigInt(input.bountyId);
  const args: ScArg[] = [
    { type: "address", value: input.requester },
    { type: "u64", value: bountyId },
  ];
  return makeInvocation(
    contractId,
    "cancel_bounty",
    args,
    { requester: input.requester, bounty_id: bountyId },
    { sourceAccount: input.requester, ...cliOptions }
  );
}

export function buildRefundExpiredParams(
  input: RefundExpiredInput,
  contractId: string = TESTNET_CONTRACT_ID,
  cliOptions?: CliFormatOptions
): ContractInvocation {
  const bountyId = BigInt(input.bountyId);
  const args: ScArg[] = [
    { type: "address", value: input.requester },
    { type: "u64", value: bountyId },
  ];
  return makeInvocation(
    contractId,
    "refund_expired",
    args,
    { requester: input.requester, bounty_id: bountyId },
    { sourceAccount: input.requester, ...cliOptions }
  );
}

// ---- Normalization helpers for scValToNative ----

function normalize(val: unknown): unknown {
  if (val instanceof Uint8Array) return bytesToHex(val);
  if (Array.isArray(val)) return val.map(normalize);
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) out[k] = normalize(v);
    return out;
  }
  return val;
}

const STATUS_BY_NAME: Record<string, number> = {
  Open: 0,
  Submitted: 1,
  Settled: 2,
  Refunded: 3,
  Cancelled: 4,
};
const SUB_BY_NAME: Record<string, number> = { Pending: 0, Approved: 1, Rejected: 2 };
const KIND_BY_NAME: Record<string, number> = { Train: 0, Verify: 1, Settlement: 2, Refund: 3 };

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

// ---- Main SDK Class ----

async function withTransientRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /fetch failed|ECONNRESET|ETIMEDOUT|socket|network|502|503|504|429/i.test(msg);
      if (!isTransient || i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw lastErr;
}



export class OrbitReceiptSDK {
  readonly server: rpc.Server;
  readonly rpcUrl: string;
  readonly contractId: string;
  readonly networkPassphrase: string;
  readonly readSource: string;

  constructor(options: OrbitReceiptSDKOptions = {}) {
    this.rpcUrl = options.rpcUrl ?? TESTNET_RPC_URL;
    this.contractId = options.contractId ?? TESTNET_CONTRACT_ID;
    this.networkPassphrase = options.networkPassphrase ?? TESTNET_NETWORK_PASSPHRASE;
    this.readSource = options.readSource ?? DEFAULT_READ_SOURCE;
    this.server = new rpc.Server(this.rpcUrl);
  }

  private buildTx(source: Account, method: string, args: ScArg[]) {
    const contract = new Contract(this.contractId);
    return new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args.map(toScVal)))
      .setTimeout(60)
      .build();
  }

  async getNetworkHealth(): Promise<NetworkHealth> {
    const t0 = performance.now();
    const latest = await withTransientRetry(() => this.server.getLatestLedger());
    return {
      latestLedger: latest.sequence,
      latencyMs: Math.max(1, Math.round(performance.now() - t0)),
    };
  }

  /** Read-only call via simulateTransaction (never signed, never submitted). */
  async read<T = unknown>(
    method: string,
    args: ScArg[] = [],
    source: string = this.readSource
  ): Promise<T> {
    let seq = "0";
    try {
      const acct = await this.server.getAccount(source);
      seq = acct.sequenceNumber();
    } catch {
      // Simulation does not require a live sequence number.
    }
    const tx = this.buildTx(new Account(source, seq), method, args);
    const sim = await withTransientRetry(() => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`${method} simulation failed: ${sim.error}`);
    }
    if (!sim.result) {
      throw new Error(`${method} returned no result`);
    }
    return normalize(scValToNative(sim.result.retval)) as T;
  }

  async getStats(): Promise<Stats> {
    return this.read<Stats>("get_stats");
  }

  async getBounty(id: bigint | number): Promise<Bounty> {
    return fixBounty(await this.read<Bounty>("get_bounty", [{ type: "u64", value: id }]));
  }

  async listBounties(startId: number = 1, limit: number = 20): Promise<Bounty[]> {
    try {
      const bs = await this.read<Bounty[]>("list_bounties", [
        { type: "u64", value: startId },
        { type: "u32", value: limit },
      ]);
      return bs.map(fixBounty);
    } catch {
      const st = await this.getStats();
      const total = Number(st.bounties);
      const end = Math.min(total, startId + limit - 1);
      const ids: number[] = [];
      for (let i = Math.max(1, startId); i <= end; i++) ids.push(i);
      return Promise.all(ids.map((i) => this.getBounty(i)));
    }
  }

  async getSubmission(id: bigint | number): Promise<Submission> {
    return fixSubmission(
      await this.read<Submission>("get_submission", [{ type: "u64", value: id }])
    );
  }

  async listBountySubmissions(bountyId: bigint | number): Promise<bigint[]> {
    return this.read<bigint[]>("list_bounty_submissions", [{ type: "u64", value: bountyId }]);
  }

  async getReceipt(id: bigint | number): Promise<VerificationReceipt> {
    return fixReceipt(
      await this.read<VerificationReceipt>("get_receipt", [{ type: "u64", value: id }])
    );
  }

  async listBountyReceipts(bountyId: bigint | number): Promise<VerificationReceipt[]> {
    const rs = await this.read<VerificationReceipt[]>("list_bounty_receipts", [
      { type: "u64", value: bountyId },
    ]);
    return rs.map(fixReceipt);
  }

  async getReceiptDigest(id: bigint | number): Promise<string> {
    return this.read<string>("get_receipt_digest", [{ type: "u64", value: id }]);
  }

  async verifyReceiptIntegrity(
    receiptId: bigint | number,
    expectedDigest: string | null = null
  ): Promise<boolean> {
    return this.read<boolean>("verify_receipt_integrity", [
      { type: "u64", value: receiptId },
      { type: "optBytes32", value: expectedDigest ? assertBytes32Hex(expectedDigest, "expectedDigest") : null },
    ]);
  }

  async verifyBountyReceiptChain(bountyId: bigint | number): Promise<ChainVerificationResult> {
    try {
      const ok = await this.read<boolean>("verify_bounty_receipt_chain", [
        { type: "u64", value: bountyId },
      ]);
      const rs = await this.listBountyReceipts(bountyId);
      return { ok, count: rs.length, mode: "v2" };
    } catch {
      const rs = await this.listBountyReceipts(bountyId);
      const checks = await Promise.all(
        rs.map((r) => this.verifyReceiptIntegrity(r.receipt_id, null))
      );
      return { ok: checks.every(Boolean), count: rs.length, mode: "v1-fallback" };
    }
  }

  async getWorkerProfile(addr: string): Promise<WorkerProfile> {
    return this.read<WorkerProfile>("get_worker_profile", [{ type: "address", value: addr }]);
  }

  async getVerifierProfile(addr: string): Promise<VerifierProfile> {
    return this.read<VerifierProfile>("get_verifier_profile", [{ type: "address", value: addr }]);
  }

  async getVote(submissionId: bigint | number, verifier: string): Promise<bigint | null> {
    const res = await this.read<bigint | null>("get_vote", [
      { type: "u64", value: submissionId },
      { type: "address", value: verifier },
    ]);
    return res ?? null;
  }

  // ---- Invocation builders bound to this SDK's contractId ----

  buildCreateBountyParams(input: CreateBountyInput, cliOptions?: CliFormatOptions): ContractInvocation {
    return buildCreateBountyParams(input, this.contractId, cliOptions);
  }

  buildSubmitResultParams(input: SubmitResultInput, cliOptions?: CliFormatOptions): ContractInvocation {
    return buildSubmitResultParams(input, this.contractId, cliOptions);
  }

  buildVerifyParams(input: VerifyInput, cliOptions?: CliFormatOptions): ContractInvocation {
    return buildVerifyParams(input, this.contractId, cliOptions);
  }

  buildCancelBountyParams(input: CancelBountyInput, cliOptions?: CliFormatOptions): ContractInvocation {
    return buildCancelBountyParams(input, this.contractId, cliOptions);
  }

  buildRefundExpiredParams(input: RefundExpiredInput, cliOptions?: CliFormatOptions): ContractInvocation {
    return buildRefundExpiredParams(input, this.contractId, cliOptions);
  }

  /** Simulate + assemble an unsigned Soroban transaction ready for wallet or agent signing. */
  async prepareInvocation(source: string, invocation: ContractInvocation) {
    const acct = await this.server.getAccount(source);
    const tx = this.buildTx(acct, invocation.method, invocation.args);
    return this.server.prepareTransaction(tx);
  }

  /** Submit a signed XDR transaction and wait for final Soroban confirmation. */
  async submitSigned(signedXdr: string): Promise<{ hash: string; returnValue: unknown }> {
    const tx = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status !== "PENDING") {
      throw new Error(
        `Transaction rejected by RPC: ${sent.status} ${sent.errorResult ? sent.errorResult.toXDR("base64") : ""}`
      );
    }
    const res = await this.server.pollTransaction(sent.hash, { attempts: 30 });
    if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Transaction ${sent.hash} failed on-chain: ${res.status}`);
    }
    return {
      hash: sent.hash,
      returnValue: res.returnValue ? normalize(scValToNative(res.returnValue)) : null,
    };
  }
}
