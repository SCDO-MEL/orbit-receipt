import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import {
  Bounty,
  BountyStatus,
  CONTRACT_ID,
  NETWORK_PASSPHRASE,
  NetworkHealth,
  OrbitClient,
  RPC_URL,
  ReceiptKind,
  ScArg,
  Stats,
  Submission,
  SubmissionStatus,
  VerificationReceipt,
  XLM_SAC_ID,
  explorerAccount,
  explorerContract,
  explorerTx,
  labContract,
  sha256Hex,
  stroopsToXlm,
  xlmToStroops,
} from "./orbit";

const client = new OrbitClient(RPC_URL, CONTRACT_ID);

const BOUNTY_STATUS = ["Open", "Submitted", "Settled", "Refunded", "Cancelled"] as const;
const SUB_STATUS = ["Pending", "Approved", "Rejected"] as const;
const KIND = ["TRAIN", "VERIFY", "SETTLEMENT", "REFUND"] as const;

const short = (s: string, n = 6) => (s.length > n * 2 + 3 ? s.slice(0, n) + "…" + s.slice(-n) : s);
const ts = (t: bigint | number) => (Number(t) ? new Date(Number(t) * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "—");
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Addr({ a }: { a: string }) {
  const href = a.startsWith("C") ? explorerContract(a) : explorerAccount(a);
  return (
    <a className="mono" href={href} target="_blank" rel="noreferrer" title={a}>
      {short(a, 6)}
    </a>
  );
}

function CopyCli({ cmd }: { cmd: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between", marginTop: 10 }}>
        <span className="muted" style={{ fontSize: "0.78rem" }}>CLI equivalent (copy-ready)</span>
        <button type="button" className="secondary" style={{ padding: "4px 10px", fontSize: "0.76rem" }} onClick={copy}>
          {copied ? "✓ Copied" : "Copy CLI"}
        </button>
      </div>
      <div className="cli-box mono">{cmd}</div>
    </div>
  );
}

function HashField({
  label,
  value,
  set,
  placeholder,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  placeholder?: string;
}) {
  const [raw, setRaw] = useState("");
  const hashIt = async () => {
    if (!raw) return;
    set(await sha256Hex(raw));
  };
  return (
    <div>
      <label>{label} (32-byte hex)</label>
      <input
        className="mono"
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder || "64 hex chars, or type text below and click Hash"}
      />
      <div className="row" style={{ marginTop: 6 }}>
        <input
          style={{ flex: 1 }}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder="Optional: plain text / URI / JSON to SHA-256 locally"
        />
        <button type="button" className="secondary" onClick={hashIt}>
          SHA-256
        </button>
      </div>
    </div>
  );
}

// ---------------- Protocol State Machine ----------------

function StateMachine({ status }: { status?: number | null }) {
  const s = status ?? -1;
  const isOpen = s === 0;
  const isSub = s === 1;
  const isSettled = s === 2;
  const isRefund = s === 3 || s === 4;

  return (
    <div className="fsm">
      <div className={"fsm-node " + (isOpen ? "active" : s > 0 ? "done" : "")}>
        <div className="fsm-step">Stage 1 · Escrow</div>
        <div className="fsm-title">Open</div>
        <div className="fsm-desc">Requester locks XLM / SEP-41 tokens, task spec hash, verifier set & quorum. Can cancel before submission.</div>
      </div>
      <div className={"fsm-node " + (isSub ? "active" : isSettled ? "done" : "")}>
        <div className="fsm-step">Stage 2 · TRAIN</div>
        <div className="fsm-title">Submitted</div>
        <div className="fsm-desc">Worker commits output, artifact URI & metrics hashes; immutable TRAIN receipt recorded on-chain.</div>
      </div>
      <div className={"fsm-node " + (isSettled ? "active done" : "")}>
        <div className="fsm-step">Stage 3a · VERIFY Quorum</div>
        <div className="fsm-title">Settled</div>
        <div className="fsm-desc">Approving verifiers reach quorum → atomic worker + verifier split & composite Settlement receipt.</div>
      </div>
      <div className={"fsm-node " + (isRefund ? "terminal-refund" : "")}>
        <div className="fsm-step">Stage 3b · Safety Path</div>
        <div className="fsm-title">Rejected → Refunded / Cancelled</div>
        <div className="fsm-desc">Impossible quorum reopens bounty; expired deadline or pre-submit cancel returns 100% escrow + Refund receipt.</div>
      </div>
    </div>
  );
}

// ---------------- Receipt card ----------------

