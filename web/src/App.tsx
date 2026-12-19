import { useCallback, useEffect, useMemo, useState } from "react";
import {
  isConnected,
  getNetworkDetails,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import {
  Bounty,
  BountyStatus,
  CONTRACT_ID,
  OrbitClient,
  RPC_URL,
  ReceiptKind,
  Stats,
  Submission,
  SubmissionStatus,
  VerificationReceipt,
  XLM_SAC_ID,
  NETWORK_PASSPHRASE,
  ScArg,
  explorerAccount,
  explorerContract,
  explorerTx,
  labContract,
  sha256Hex,
  stroopsToXlm,
  xlmToStroops,
} from "./orbit";

const client = new OrbitClient();

const BOUNTY_STATUS = ["Open", "Submitted", "Settled", "Refunded"];
const SUB_STATUS = ["Pending", "Approved", "Rejected"];
const KIND = ["TRAIN", "VERIFY", "Settlement"];

const short = (s: string, n = 6) => (s.length > n * 2 + 1 ? s.slice(0, n) + "…" + s.slice(-n) : s);
const ts = (t: bigint) => new Date(Number(t) * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Addr({ a }: { a: string }) {
  const href = a.startsWith("C") ? explorerContract(a) : explorerAccount(a);
  return (
    <a className="mono" href={href} target="_blank" rel="noreferrer" title={a}>
      {short(a, 8)}
    </a>
  );
}

function HashHelper({ onHash }: { onHash: (hex: string) => void }) {
  const [text, setText] = useState("");
  return (
    <div className="hashrow" style={{ marginTop: 4 }}>
      <input placeholder="SHA-256 helper: paste plain text / URI / JSON" value={text} onChange={(e) => setText(e.target.value)} />
      <button
        type="button"
        className="secondary"
        disabled={!text}
        onClick={async () => onHash(await sha256Hex(text))}
      >
        hash →
      </button>
    </div>
  );
}

function HashField({ label, value, set }: { label: string; value: string; set: (v: string) => void }) {
  return (
    <>
      <label>{label} (32-byte hex)</label>
      <input className="mono" value={value} onChange={(e) => set(e.target.value.trim())} placeholder="64 hex chars" />
      <HashHelper onHash={set} />
    </>
  );
}

// ---------------- Receipt card ----------------

function ReceiptCard({ r }: { r: VerificationReceipt }) {
  const [digest, setDigest] = useState<string>("");
  const [expected, setExpected] = useState<string>("");
  const [res, setRes] = useState<{ ok: boolean; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const k = Number(r.kind);

  useEffect(() => {
    client.getReceiptDigest(r.receipt_id).then(setDigest).catch(() => setDigest(""));
  }, [r.receipt_id]);

  const verify = async () => {
    setBusy(true);
    setRes(null);
    try {
      const exp = expected.trim() ? expected.trim() : null;
      const ok = await client.verifyReceiptIntegrity(r.receipt_id, exp);
      setRes({
        ok,
        msg: ok
          ? "verify_receipt_integrity(" + r.receipt_id + ", " + (exp ? "expected_digest" : "None") + ") = true — on-chain links, TRAIN linkage" + (k === 2 ? ", composite SHA-256" : "") + " and digest all check out."
          : "verify_receipt_integrity returned false — receipt does not match the expected digest or linkage.",
      });
    } catch (e) {
      setRes({ ok: false, msg: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  const verdict = k === 0 ? "commitment recorded" : r.approved ? (k === 2 ? "settled" : "approved") : "rejected";

  return (
    <div className={"receipt k" + k}>
      <div className="head">
        <div>
          <span className={"kind k" + k}>#{String(r.receipt_id)} {KIND[k]}</span>{" "}
          <span className="muted">· submission #{String(r.submission_id)} · linked TRAIN receipt #{String(r.train_receipt_id)}</span>
        </div>
        <span className={"pill " + (k === 0 ? "Open" : r.approved ? "Approved" : "Rejected")}>{verdict}</span>
      </div>
      <dl className="kv" style={{ marginTop: 10 }}>
        <dt>Issuer</dt><dd><Addr a={r.issuer} />{k === 2 ? <span className="muted"> (contract)</span> : null}</dd>
        <dt>Worker</dt><dd><Addr a={r.worker} /></dd>
        <dt>{k === 0 ? "Output hash" : k === 1 ? "Proof hash" : "Composite proof"}</dt><dd className="mono">{r.proof_hash}</dd>
        <dt>{k === 0 ? "Metrics hash" : k === 1 ? "Notes hash" : "Artifact URI hash"}</dt><dd className="mono">{r.notes_hash}</dd>
        <dt>Approvals / rejections</dt><dd>{r.approvals_after} / {r.rejections_after}</dd>
        <dt>Ledger · time</dt><dd>{r.ledger} · {ts(r.timestamp)}</dd>
        <dt>SHA-256 digest</dt><dd className="mono">{digest || "…"}</dd>
      </dl>
      <div className="row" style={{ marginTop: 10 }}>
        <input
          className="mono"
          style={{ flex: 1, minWidth: 220 }}
          placeholder="optional expected digest (64 hex) — leave blank for structural check"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
        />
        {digest && <button className="secondary" onClick={() => setExpected(digest)}>use on-chain digest</button>}
        <button onClick={verify} disabled={busy}>{busy ? "Checking…" : "Verify Integrity On-Chain"}</button>
      </div>
      {res && <div className={"result " + (res.ok ? "ok" : "bad")}>{res.ok ? "✅ " : "❌ "}{res.msg}</div>}
    </div>
  );
}

// ---------------- Dashboard ----------------

function Dashboard({ stats, refresh }: { stats: Stats | null; refresh: () => void }) {
  const cards: [string, string][] = stats
    ? [
        ["Total Bounties", String(stats.bounties)],
        ["Settled", String(stats.settled)],
        ["Refunded", String(stats.refunded)],
        ["Total Escrowed", stroopsToXlm(stats.total_escrowed) + " XLM"],
        ["Total Paid Out", stroopsToXlm(stats.total_paid_out) + " XLM"],
        ["On-Chain Receipts", String(stats.receipts)],
      ]
    : [];
  return (
    <>
      <div className="panel">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Live On-Chain Stats <span className="muted" style={{ fontWeight: 400 }}>· get_stats() via Soroban RPC</span></h2>
          <button className="secondary" onClick={refresh}>Refresh</button>
        </div>
        <div className="grid stats" style={{ marginTop: 14 }}>
          {stats
            ? cards.map(([l, v]) => (
                <div className="card" key={l}>
                  <div className="label">{l}</div>
                  <div className="value">{v}</div>
                </div>
              ))
            : <div className="muted">Loading live state…</div>}
        </div>
      </div>
      <div className="panel">
        <h2>How OrbitReceipt Works</h2>
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))" }}>
          <div className="card"><div className="label">1 · Escrow</div><p><b>create_bounty</b> locks SAC tokens (XLM) with a task spec hash, an independent verifier set, approval quorum, verifier fee and deadlines.</p></div>
          <div className="card"><div className="label" style={{ color: "var(--train)" }}>2 · TRAIN</div><p><b>submit_result</b> records the worker's immutable TRAIN commitment (output, artifact URI and metrics hashes). Verifiers cannot submit.</p></div>
          <div className="card"><div className="label" style={{ color: "var(--verify)" }}>3 · VERIFY</div><p><b>verify</b> records each independent verifier's attestation, linked to the TRAIN receipt. One vote per verifier; unauthorized verifiers are rejected.</p></div>
          <div className="card"><div className="label" style={{ color: "var(--settle)" }}>4 · Settlement</div><p>At quorum the escrow pays the worker and splits the verifier fee among approvers, and a composite Settlement receipt commits to SHA-256 over the TRAIN + VERIFY digests.</p></div>
        </div>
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

  const load = useCallback(async (bid: number) => {
    setLoading(true);
    setErr("");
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

  const ids = useMemo(() => {
    const n = stats ? Number(stats.bounties) : 1;
    return Array.from({ length: Math.max(n, 1) }, (_, i) => i + 1);
  }, [stats]);

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Bounty Explorer & Receipt Chain Inspector</h2>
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
          <h3>Bounty #{String(bounty.id)} <span className={"pill " + BOUNTY_STATUS[Number(bounty.status)]}>{BOUNTY_STATUS[Number(bounty.status)]}</span></h3>
          <dl className="kv">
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
            <dt>Settlement receipt</dt><dd>{bounty.settlement_receipt ? "#" + String(bounty.settlement_receipt) : "—"}</dd>
            <dt>Created</dt><dd>ledger {bounty.created_ledger} · {ts(bounty.created_at)}</dd>
          </dl>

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

          <h3>Receipt Chain: TRAIN → VERIFY → Settlement ({receipts.length})</h3>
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

// ---------------- Actions (Freighter) ----------------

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
      setSt((s) => ({ ...s, [key]: { busy: false, hash: out.hash, ret: JSON.stringify(out.returnValue, (_k, v) => (typeof v === "bigint" ? String(v) : v)) } }));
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

  // create_bounty
  const [token, setToken] = useState(XLM_SAC_ID);
  const [amount, setAmount] = useState("50");
  const [taskSpec, setTaskSpec] = useState("");
  const [verifiers, setVerifiers] = useState("");
  const [quorum, setQuorum] = useState("2");
  const [feeBps, setFeeBps] = useState("1000");
  const [submitH, setSubmitH] = useState("24");
  const [verifyH, setVerifyH] = useState("48");

  // submit_result
  const [sBid, setSBid] = useState("1");
  const [outH, setOutH] = useState("");
  const [artH, setArtH] = useState("");
  const [metH, setMetH] = useState("");

  // verify
  const [vBid, setVBid] = useState("1");
  const [approved, setApproved] = useState("true");
  const [proofH, setProofH] = useState("");
  const [notesH, setNotesH] = useState("");

  // refund
  const [rBid, setRBid] = useState("1");

  const done = (k: string) => async () => { await run0(k); };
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
      }
    } catch (e) {
      // input validation errors are surfaced via alert-free inline text
      window.setTimeout(() => alert(errMsg(e)), 0);
    }
    onDone();
  };

  return (
    <>
      <div className="panel">
        <h2>Freighter Wallet (Testnet)</h2>
        <div className="row">
          <button onClick={connect}>{address ? "Reconnect Freighter" : "Connect Freighter"}</button>
          {address ? (
            <span>Connected: <Addr a={address} /> · network: <b className={net === "Testnet" ? "ok-text" : "error"}>{net}</b></span>
          ) : (
            <span className="muted">Not connected. Read-only tabs work without a wallet.</span>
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
          <textarea rows={3} className="mono" value={verifiers} onChange={(e) => setVerifiers(e.target.value)} />
          <div className="row">
            <div style={{ flex: 1 }}><label>Quorum</label><input type="number" min={1} value={quorum} onChange={(e) => setQuorum(e.target.value)} /></div>
            <div style={{ flex: 1 }}><label>Verifier fee (bps, ≤ 5000)</label><input type="number" min={0} max={5000} value={feeBps} onChange={(e) => setFeeBps(e.target.value)} /></div>
          </div>
          <div className="row">
            <div style={{ flex: 1 }}><label>Submit window (hours)</label><input type="number" min={1} value={submitH} onChange={(e) => setSubmitH(e.target.value)} /></div>
            <div style={{ flex: 1 }}><label>Verify window (hours)</label><input type="number" min={1} value={verifyH} onChange={(e) => setVerifyH(e.target.value)} /></div>
          </div>
          <div style={{ marginTop: 12 }}><button disabled={!address || st.create?.busy} onClick={done("create")}>create_bounty</button></div>
          <TxResult s={st.create} />
        </div>

        <div className="panel">
          <h2 style={{ color: "var(--train)" }}>2 · Submit Result (TRAIN)</h2>
          <label>Bounty ID</label>
          <input type="number" min={1} value={sBid} onChange={(e) => setSBid(e.target.value)} />
          <HashField label="Output hash" value={outH} set={setOutH} />
          <HashField label="Artifact URI hash" value={artH} set={setArtH} />
          <HashField label="Metrics hash" value={metH} set={setMetH} />
          <div style={{ marginTop: 12 }}><button disabled={!address || st.submit?.busy} onClick={done("submit")}>submit_result</button></div>
          <TxResult s={st.submit} />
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
          <div style={{ marginTop: 12 }}><button disabled={!address || st.verify?.busy} onClick={done("verify")}>verify</button></div>
          <TxResult s={st.verify} />
        </div>

        <div className="panel">
          <h2>4 · Refund Expired</h2>
          <p className="muted">Requester reclaims escrow after the verification deadline if the bounty was not settled.</p>
          <label>Bounty ID</label>
          <input type="number" min={1} value={rBid} onChange={(e) => setRBid(e.target.value)} />
          <div style={{ marginTop: 12 }}><button disabled={!address || st.refund?.busy} onClick={done("refund")}>refund_expired</button></div>
          <TxResult s={st.refund} />
        </div>
      </div>
    </>
  );
}

// ---------------- App ----------------

export default function App() {
  const [tab, setTab] = useState<"dash" | "explore" | "actions">("dash");
  const [stats, setStats] = useState<Stats | null>(null);
  const [err, setErr] = useState("");

  const refresh = useCallback(async () => {
    try {
      setStats(await client.getStats());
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
          <p>Verifiable compute bounty escrow with independent TRAIN / VERIFY receipts on Stellar Soroban</p>
        </div>
        <div className="badges">
          <span className="badge">● Stellar Testnet</span>
          <span className="badge mono" title={CONTRACT_ID}>
            Contract <a href={explorerContract(CONTRACT_ID)} target="_blank" rel="noreferrer">{short(CONTRACT_ID, 6)} ↗ Expert</a>
            {" · "}
            <a href={labContract(CONTRACT_ID)} target="_blank" rel="noreferrer">Lab ↗</a>
          </span>
          <span className="badge mono" title={RPC_URL}>RPC soroban-testnet</span>
        </div>
      </header>
      {err && <p className="error">RPC error: {err}</p>}
      <nav className="tabs">
        <button className={"tab " + (tab === "dash" ? "active" : "")} onClick={() => setTab("dash")}>Dashboard</button>
        <button className={"tab " + (tab === "explore" ? "active" : "")} onClick={() => setTab("explore")}>Bounty Explorer & Receipts</button>
        <button className={"tab " + (tab === "actions" ? "active" : "")} onClick={() => setTab("actions")}>Actions (Freighter)</button>
      </nav>
      {tab === "dash" && <Dashboard stats={stats} refresh={refresh} />}
      {tab === "explore" && <Explorer stats={stats} />}
      {tab === "actions" && <Actions onDone={refresh} />}
      <footer>
        OrbitReceipt · built for Stellar Hacks: Full Orbit · MIT License · judges can inspect all live state without a wallet.
      </footer>
    </div>
  );
}

export { BountyStatus, SubmissionStatus, ReceiptKind };