function ReceiptCard({ r }: { r: VerificationReceipt }) {
  const [digest, setDigest] = useState<string>("");
  const [check, setCheck] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    client.getReceiptDigest(r.receipt_id).then(setDigest).catch(() => setDigest(""));
  }, [r.receipt_id]);

  const verifyOnChain = async (tamper: boolean) => {
    setBusy(true);
    try {
      const d = digest || (await client.getReceiptDigest(r.receipt_id));
      const exp = tamper ? (d.startsWith("00") ? "ff" : "00") + d.slice(2) : d;
      const ok = await client.verifyReceiptIntegrity(r.receipt_id, exp);
      setCheck({
        ok: tamper ? !ok : ok,
        msg: tamper
          ? ok
            ? "Unexpected: tampered digest accepted!"
            : "Tamper check passed: contract rejected modified digest (returned false)."
          : ok
            ? "On-chain verify_receipt_integrity returned true (linkage + SHA-256 digest verified)."
            : "verify_receipt_integrity returned false — digest or linkage mismatch.",
      });
    } catch (e) {
      setCheck({ ok: false, msg: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  const k = Number(r.kind);
  return (
    <div className={"receipt k" + k}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
        <div>
          <span className={"kind k" + k}>#{String(r.receipt_id)} {KIND[k] || "RECEIPT"}</span>{" "}
          <span className="muted">
            · submission #{String(r.submission_id)} · linked TRAIN receipt {Number(r.train_receipt_id) ? "#" + String(r.train_receipt_id) : "none"}
          </span>
        </div>
        <div className="row">
          <button type="button" className="secondary" disabled={busy} onClick={() => verifyOnChain(false)}>
            Verify on-chain
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => verifyOnChain(true)}>
            Test tamper
          </button>
        </div>
      </div>
      <dl className="kv">
        <dt>Issuer</dt><dd><Addr a={r.issuer} /></dd>
        <dt>Worker / Subject</dt><dd><Addr a={r.worker} /></dd>
        <dt>Verdict</dt>
        <dd>
          {k === 0
            ? "TRAIN commitment"
            : k === 2
              ? "Quorum settled"
              : k === 3
                ? "Escrow refunded"
                : r.approved
                  ? "Approved"
                  : "Rejected"}
          {" "}· tally {r.approvals_after} approve / {r.rejections_after} reject
        </dd>
        <dt>{k === 2 ? "Composite digest" : k === 3 ? "Refund digest / spec" : k === 0 ? "Output hash" : "Proof hash"}</dt>
        <dd className="mono">{r.proof_hash}</dd>
        <dt>{k === 0 ? "Metrics hash" : k === 2 ? "Artifact URI hash" : k === 3 ? "Task spec hash" : "Notes hash"}</dt>
        <dd className="mono">{r.notes_hash}</dd>
        <dt>Receipt digest</dt><dd className="mono">{digest || "…"}</dd>
        <dt>Ledger / time</dt><dd>ledger {r.ledger} · {ts(r.timestamp)}</dd>
      </dl>
      {check && <div className={"result " + (check.ok ? "ok" : "bad")}>{check.ok ? "✅ " : "❌ "}{check.msg}</div>}
    </div>
  );
}

// ---------------- Dashboard ----------------

function Dashboard({ stats, bounties, refresh }: { stats: Stats | null; bounties: Bounty[]; refresh: () => void }) {
  const cards: [string, string][] = stats
    ? [
        ["Total Bounties", String(stats.bounties)],
        ["Settled", String(stats.settled)],
        ["Refunded / Cancelled", String(stats.refunded + (stats.cancelled ?? 0n))],
        ["Total Escrowed", stroopsToXlm(stats.total_escrowed) + " XLM"],
        ["Total Paid Out", stroopsToXlm(stats.total_paid_out) + " XLM"],
        ["On-Chain Receipts", String(stats.receipts)],
      ]
    : [];

  return (
    <>
      <div className="panel">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Live Protocol Stats (Stellar Testnet)</h2>
          <button className="secondary" onClick={refresh}>Refresh from RPC</button>
        </div>
        {stats ? (
          <div className="grid stats">
            {cards.map(([l, v]) => (
              <div className="card" key={l}>
                <div className="label">{l}</div>
                <div className="value">{v}</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">Querying {RPC_URL}…</p>
        )}
      </div>

      <div className="panel">
        <h2>Protocol Lifecycle & Escrow State Machine</h2>
        <StateMachine status={bounties.length > 0 ? Number(bounties[bounties.length - 1].status) : null} />
      </div>

      {bounties.length > 0 && (
        <div className="panel">
          <h2>Recent On-Chain Bounties ({bounties.length})</h2>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Status</th>
                <th>Escrowed</th>
                <th>Quorum</th>
                <th>Worker Payout</th>
                <th>Verifiers Payout</th>
                <th>Requester</th>
              </tr>
            </thead>
            <tbody>
              {bounties.map((b) => (
                <tr key={String(b.id)}>
                  <td>#{String(b.id)}</td>
                  <td><span className={"pill " + (BOUNTY_STATUS[Number(b.status)] || "Open")}>{BOUNTY_STATUS[Number(b.status)] || String(b.status)}</span></td>
                  <td>{stroopsToXlm(b.amount)} XLM</td>
                  <td>{b.quorum} / {b.verifiers.length} ({b.verifier_fee_bps / 100}%)</td>
                  <td>{stroopsToXlm(b.paid_to_worker)} XLM</td>
                  <td>{stroopsToXlm(b.paid_to_verifiers)} XLM</td>
                  <td><Addr a={b.requester} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="panel">
        <h2>Why OrbitReceipt on Stellar Soroban</h2>
        <p className="muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
          AI training, evaluation, and agent compute bounties fail when payment relies on trust or when workers can self-certify.
          OrbitReceipt escrows native XLM or any SEP-41 / SAC asset in Soroban, enforces strict separation between workers and independent verifiers,
          records an immutable SHA-256 linked <b>TRAIN → VERIFY → SETTLEMENT / REFUND</b> receipt chain, and builds on-chain Worker &amp; Verifier reputation profiles
          that AI agents and marketplaces can audit permissionlessly.
        </p>
      </div>
    </>
  );
}

// ---------------- Explorer ----------------

function Explorer({ stats }: { stats: Stats | null }) {
  const [id, setId] = useState(1);
  const [bounty, setBounty] = useState<Bounty | null>(null);
  const [subs, setSubs] = useState<Submission[]>([]);
  const [receipts, setReceipts] = useState<VerificationReceipt[]>([]);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);

  // Whole-chain verification
  const [chainRes, setChainRes] = useState<{ ok: boolean; count: number; mode: string } | null>(null);
  const [chainBusy, setChainBusy] = useState(false);

  // In-browser SHA-256 cross-checker
  const [rawCheck, setRawCheck] = useState("");
  const [computedHash, setComputedHash] = useState("");

  const load = useCallback(async (bid: number) => {
    setLoading(true);
    setErr("");
    setChainRes(null);
    try {
      const b = await client.getBounty(bid);
      const [ids, rs] = await Promise.all([client.listBountySubmissions(bid), client.listBountyReceipts(bid)]);
      const ss = await Promise.all(ids.map((sid) => client.getSubmission(sid)));
      setBounty(b);
      setSubs(ss);
      setReceipts(rs);
    } catch (e) {
      setBounty(null);
      setSubs([]);
      setReceipts([]);
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(id); }, [id, load]);

  useEffect(() => {
    if (!rawCheck) {
      setComputedHash("");
      return;
    }
    let alive = true;
    sha256Hex(rawCheck).then((h) => { if (alive) setComputedHash(h); });
    return () => { alive = false; };
  }, [rawCheck]);

  const verifyChain = async () => {
    setChainBusy(true);
    try {
      setChainRes(await client.verifyBountyReceiptChain(id));
    } catch (e) {
      setChainRes({ ok: false, count: receipts.length, mode: errMsg(e) });
    } finally {
      setChainBusy(false);
    }
  };

  const hashMatches = useMemo(() => {
    if (!computedHash || !bounty) return [];
    const hits: string[] = [];
    if (bounty.task_spec_hash === computedHash) hits.push("Bounty task_spec_hash");
    for (const s of subs) {
      if (s.output_hash === computedHash) hits.push("Submission #" + String(s.id) + " output_hash");
      if (s.artifact_uri_hash === computedHash) hits.push("Submission #" + String(s.id) + " artifact_uri_hash");
      if (s.metrics_hash === computedHash) hits.push("Submission #" + String(s.id) + " metrics_hash");
    }
    for (const r of receipts) {
      if (r.proof_hash === computedHash) hits.push("Receipt #" + String(r.receipt_id) + " proof_hash");
      if (r.notes_hash === computedHash) hits.push("Receipt #" + String(r.receipt_id) + " notes_hash");
    }
    return hits;
  }, [computedHash, bounty, subs, receipts]);

  const ids = useMemo(() => {
    const n = stats ? Number(stats.bounties) : 1;
    return Array.from({ length: Math.max(n, 1) }, (_, i) => i + 1);
  }, [stats]);

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Bounty Explorer &amp; Receipt Chain Inspector</h2>
        <div className="row">
          <span className="muted">Bounty ID</span>
          <select style={{ width: "auto" }} value={id} onChange={(e) => setId(Number(e.target.value))}>
            {ids.map((i) => <option key={i} value={i}>#{i}</option>)}
          </select>
          <input type="number" min={1} style={{ width: 90 }} value={id} onChange={(e) => setId(Math.max(1, Number(e.target.value) || 1))} />
          <button className="secondary" onClick={() => load(id)}>Reload</button>
        </div>
      </div>

      {loading && <p className="muted">Loading bounty #{id} from Testnet…</p>}
      {err && <p className="error">Could not load bounty #{id}: {err}</p>}

      {bounty && (
        <>
          <StateMachine status={Number(bounty.status)} />

          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginTop: 12 }}>
            <h3 style={{ margin: 0 }}>
              Bounty #{String(bounty.id)}{" "}
              <span className={"pill " + (BOUNTY_STATUS[Number(bounty.status)] || "Open")}>
                {BOUNTY_STATUS[Number(bounty.status)] || String(bounty.status)}
              </span>
            </h3>
            <div className="row">
              <button disabled={chainBusy} onClick={verifyChain}>
                {chainBusy ? "Verifying chain…" : "Verify Full Receipt Chain On-Chain"}
              </button>
              {chainRes && (
                <span className={"chain-badge " + (chainRes.ok ? "ok" : "bad")}>
                  {chainRes.ok
                    ? "✓ All " + chainRes.count + " receipts verified (" + chainRes.mode + ")"
                    : "✗ Chain verification failed (" + chainRes.mode + ")"}
                </span>
              )}
            </div>
          </div>

          <dl className="kv" style={{ marginTop: 12 }}>
            <dt>Requester</dt><dd><Addr a={bounty.requester} /></dd>
            <dt>Token (SAC)</dt><dd><Addr a={bounty.token} />{bounty.token === XLM_SAC_ID ? <span className="muted"> (native XLM)</span> : null}</dd>
            <dt>Escrowed</dt><dd>{stroopsToXlm(bounty.amount)} XLM <span className="muted">({String(bounty.amount)} stroops)</span></dd>
            <dt>Task spec hash</dt><dd className="mono">{bounty.task_spec_hash}</dd>
            <dt>Verifiers</dt><dd>{bounty.verifiers.map((v) => <span key={v} style={{ marginRight: 10 }}><Addr a={v} /></span>)}</dd>
            <dt>Quorum · verifier fee</dt><dd>{bounty.quorum} of {bounty.verifiers.length} · {bounty.verifier_fee_bps / 100}%</dd>
            <dt>Submit deadline</dt><dd>{ts(bounty.submit_deadline)}</dd>
            <dt>Verify deadline</dt><dd>{ts(bounty.verify_deadline)}</dd>
            <dt>Paid to worker</dt><dd>{stroopsToXlm(bounty.paid_to_worker)} XLM</dd>
            <dt>Paid to verifiers</dt><dd>{stroopsToXlm(bounty.paid_to_verifiers)} XLM</dd>
            <dt>Settlement / Refund receipt</dt>
            <dd>
              {bounty.settlement_receipt ? "Settlement #" + String(bounty.settlement_receipt) : ""}
              {bounty.refund_receipt ? "Refund #" + String(bounty.refund_receipt) : ""}
              {!bounty.settlement_receipt && !bounty.refund_receipt ? "—" : ""}
            </dd>
            <dt>Created</dt><dd>ledger {bounty.created_ledger} · {ts(bounty.created_at)}</dd>
          </dl>

          <div className="card" style={{ marginTop: 14 }}>
            <div className="label" style={{ marginBottom: 6 }}>In-Browser SHA-256 Off-Chain Artifact Cross-Checker</div>
            <input
              value={rawCheck}
              onChange={(e) => setRawCheck(e.target.value)}
              placeholder="Paste raw task spec, model output string, URI, or metrics JSON to recompute SHA-256 locally and match against on-chain hashes"
            />
            {computedHash && (
              <div style={{ marginTop: 8, fontSize: "0.85rem" }}>
                <div className="mono muted">SHA-256: {computedHash}</div>
                {hashMatches.length > 0 ? (
                  <div className="match-ok">✅ Matches on-chain: {hashMatches.join(", ")}</div>
                ) : (
                  <div className="match-none">No exact match in Bounty #{String(bounty.id)} hashes.</div>
                )}
              </div>
            )}
          </div>

          <h3>Submissions ({subs.length})</h3>
          {subs.length === 0 ? <p className="muted">No TRAIN submissions yet.</p> : (
            <table>
              <thead><tr><th>ID</th><th>Worker</th><th>Status</th><th>Approvals / Rejections</th><th>TRAIN receipt</th><th>Output hash</th></tr></thead>
              <tbody>
                {subs.map((s) => (
                  <tr key={String(s.id)}>
                    <td>#{String(s.id)}</td>
                    <td><Addr a={s.worker} /></td>
                    <td><span className={"pill " + SUB_STATUS[Number(s.status)]}>{SUB_STATUS[Number(s.status)]}</span></td>
                    <td>{s.approvals} / {s.rejections}</td>
                    <td>#{String(s.train_receipt)}</td>
                    <td className="mono" title={s.output_hash}>{short(s.output_hash, 8)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3>Receipt Chain: TRAIN → VERIFY → SETTLEMENT / REFUND ({receipts.length})</h3>
          {receipts.length === 0 ? <p className="muted">No receipts yet.</p> : (
            <div className="timeline">
              {receipts.map((r) => <ReceiptCard key={String(r.receipt_id)} r={r} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------- Reputation ----------------

interface RepRow {
  addr: string;
  votes: number;
  approvals: number;
  rejections: number;
  settled: number;
  earned: bigint;
}

interface WorkerRow {
  addr: string;
  submissions: number;
  settled: number;
  rejected: number;
  earned: bigint;
}

function Reputation({ bounties }: { bounties: Bounty[] }) {
  const [verifiers, setVerifiers] = useState<RepRow[]>([]);
  const [workers, setWorkers] = useState<WorkerRow[]>([]);
  const [source, setSource] = useState<"v2-profile" | "derived">("derived");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (bounties.length === 0) return;
      setLoading(true);
      try {
        const allReceipts = (await Promise.all(bounties.map((b) => client.listBountyReceipts(b.id)))).flat();
        const vSet = new Set<string>();
        const wSet = new Set<string>();
        for (const b of bounties) b.verifiers.forEach((v) => vSet.add(v));
        for (const r of allReceipts) {
          if (Number(r.kind) === ReceiptKind.Train) wSet.add(r.worker);
          if (Number(r.kind) === ReceiptKind.Verify) vSet.add(r.issuer);
        }

        // Try v2 on-chain profile endpoints first
        const vAddrs = Array.from(vSet);
        const wAddrs = Array.from(wSet);
        const firstVp = vAddrs.length > 0 ? await client.getVerifierProfile(vAddrs[0]) : null;

        if (firstVp !== null) {
          const vps = await Promise.all(vAddrs.map(async (addr) => ({ addr, p: await client.getVerifierProfile(addr) })));
          const wps = await Promise.all(wAddrs.map(async (addr) => ({ addr, p: await client.getWorkerProfile(addr) })));
          if (!alive) return;
          setSource("v2-profile");
          setVerifiers(
            vps.map(({ addr, p }) => ({
              addr,
              votes: Number(p?.total_votes ?? 0n),
              approvals: Number(p?.approvals ?? 0n),
              rejections: Number(p?.rejections ?? 0n),
              settled: Number(p?.settled_agreements ?? 0n),
              earned: p?.total_earned ?? 0n,
            }))
          );
          setWorkers(
            wps.map(({ addr, p }) => ({
              addr,
              submissions: Number(p?.submissions ?? 0n),
              settled: Number(p?.settled_bounties ?? 0n),
              rejected: Number(p?.rejected_submissions ?? 0n),
              earned: p?.total_earned ?? 0n,
            }))
          );
        } else {
          // Derive deterministically from live on-chain bounties & receipts (v1 compatibility)
          const vMap = new Map<string, RepRow>();
          const wMap = new Map<string, WorkerRow>();
          for (const a of vAddrs) vMap.set(a, { addr: a, votes: 0, approvals: 0, rejections: 0, settled: 0, earned: 0n });
          for (const a of wAddrs) wMap.set(a, { addr: a, submissions: 0, settled: 0, rejected: 0, earned: 0n });

          const bById = new Map(bounties.map((b) => [String(b.id), b]));
          for (const r of allReceipts) {
            const k = Number(r.kind);
            if (k === ReceiptKind.Train) {
              const row = wMap.get(r.worker) || { addr: r.worker, submissions: 0, settled: 0, rejected: 0, earned: 0n };
              row.submissions += 1;
              wMap.set(r.worker, row);
            } else if (k === ReceiptKind.Verify) {
              const row = vMap.get(r.issuer) || { addr: r.issuer, votes: 0, approvals: 0, rejections: 0, settled: 0, earned: 0n };
              row.votes += 1;
              if (r.approved) row.approvals += 1;
              else row.rejections += 1;
              vMap.set(r.issuer, row);
            } else if (k === ReceiptKind.Settlement) {
              const b = bById.get(String(r.bounty_id));
              if (b) {
                const wr = wMap.get(r.worker);
                if (wr) {
                  wr.settled += 1;
                  wr.earned += b.paid_to_worker;
                }
                const approvers = allReceipts.filter(
                  (x) => Number(x.kind) === ReceiptKind.Verify && x.submission_id === r.submission_id && x.approved
                );
                const share = approvers.length > 0 ? b.paid_to_verifiers / BigInt(approvers.length) : 0n;
                for (const a of approvers) {
                  const vr = vMap.get(a.issuer);
                  if (vr) {
                    vr.settled += 1;
                    vr.earned += share;
                  }
                }
              }
            }
          }
          if (!alive) return;
          setSource("derived");
          setVerifiers(Array.from(vMap.values()).sort((a, b) => Number(b.earned - a.earned)));
          setWorkers(Array.from(wMap.values()).sort((a, b) => Number(b.earned - a.earned)));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [bounties]);

  return (
    <>
      <div className="panel">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Verifier Reputation Leaderboard</h2>
          <span className="badge mono">
            Source: {source === "v2-profile" ? "on-chain VerifierProfile" : "derived from live receipts"}
          </span>
        </div>
        {loading && <p className="muted">Computing reputation from Testnet state…</p>}
        {verifiers.length === 0 && !loading ? (
          <p className="muted">No verifier activity yet.</p>
        ) : (
          <table style={{ marginTop: 12 }}>
            <thead>
              <tr><th>Verifier</th><th>Total Votes</th><th>Approvals</th><th>Rejections</th><th>Settled Agreements</th><th>Total Earned</th></tr>
            </thead>
            <tbody>
              {verifiers.map((v) => (
                <tr key={v.addr}>
                  <td><Addr a={v.addr} /></td>
                  <td>{v.votes}</td>
                  <td>{v.approvals}</td>
                  <td>{v.rejections}</td>
                  <td>{v.settled}</td>
                  <td>{stroopsToXlm(v.earned)} XLM</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <h2>Worker Reputation Leaderboard</h2>
        {workers.length === 0 && !loading ? (
          <p className="muted">No worker submissions yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Worker</th><th>Submissions</th><th>Settled Bounties</th><th>Rejected</th><th>Total Earned</th></tr>
            </thead>
            <tbody>
              {workers.map((w) => (
                <tr key={w.addr}>
                  <td><Addr a={w.addr} /></td>
                  <td>{w.submissions}</td>
                  <td>{w.settled}</td>
                  <td>{w.rejected}</td>
                  <td>{stroopsToXlm(w.earned)} XLM</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

// ---------------- Actions (Freighter + Copy-Ready CLI) ----------------

type TxState = { busy: boolean; hash?: string; ret?: string; err?: string };

function useWriter(address: string | null) {
  const [st, setSt] = useState<Record<string, TxState>>({});
  const run = async (key: string, method: string, args: ScArg[]) => {
    if (!address) {
      setSt((s) => ({ ...s, [key]: { busy: false, err: "Connect Freighter first." } }));
      return;
    }
    setSt((s) => ({ ...s, [key]: { busy: true } }));
    try {
      const prepared = await client.prepareWrite(address, method, args);
      const signed = await signTransaction(prepared.toXDR(), { networkPassphrase: NETWORK_PASSPHRASE, address });
      if (signed.error) throw new Error(typeof signed.error === "string" ? signed.error : JSON.stringify(signed.error));
      const out = await client.submitSigned(signed.signedTxXdr);
      setSt((s) => ({
        ...s,
        [key]: {
          busy: false,
          hash: out.hash,
          ret: JSON.stringify(out.returnValue, (_k, v) => (typeof v === "bigint" ? String(v) : v)),
        },
      }));
    } catch (e) {
      setSt((s) => ({ ...s, [key]: { busy: false, err: errMsg(e) } }));
    }
  };
  return { st, run };
}

function TxResult({ s }: { s?: TxState }) {
  if (!s) return null;
  if (s.busy) return <div className="result">⏳ Simulating, awaiting Freighter signature, submitting…</div>;
  if (s.err) return <div className="result bad error">{s.err}</div>;
  if (s.hash) return (
    <div className="result ok">
      ✅ Confirmed. Return value: <span className="mono">{s.ret}</span><br />
      <a href={explorerTx(s.hash)} target="_blank" rel="noreferrer" className="mono">{s.hash}</a>
    </div>
  );
  return null;
}

function Actions({ onDone }: { onDone: () => void }) {
  const [address, setAddress] = useState<string | null>(null);
  const [net, setNet] = useState<string>("");
  const [walletErr, setWalletErr] = useState("");
  const { st, run } = useWriter(address);

  const connect = async () => {
    setWalletErr("");
    try {
      const c = await isConnected();
      if (!c.isConnected) throw new Error("Freighter extension not detected. Install it from https://www.freighter.app and switch it to Testnet.");
      const acc = await requestAccess();
      if (acc.error || !acc.address) throw new Error("Freighter access denied.");
      const nd = await getNetworkDetails();
      setNet(nd.networkPassphrase === NETWORK_PASSPHRASE ? "Testnet" : nd.network || "unknown");
      setAddress(acc.address);
    } catch (e) {
      setWalletErr(errMsg(e));
    }
  };

  const [token, setToken] = useState(XLM_SAC_ID);
  const [amount, setAmount] = useState("50");
  const [taskSpec, setTaskSpec] = useState("");
  const [verifiers, setVerifiers] = useState("");
  const [quorum, setQuorum] = useState("2");
  const [feeBps, setFeeBps] = useState("1000");
  const [submitH, setSubmitH] = useState("24");
  const [verifyH, setVerifyH] = useState("48");

  const [sBid, setSBid] = useState("1");
  const [outH, setOutH] = useState("");
  const [artH, setArtH] = useState("");
  const [metH, setMetH] = useState("");

  const [vBid, setVBid] = useState("1");
  const [approved, setApproved] = useState("true");
  const [proofH, setProofH] = useState("");
  const [notesH, setNotesH] = useState("");

  const [rBid, setRBid] = useState("1");
  const [cBid, setCBid] = useState("1");

  const run0 = async (k: string) => {
    try {
      if (k === "create") {
        const now = Math.floor(Date.now() / 1000);
        const vs = verifiers.split(/[\s,]+/).map((v) => v.trim()).filter(Boolean);
        await run("create", "create_bounty", [
          { type: "address", value: address! },
          { type: "address", value: token.trim() },
          { type: "i128", value: xlmToStroops(amount) },
          { type: "bytes32", value: taskSpec },
          { type: "addresses", value: vs },
          { type: "u32", value: Number(quorum) },
          { type: "u32", value: Number(feeBps) },
          { type: "u64", value: BigInt(now + Math.round(Number(submitH) * 3600)) },
          { type: "u64", value: BigInt(now + Math.round(Number(verifyH) * 3600)) },
        ]);
      } else if (k === "submit") {
        await run("submit", "submit_result", [
          { type: "address", value: address! },
          { type: "u64", value: BigInt(sBid) },
          { type: "bytes32", value: outH },
          { type: "bytes32", value: artH },
          { type: "bytes32", value: metH },
        ]);
      } else if (k === "verify") {
        await run("verify", "verify", [
          { type: "address", value: address! },
          { type: "u64", value: BigInt(vBid) },
          { type: "bool", value: approved === "true" },
          { type: "bytes32", value: proofH },
          { type: "bytes32", value: notesH },
        ]);
      } else if (k === "refund") {
        await run("refund", "refund_expired", [
          { type: "address", value: address! },
          { type: "u64", value: BigInt(rBid) },
        ]);
      } else if (k === "cancel") {
        await run("cancel", "cancel_bounty", [
          { type: "address", value: address! },
          { type: "u64", value: BigInt(cBid) },
        ]);
      }
    } catch (e) {
      window.setTimeout(() => alert(errMsg(e)), 0);
    }
    onDone();
  };

  const caller = address || "<YOUR_STELLAR_ADDRESS>";
  const safeStroops = (() => {
    try { return String(xlmToStroops(amount)); } catch { return "500000000"; }
  })();
  const vsList = verifiers.split(/[\s,]+/).map((v) => v.trim()).filter(Boolean);
  const vsJson = JSON.stringify(vsList.length ? vsList : ["<VERIFIER_1>", "<VERIFIER_2>"]);

  return (
    <>
      <div className="panel">
        <h2>Freighter Wallet (Testnet) &amp; CLI Parity</h2>
        <div className="row">
          <button onClick={connect}>{address ? "Reconnect Freighter" : "Connect Freighter"}</button>
          {address ? (
            <span>Connected: <Addr a={address} /> · network: <b className={net === "Testnet" ? "ok-text" : "error"}>{net}</b></span>
          ) : (
            <span className="muted">No Freighter? Every card below generates a copy-ready stellar CLI command.</span>
          )}
          {address && (
            <a href={"https://friendbot.stellar.org/?addr=" + address} target="_blank" rel="noreferrer">Fund with Friendbot ↗</a>
          )}
        </div>
        {net && net !== "Testnet" && <p className="error">Freighter is not on Testnet. Switch network in Freighter before signing.</p>}
        {walletErr && <p className="error">{walletErr}</p>}
      </div>

      <div className="grid forms">
        <div className="panel">
          <h2>1 · Create Bounty (Escrow)</h2>
          <label>Token SAC address</label>
          <input className="mono" value={token} onChange={(e) => setToken(e.target.value)} />
          <label>Amount (XLM)</label>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} />
          <HashField label="Task spec hash" value={taskSpec} set={setTaskSpec} />
          <label>Verifier addresses (comma or newline separated)</label>
          <textarea rows={2} className="mono" value={verifiers} onChange={(e) => setVerifiers(e.target.value)} />
          <div className="row">
            <div style={{ flex: 1 }}><label>Quorum</label><input type="number" min={1} value={quorum} onChange={(e) => setQuorum(e.target.value)} /></div>
            <div style={{ flex: 1 }}><label>Verifier fee (bps, ≤ 5000)</label><input type="number" min={0} max={5000} value={feeBps} onChange={(e) => setFeeBps(e.target.value)} /></div>
          </div>
          <div className="row">
            <div style={{ flex: 1 }}><label>Submit window (hours)</label><input type="number" min={1} value={submitH} onChange={(e) => setSubmitH(e.target.value)} /></div>
            <div style={{ flex: 1 }}><label>Verify window (hours)</label><input type="number" min={1} value={verifyH} onChange={(e) => setVerifyH(e.target.value)} /></div>
          </div>
          <div style={{ marginTop: 12 }}><button disabled={!address || st.create?.busy} onClick={() => run0("create")}>create_bounty</button></div>
          <TxResult s={st.create} />
          <CopyCli cmd={`stellar contract invoke --id ${CONTRACT_ID} --source requester --network testnet -- create_bounty --requester ${caller} --token ${token} --amount ${safeStroops} --task_spec_hash ${taskSpec || "<64_HEX>"} --verifiers '${vsJson}' --quorum ${quorum} --verifier_fee_bps ${feeBps} --submit_deadline $(( $(date +%s) + ${Math.round(Number(submitH) * 3600)} )) --verify_deadline $(( $(date +%s) + ${Math.round(Number(verifyH) * 3600)} ))`} />
        </div>

        <div className="panel">
          <h2 style={{ color: "var(--train)" }}>2 · Submit Result (TRAIN)</h2>
          <label>Bounty ID</label>
          <input type="number" min={1} value={sBid} onChange={(e) => setSBid(e.target.value)} />
          <HashField label="Output hash" value={outH} set={setOutH} />
          <HashField label="Artifact URI hash" value={artH} set={setArtH} />
          <HashField label="Metrics hash" value={metH} set={setMetH} />
          <div style={{ marginTop: 12 }}><button disabled={!address || st.submit?.busy} onClick={() => run0("submit")}>submit_result</button></div>
          <TxResult s={st.submit} />
          <CopyCli cmd={`stellar contract invoke --id ${CONTRACT_ID} --source worker --network testnet -- submit_result --worker ${caller} --bounty_id ${sBid} --output_hash ${outH || "<64_HEX>"} --artifact_uri_hash ${artH || "<64_HEX>"} --metrics_hash ${metH || "<64_HEX>"}`} />
        </div>

        <div className="panel">
          <h2 style={{ color: "var(--verify)" }}>3 · Verify (VERIFY)</h2>
          <label>Bounty ID</label>
          <input type="number" min={1} value={vBid} onChange={(e) => setVBid(e.target.value)} />
          <label>Verdict</label>
          <select value={approved} onChange={(e) => setApproved(e.target.value)}>
            <option value="true">Approve</option>
            <option value="false">Reject</option>
          </select>
          <HashField label="Proof hash" value={proofH} set={setProofH} />
          <HashField label="Notes hash" value={notesH} set={setNotesH} />
          <div style={{ marginTop: 12 }}><button disabled={!address || st.verify?.busy} onClick={() => run0("verify")}>verify</button></div>
          <TxResult s={st.verify} />
          <CopyCli cmd={`stellar contract invoke --id ${CONTRACT_ID} --source verifier --network testnet -- verify --verifier ${caller} --bounty_id ${vBid} --approved ${approved} --proof_hash ${proofH || "<64_HEX>"} --notes_hash ${notesH || "<64_HEX>"}`} />
        </div>

        <div className="panel">
          <h2>4 · Safety Paths: Refund Expired &amp; Cancel</h2>
          <p className="muted">Reclaim escrowed XLM with an immutable Refund receipt after verify_deadline, or cancel immediately before any worker submits (v2).</p>
          <label>Refund Expired — Bounty ID</label>
          <input type="number" min={1} value={rBid} onChange={(e) => setRBid(e.target.value)} />
          <div style={{ marginTop: 8 }}><button disabled={!address || st.refund?.busy} onClick={() => run0("refund")}>refund_expired</button></div>
          <TxResult s={st.refund} />
          <CopyCli cmd={`stellar contract invoke --id ${CONTRACT_ID} --source requester --network testnet -- refund_expired --requester ${caller} --bounty_id ${rBid}`} />

          <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "16px 0" }} />
          <label>Cancel Unsubmitted Bounty — Bounty ID (v2)</label>
          <input type="number" min={1} value={cBid} onChange={(e) => setCBid(e.target.value)} />
          <div style={{ marginTop: 8 }}><button className="secondary" disabled={!address || st.cancel?.busy} onClick={() => run0("cancel")}>cancel_bounty</button></div>
          <TxResult s={st.cancel} />
          <CopyCli cmd={`stellar contract invoke --id ${CONTRACT_ID} --source requester --network testnet -- cancel_bounty --requester ${caller} --bounty_id ${cBid}`} />
        </div>
      </div>
    </>
  );
}

// ---------------- App ----------------

export default function App() {
  const [tab, setTab] = useState<"dash" | "explore" | "rep" | "actions">("dash");
  const [stats, setStats] = useState<Stats | null>(null);
  const [bounties, setBounties] = useState<Bounty[]>([]);
  const [health, setHealth] = useState<NetworkHealth | null>(null);
  const [err, setErr] = useState("");

  const refresh = useCallback(async () => {
    try {
      const [h, st] = await Promise.all([client.getNetworkHealth(), client.getStats()]);
      setHealth(h);
      setStats(st);
      const bs = await client.listBounties(1, 20);
      setBounties(bs);
      setErr("");
    } catch (e) {
      setErr(errMsg(e));
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, 20000);
    return () => window.clearInterval(t);
  }, [refresh]);

  return (
    <div className="wrap">
      <header className="top">
        <div className="brand">
          <h1>OrbitReceipt</h1>
          <p>Verifiable compute bounty escrow, TRAIN / VERIFY / REFUND receipts &amp; reputation on Stellar Soroban</p>
        </div>
        <div className="badges">
          <span className="badge mono" title={RPC_URL}>
            <span className={"dot " + (health && !err ? "live" : "warn")} />
            {health && !err ? `Testnet #${health.latestLedger} · ${health.latencyMs}ms` : "Testnet RPC connecting…"}
          </span>
          <span className="badge mono" title={CONTRACT_ID}>
            Contract <a href={explorerContract(CONTRACT_ID)} target="_blank" rel="noreferrer">{short(CONTRACT_ID, 6)} ↗ Expert</a>
            {" · "}
            <a href={labContract(CONTRACT_ID)} target="_blank" rel="noreferrer">Lab ↗</a>
          </span>
        </div>
      </header>

      {err && (
        <div className="banner-warn">
          Live Testnet RPC warning: {err}. Click Refresh to retry.
        </div>
      )}

      <nav className="tabs">
        <button className={"tab " + (tab === "dash" ? "active" : "")} onClick={() => setTab("dash")}>Dashboard</button>
        <button className={"tab " + (tab === "explore" ? "active" : "")} onClick={() => setTab("explore")}>Bounty Explorer &amp; Receipts</button>
        <button className={"tab " + (tab === "rep" ? "active" : "")} onClick={() => setTab("rep")}>Reputation</button>
        <button className={"tab " + (tab === "actions" ? "active" : "")} onClick={() => setTab("actions")}>Actions (Freighter + CLI)</button>
      </nav>

      {tab === "dash" && <Dashboard stats={stats} bounties={bounties} refresh={refresh} />}
      {tab === "explore" && <Explorer stats={stats} />}
      {tab === "rep" && <Reputation bounties={bounties} />}
      {tab === "actions" && <Actions onDone={refresh} />}

      <footer>
        OrbitReceipt v2 · built for Stellar Hacks: Full Orbit · MIT License · judges can inspect and verify all live state without a wallet.
      </footer>
    </div>
  );
}

export { BountyStatus, SubmissionStatus, ReceiptKind };
