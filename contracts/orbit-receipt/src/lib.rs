#![no_std]
//! OrbitReceipt v2 — Verifiable Compute Bounty Escrow, Independent Verification Receipts
//! & On-Chain Verifier/Worker Reputation on Stellar Soroban.
//!
//! Workflow (TRAIN / VERIFY / SETTLE or REFUND):
//!
//! 1. Requester (`create_bounty`): locks SAC/SEP-41 tokens in escrow, fixes task spec hash,
//!    independent verifier set, approval quorum, verifier reward split, and deadlines. Can call
//!    `cancel_bounty` before any worker submits to reclaim escrow immediately with a Refund receipt.
//! 2. Worker (`submit_result`): commits TRAIN output/artifact/metrics hashes; records a Train
//!    receipt on-chain and updates `WorkerProfile`.
//! 3. Verifiers (`verify`): submits VERIFY attestation (approved/rejected, proof/notes hashes);
//!    records an immutable Verify receipt linked to the TRAIN receipt and updates `VerifierProfile`.
//! 4. Settlement: once approval quorum is reached, escrow settles deterministically (worker payout
//!    plus equal split of the verifier reward among approving verifiers), records a composite
//!    Settlement receipt, and updates earnings and settled agreements. If approval becomes
//!    mathematically impossible, the submission is Rejected and the bounty reopens before `submit_deadline`.
//! 5. Refund: after `verify_deadline` without settlement, requester calls `refund_expired` to
//!    reclaim escrowed tokens with an immutable Refund receipt linked to the latest TRAIN receipt.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env, Vec,
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BountyStatus {
    /// Escrowed, waiting for a TRAIN submission (initial or after a rejection).
    Open = 0,
    /// A TRAIN submission is locked and awaiting VERIFY attestations.
    Submitted = 1,
    /// Approval quorum reached; escrow paid out. Terminal.
    Settled = 2,
    /// Verification deadline passed without settlement; escrow returned to requester. Terminal.
    Refunded = 3,
    /// Cancelled by requester before any submission; escrow returned immediately. Terminal.
    Cancelled = 4,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SubmissionStatus {
    Pending = 0,
    Approved = 1,
    Rejected = 2,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReceiptKind {
    /// Worker TRAIN commitment.
    Train = 0,
    /// Independent verifier VERIFY attestation.
    Verify = 1,
    /// Composite receipt emitted at settlement.
    Settlement = 2,
    /// Terminal receipt emitted on timeout refund or pre-submission cancellation.
    Refund = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bounty {
    pub id: u64,
    pub requester: Address,
    pub token: Address,
    pub amount: i128,
    pub task_spec_hash: BytesN<32>,
    pub verifiers: Vec<Address>,
    pub quorum: u32,
    pub verifier_fee_bps: u32,
    pub submit_deadline: u64,
    pub verify_deadline: u64,
    pub status: BountyStatus,
    /// Latest submission id (0 = none).
    pub current_submission: u64,
    pub submission_count: u32,
    pub created_ledger: u32,
    pub created_at: u64,
    /// Receipt id of the Settlement receipt once settled (0 otherwise).
    pub settlement_receipt: u64,
    /// Receipt id of the Refund receipt once refunded or cancelled (0 otherwise).
    pub refund_receipt: u64,
    pub paid_to_worker: i128,
    pub paid_to_verifiers: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Submission {
    pub id: u64,
    pub bounty_id: u64,
    pub worker: Address,
    pub output_hash: BytesN<32>,
    pub artifact_uri_hash: BytesN<32>,
    pub metrics_hash: BytesN<32>,
    pub train_receipt: u64,
    pub status: SubmissionStatus,
    pub approvals: u32,
    pub rejections: u32,
    pub submitted_ledger: u32,
    pub submitted_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerificationReceipt {
    pub receipt_id: u64,
    pub kind: ReceiptKind,
    pub bounty_id: u64,
    pub submission_id: u64,
    /// Links VERIFY / SETTLEMENT / REFUND receipts back to the originating TRAIN receipt (0 if none).
    pub train_receipt_id: u64,
    pub worker: Address,
    /// Worker for Train, verifier for Verify, contract for Settlement / Refund.
    pub issuer: Address,
    pub approved: bool,
    /// output_hash (Train), verifier proof_hash (Verify), composite_digest (Settlement / linked Refund),
    /// or task_spec_hash (unsubmitted Refund).
    pub proof_hash: BytesN<32>,
    /// metrics_hash (Train), notes_hash (Verify), artifact_uri_hash (Settlement), task_spec_hash (Refund).
    pub notes_hash: BytesN<32>,
    pub approvals_after: u32,
    pub rejections_after: u32,
    pub ledger: u32,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifierProfile {
    pub total_votes: u64,
    pub approvals: u64,
    pub rejections: u64,
    pub settled_agreements: u64,
    pub total_earned: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorkerProfile {
    pub submissions: u64,
    pub settled_bounties: u64,
    pub rejected_submissions: u64,
    pub total_earned: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    pub bounties: u64,
    pub submissions: u64,
    pub receipts: u64,
    pub settled: u64,
    pub refunded: u64,
    pub cancelled: u64,
    pub total_escrowed: i128,
    pub total_paid_out: i128,
    pub total_refunded: i128,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    NextBounty,
    NextSubmission,
    NextReceipt,
    Stats,
    Bounty(u64),
    Submission(u64),
    Receipt(u64),
    BountyReceipts(u64),
    BountySubmissions(u64),
    /// (submission_id, verifier) -> receipt id
    Vote(u64, Address),
    VerifierProfile(Address),
    WorkerProfile(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    NoVerifiers = 2,
    TooManyVerifiers = 3,
    DuplicateVerifier = 4,
    InvalidQuorum = 5,
    InvalidFeeBps = 6,
    InvalidDeadlines = 7,
    BountyNotFound = 8,
    SubmissionNotFound = 9,
    ReceiptNotFound = 10,
    BountyNotOpen = 11,
    BountyNotSubmitted = 12,
    SubmitDeadlinePassed = 13,
    VerifyDeadlinePassed = 14,
    VerifyDeadlineNotReached = 15,
    UnauthorizedVerifier = 16,
    VerifierIsWorker = 17,
    AlreadyVoted = 18,
    NotRequester = 19,
    AlreadyFinalized = 20,
    CannotCancelAfterSubmission = 21,
    Overflow = 22,
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyCreated {
    #[topic]
    pub bounty_id: u64,
    #[topic]
    pub requester: Address,
    pub amount: i128,
    pub quorum: u32,
    pub verifier_count: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TrainSubmitted {
    #[topic]
    pub bounty_id: u64,
    #[topic]
    pub worker: Address,
    pub submission_id: u64,
    pub train_receipt_id: u64,
    pub output_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifyReceiptIssued {
    #[topic]
    pub bounty_id: u64,
    #[topic]
    pub verifier: Address,
    pub receipt_id: u64,
    pub submission_id: u64,
    pub train_receipt_id: u64,
    pub approved: bool,
    pub proof_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubmissionRejected {
    #[topic]
    pub bounty_id: u64,
    pub submission_id: u64,
    pub approvals: u32,
    pub rejections: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountySettled {
    #[topic]
    pub bounty_id: u64,
    #[topic]
    pub worker: Address,
    pub settlement_receipt_id: u64,
    pub paid_to_worker: i128,
    pub paid_to_verifiers: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyRefunded {
    #[topic]
    pub bounty_id: u64,
    #[topic]
    pub requester: Address,
    pub refund_receipt_id: u64,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BountyCancelled {
    #[topic]
    pub bounty_id: u64,
    #[topic]
    pub requester: Address,
    pub refund_receipt_id: u64,
    pub amount: i128,
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

const DAY_LEDGERS: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 30 * DAY_LEDGERS;
const BUMP_TO: u32 = 120 * DAY_LEDGERS;
pub const MAX_VERIFIERS: u32 = 15;
pub const MAX_FEE_BPS: u32 = 5_000;
pub const MAX_PAGE_LIMIT: u32 = 50;

fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    env.storage()
        .persistent()
        .extend_ttl(key, BUMP_THRESHOLD, BUMP_TO);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(BUMP_THRESHOLD, BUMP_TO);
}

fn next_id(env: &Env, key: DataKey) -> u64 {
    let id: u64 = env.storage().instance().get(&key).unwrap_or(1);
    env.storage().instance().set(&key, &(id + 1));
    bump_instance(env);
    id
}

fn load_stats(env: &Env) -> Stats {
    env.storage()
        .instance()
        .get(&DataKey::Stats)
        .unwrap_or(Stats {
            bounties: 0,
            submissions: 0,
            receipts: 0,
            settled: 0,
            refunded: 0,
            cancelled: 0,
            total_escrowed: 0,
            total_paid_out: 0,
            total_refunded: 0,
        })
}

fn save_stats(env: &Env, s: &Stats) {
    env.storage().instance().set(&DataKey::Stats, s);
    bump_instance(env);
}

fn load_bounty(env: &Env, id: u64) -> Result<Bounty, Error> {
    let key = DataKey::Bounty(id);
    let b: Bounty = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::BountyNotFound)?;
    bump(env, &key);
    Ok(b)
}

fn save_bounty(env: &Env, b: &Bounty) {
    let key = DataKey::Bounty(b.id);
    env.storage().persistent().set(&key, b);
    bump(env, &key);
}

fn load_submission(env: &Env, id: u64) -> Result<Submission, Error> {
    let key = DataKey::Submission(id);
    let s: Submission = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::SubmissionNotFound)?;
    bump(env, &key);
    Ok(s)
}

fn save_submission(env: &Env, s: &Submission) {
    let key = DataKey::Submission(s.id);
    env.storage().persistent().set(&key, s);
    bump(env, &key);
}

fn load_verifier_profile(env: &Env, addr: &Address) -> VerifierProfile {
    let key = DataKey::VerifierProfile(addr.clone());
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(VerifierProfile {
            total_votes: 0,
            approvals: 0,
            rejections: 0,
            settled_agreements: 0,
            total_earned: 0,
        })
}

fn save_verifier_profile(env: &Env, addr: &Address, p: &VerifierProfile) {
    let key = DataKey::VerifierProfile(addr.clone());
    env.storage().persistent().set(&key, p);
    bump(env, &key);
}

fn load_worker_profile(env: &Env, addr: &Address) -> WorkerProfile {
    let key = DataKey::WorkerProfile(addr.clone());
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(WorkerProfile {
            submissions: 0,
            settled_bounties: 0,
            rejected_submissions: 0,
            total_earned: 0,
        })
}

fn save_worker_profile(env: &Env, addr: &Address, p: &WorkerProfile) {
    let key = DataKey::WorkerProfile(addr.clone());
    env.storage().persistent().set(&key, p);
    bump(env, &key);
}

fn push_index(env: &Env, key: DataKey, value: u64) {
    let mut v: Vec<u64> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or(Vec::new(env));
    v.push_back(value);
    env.storage().persistent().set(&key, &v);
    bump(env, &key);
}

fn store_receipt(env: &Env, r: &VerificationReceipt) {
    let key = DataKey::Receipt(r.receipt_id);
    env.storage().persistent().set(&key, r);
    bump(env, &key);
    push_index(env, DataKey::BountyReceipts(r.bounty_id), r.receipt_id);
    let mut st = load_stats(env);
    st.receipts += 1;
    save_stats(env, &st);
}

trait ToXdrBytes {
    fn to_xdr_bytes(&self, env: &Env) -> Bytes;
}
impl ToXdrBytes for Address {
    fn to_xdr_bytes(&self, env: &Env) -> Bytes {
        soroban_sdk::xdr::ToXdr::to_xdr(self, env)
    }
}

/// Canonical digest of a receipt's content (used for integrity checks and
/// settlement/refund composite receipts).
fn receipt_digest(env: &Env, r: &VerificationReceipt) -> BytesN<32> {
    let mut b = Bytes::new(env);
    b.extend_from_array(&r.receipt_id.to_be_bytes());
    b.push_back(r.kind as u8);
    b.extend_from_array(&r.bounty_id.to_be_bytes());
    b.extend_from_array(&r.submission_id.to_be_bytes());
    b.extend_from_array(&r.train_receipt_id.to_be_bytes());
    b.append(&r.worker.to_xdr_bytes(env));
    b.append(&r.issuer.to_xdr_bytes(env));
    b.push_back(if r.approved { 1 } else { 0 });
    b.append(&Bytes::from(r.proof_hash.clone()));
    b.append(&Bytes::from(r.notes_hash.clone()));
    b.extend_from_array(&r.approvals_after.to_be_bytes());
    b.extend_from_array(&r.rejections_after.to_be_bytes());
    b.extend_from_array(&r.ledger.to_be_bytes());
    b.extend_from_array(&r.timestamp.to_be_bytes());
    env.crypto().sha256(&b).into()
}

/// Composite digest over the TRAIN + VERIFY receipts of one submission.
fn composite_digest(
    env: &Env,
    bounty_id: u64,
    submission_id: u64,
    skip: u64,
) -> Result<BytesN<32>, Error> {
    let ids: Vec<u64> = env
        .storage()
        .persistent()
        .get(&DataKey::BountyReceipts(bounty_id))
        .unwrap_or(Vec::new(env));
    let mut comp = Bytes::new(env);
    for id in ids.iter() {
        if id == skip {
            continue;
        }
        let r: VerificationReceipt = env
            .storage()
            .persistent()
            .get(&DataKey::Receipt(id))
            .ok_or(Error::ReceiptNotFound)?;
        if r.submission_id == submission_id {
            comp.append(&Bytes::from(receipt_digest(env, &r)));
        }
    }
    Ok(env.crypto().sha256(&comp).into())
}

fn is_terminal(status: BountyStatus) -> bool {
    matches!(
        status,
        BountyStatus::Settled | BountyStatus::Refunded | BountyStatus::Cancelled
    )
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct OrbitReceipt;

#[contractimpl]
impl OrbitReceipt {
    /// Requester creates a compute bounty and escrows amount of token (SAC / SEP-41).
    #[allow(clippy::too_many_arguments)]
    pub fn create_bounty(
        env: Env,
        requester: Address,
        token: Address,
        amount: i128,
        task_spec_hash: BytesN<32>,
        verifiers: Vec<Address>,
        quorum: u32,
        verifier_fee_bps: u32,
        submit_deadline: u64,
        verify_deadline: u64,
    ) -> Result<u64, Error> {
        requester.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let n = verifiers.len();
        if n == 0 {
            return Err(Error::NoVerifiers);
        }
        if n > MAX_VERIFIERS {
            return Err(Error::TooManyVerifiers);
        }
        for i in 0..n {
            for j in (i + 1)..n {
                if verifiers.get_unchecked(i) == verifiers.get_unchecked(j) {
                    return Err(Error::DuplicateVerifier);
                }
            }
        }
        if quorum == 0 || quorum > n {
            return Err(Error::InvalidQuorum);
        }
        if verifier_fee_bps > MAX_FEE_BPS {
            return Err(Error::InvalidFeeBps);
        }
        let now = env.ledger().timestamp();
        if submit_deadline <= now || verify_deadline < submit_deadline {
            return Err(Error::InvalidDeadlines);
        }

        token::Client::new(&env, &token).transfer(
            &requester,
            env.current_contract_address(),
            &amount,
        );

        let id = next_id(&env, DataKey::NextBounty);
        let b = Bounty {
            id,
            requester: requester.clone(),
            token,
            amount,
            task_spec_hash,
            verifiers,
            quorum,
            verifier_fee_bps,
            submit_deadline,
            verify_deadline,
            status: BountyStatus::Open,
            current_submission: 0,
            submission_count: 0,
            created_ledger: env.ledger().sequence(),
            created_at: now,
            settlement_receipt: 0,
            refund_receipt: 0,
            paid_to_worker: 0,
            paid_to_verifiers: 0,
        };
        save_bounty(&env, &b);

        let mut st = load_stats(&env);
        st.bounties = st.bounties.checked_add(1).ok_or(Error::Overflow)?;
        st.total_escrowed = st
            .total_escrowed
            .checked_add(amount)
            .ok_or(Error::Overflow)?;
        save_stats(&env, &st);

        BountyCreated {
            bounty_id: id,
            requester,
            amount,
            quorum,
            verifier_count: n,
        }
        .publish(&env);
        Ok(id)
    }

    /// Requester cancels an Open bounty before any worker has submitted,
    /// immediately reclaiming escrowed tokens with an immutable Refund receipt.
    pub fn cancel_bounty(env: Env, requester: Address, bounty_id: u64) -> Result<i128, Error> {
        requester.require_auth();
        let mut b = load_bounty(&env, bounty_id)?;
        if b.requester != requester {
            return Err(Error::NotRequester);
        }
        if is_terminal(b.status) {
            return Err(Error::AlreadyFinalized);
        }
        if b.status != BountyStatus::Open || b.submission_count > 0 {
            return Err(Error::CannotCancelAfterSubmission);
        }

        let contract = env.current_contract_address();
        token::Client::new(&env, &b.token).transfer(&contract, &b.requester, &b.amount);

        let rid = next_id(&env, DataKey::NextReceipt);
        let receipt = VerificationReceipt {
            receipt_id: rid,
            kind: ReceiptKind::Refund,
            bounty_id: b.id,
            submission_id: 0,
            train_receipt_id: 0,
            worker: requester.clone(),
            issuer: contract,
            approved: false,
            proof_hash: b.task_spec_hash.clone(),
            notes_hash: b.task_spec_hash.clone(),
            approvals_after: 0,
            rejections_after: 0,
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        store_receipt(&env, &receipt);

        b.status = BountyStatus::Cancelled;
        b.refund_receipt = rid;
        save_bounty(&env, &b);

        let mut st = load_stats(&env);
        st.cancelled = st.cancelled.checked_add(1).ok_or(Error::Overflow)?;
        st.total_refunded = st
            .total_refunded
            .checked_add(b.amount)
            .ok_or(Error::Overflow)?;
        save_stats(&env, &st);

        BountyCancelled {
            bounty_id,
            requester,
            refund_receipt_id: rid,
            amount: b.amount,
        }
        .publish(&env);
        Ok(b.amount)
    }

    /// Worker commits a TRAIN output hash, artifact URI hash, and metrics hash.
    pub fn submit_result(
        env: Env,
        worker: Address,
        bounty_id: u64,
        output_hash: BytesN<32>,
        artifact_uri_hash: BytesN<32>,
        metrics_hash: BytesN<32>,
    ) -> Result<u64, Error> {
        worker.require_auth();
        let mut b = load_bounty(&env, bounty_id)?;
        if b.status != BountyStatus::Open {
            return Err(Error::BountyNotOpen);
        }
        let now = env.ledger().timestamp();
        if now > b.submit_deadline {
            return Err(Error::SubmitDeadlinePassed);
        }
        if b.verifiers.contains(&worker) {
            return Err(Error::VerifierIsWorker);
        }

        let sid = next_id(&env, DataKey::NextSubmission);
        let rid = next_id(&env, DataKey::NextReceipt);
        let sub = Submission {
            id: sid,
            bounty_id,
            worker: worker.clone(),
            output_hash: output_hash.clone(),
            artifact_uri_hash,
            metrics_hash: metrics_hash.clone(),
            train_receipt: rid,
            status: SubmissionStatus::Pending,
            approvals: 0,
            rejections: 0,
            submitted_ledger: env.ledger().sequence(),
            submitted_at: now,
        };
        save_submission(&env, &sub);
        push_index(&env, DataKey::BountySubmissions(bounty_id), sid);

        let receipt = VerificationReceipt {
            receipt_id: rid,
            kind: ReceiptKind::Train,
            bounty_id,
            submission_id: sid,
            train_receipt_id: rid,
            worker: worker.clone(),
            issuer: worker.clone(),
            approved: false,
            proof_hash: output_hash.clone(),
            notes_hash: metrics_hash,
            approvals_after: 0,
            rejections_after: 0,
            ledger: env.ledger().sequence(),
            timestamp: now,
        };
        store_receipt(&env, &receipt);

        b.status = BountyStatus::Submitted;
        b.current_submission = sid;
        b.submission_count = b.submission_count.checked_add(1).ok_or(Error::Overflow)?;
        save_bounty(&env, &b);

        let mut wp = load_worker_profile(&env, &worker);
        wp.submissions = wp.submissions.checked_add(1).ok_or(Error::Overflow)?;
        save_worker_profile(&env, &worker, &wp);

        let mut st = load_stats(&env);
        st.submissions = st.submissions.checked_add(1).ok_or(Error::Overflow)?;
        save_stats(&env, &st);

        TrainSubmitted {
            bounty_id,
            worker,
            submission_id: sid,
            train_receipt_id: rid,
            output_hash,
        }
        .publish(&env);
        Ok(sid)
    }

    /// Independent verifier submits a VERIFY attestation; records a VerificationReceipt
    /// and settles / rejects deterministically when a quorum condition is met.
    pub fn verify(
        env: Env,
        verifier: Address,
        bounty_id: u64,
        approved: bool,
        proof_hash: BytesN<32>,
        notes_hash: BytesN<32>,
    ) -> Result<u64, Error> {
        verifier.require_auth();
        let mut b = load_bounty(&env, bounty_id)?;
        if is_terminal(b.status) {
            return Err(Error::AlreadyFinalized);
        }
        if b.status != BountyStatus::Submitted {
            return Err(Error::BountyNotSubmitted);
        }
        let now = env.ledger().timestamp();
        if now > b.verify_deadline {
            return Err(Error::VerifyDeadlinePassed);
        }
        if !b.verifiers.contains(&verifier) {
            return Err(Error::UnauthorizedVerifier);
        }
        let mut s = load_submission(&env, b.current_submission)?;
        if s.worker == verifier {
            return Err(Error::VerifierIsWorker);
        }
        let vote_key = DataKey::Vote(s.id, verifier.clone());
        if env.storage().persistent().has(&vote_key) {
            return Err(Error::AlreadyVoted);
        }

        if approved {
            s.approvals = s.approvals.checked_add(1).ok_or(Error::Overflow)?;
        } else {
            s.rejections = s.rejections.checked_add(1).ok_or(Error::Overflow)?;
        }

        let rid = next_id(&env, DataKey::NextReceipt);
        env.storage().persistent().set(&vote_key, &rid);
        bump(&env, &vote_key);

        let receipt = VerificationReceipt {
            receipt_id: rid,
            kind: ReceiptKind::Verify,
            bounty_id,
            submission_id: s.id,
            train_receipt_id: s.train_receipt,
            worker: s.worker.clone(),
            issuer: verifier.clone(),
            approved,
            proof_hash: proof_hash.clone(),
            notes_hash,
            approvals_after: s.approvals,
            rejections_after: s.rejections,
            ledger: env.ledger().sequence(),
            timestamp: now,
        };
        store_receipt(&env, &receipt);

        let mut vp = load_verifier_profile(&env, &verifier);
        vp.total_votes = vp.total_votes.checked_add(1).ok_or(Error::Overflow)?;
        if approved {
            vp.approvals = vp.approvals.checked_add(1).ok_or(Error::Overflow)?;
        } else {
            vp.rejections = vp.rejections.checked_add(1).ok_or(Error::Overflow)?;
        }
        save_verifier_profile(&env, &verifier, &vp);

        VerifyReceiptIssued {
            bounty_id,
            verifier,
            receipt_id: rid,
            submission_id: s.id,
            train_receipt_id: s.train_receipt,
            approved,
            proof_hash,
        }
        .publish(&env);

        let total_verifiers = b.verifiers.len();
        let remaining = total_verifiers - s.approvals - s.rejections;

        if s.approvals >= b.quorum {
            s.status = SubmissionStatus::Approved;
            save_submission(&env, &s);
            Self::settle(&env, &mut b, &s)?;
        } else if s.approvals + remaining < b.quorum {
            // Approval quorum is now mathematically impossible.
            s.status = SubmissionStatus::Rejected;
            save_submission(&env, &s);
            b.status = BountyStatus::Open;
            save_bounty(&env, &b);

            let mut wp = load_worker_profile(&env, &s.worker);
            wp.rejected_submissions = wp
                .rejected_submissions
                .checked_add(1)
                .ok_or(Error::Overflow)?;
            save_worker_profile(&env, &s.worker, &wp);

            SubmissionRejected {
                bounty_id,
                submission_id: s.id,
                approvals: s.approvals,
                rejections: s.rejections,
            }
            .publish(&env);
        } else {
            save_submission(&env, &s);
        }
        Ok(rid)
    }

    fn settle(env: &Env, b: &mut Bounty, s: &Submission) -> Result<(), Error> {
        if b.status != BountyStatus::Submitted {
            return Err(Error::AlreadyFinalized);
        }
        let fee_pool: i128 = b
            .amount
            .checked_mul(b.verifier_fee_bps as i128)
            .ok_or(Error::Overflow)?
            / 10_000;

        // Approving verifiers for this submission share the reward pool equally.
        let mut approvers: Vec<Address> = Vec::new(env);
        for v in b.verifiers.iter() {
            let vk = DataKey::Vote(s.id, v.clone());
            if let Some(rid) = env.storage().persistent().get::<_, u64>(&vk) {
                let r: VerificationReceipt = env
                    .storage()
                    .persistent()
                    .get(&DataKey::Receipt(rid))
                    .ok_or(Error::ReceiptNotFound)?;
                if r.approved {
                    approvers.push_back(v);
                }
            }
        }

        let client = token::Client::new(env, &b.token);
        let contract = env.current_contract_address();
        let mut paid_verifiers: i128 = 0;
        let share = if fee_pool > 0 && !approvers.is_empty() {
            fee_pool / (approvers.len() as i128)
        } else {
            0
        };

        for v in approvers.iter() {
            if share > 0 {
                client.transfer(&contract, &v, &share);
                paid_verifiers = paid_verifiers.checked_add(share).ok_or(Error::Overflow)?;
            }
            let mut vp = load_verifier_profile(env, &v);
            vp.settled_agreements = vp
                .settled_agreements
                .checked_add(1)
                .ok_or(Error::Overflow)?;
            vp.total_earned = vp.total_earned.checked_add(share).ok_or(Error::Overflow)?;
            save_verifier_profile(env, &v, &vp);
        }

        // Rounding dust stays with the worker so zero stroops remain locked.
        let worker_pay = b
            .amount
            .checked_sub(paid_verifiers)
            .ok_or(Error::Overflow)?;
        client.transfer(&contract, &s.worker, &worker_pay);

        let mut wp = load_worker_profile(env, &s.worker);
        wp.settled_bounties = wp.settled_bounties.checked_add(1).ok_or(Error::Overflow)?;
        wp.total_earned = wp
            .total_earned
            .checked_add(worker_pay)
            .ok_or(Error::Overflow)?;
        save_worker_profile(env, &s.worker, &wp);

        let composite = composite_digest(env, b.id, s.id, 0)?;
        let rid = next_id(env, DataKey::NextReceipt);
        let receipt = VerificationReceipt {
            receipt_id: rid,
            kind: ReceiptKind::Settlement,
            bounty_id: b.id,
            submission_id: s.id,
            train_receipt_id: s.train_receipt,
            worker: s.worker.clone(),
            issuer: contract,
            approved: true,
            proof_hash: composite,
            notes_hash: s.artifact_uri_hash.clone(),
            approvals_after: s.approvals,
            rejections_after: s.rejections,
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        store_receipt(env, &receipt);

        b.status = BountyStatus::Settled;
        b.settlement_receipt = rid;
        b.paid_to_worker = worker_pay;
        b.paid_to_verifiers = paid_verifiers;
        save_bounty(env, b);

        let mut st = load_stats(env);
        st.settled = st.settled.checked_add(1).ok_or(Error::Overflow)?;
        st.total_paid_out = st
            .total_paid_out
            .checked_add(b.amount)
            .ok_or(Error::Overflow)?;
        save_stats(env, &st);

        BountySettled {
            bounty_id: b.id,
            worker: s.worker.clone(),
            settlement_receipt_id: rid,
            paid_to_worker: worker_pay,
            paid_to_verifiers: paid_verifiers,
        }
        .publish(env);
        Ok(())
    }

    /// Requester reclaims escrow after the verification deadline if not settled.
    /// If a TRAIN submission is still pending when the deadline passes it is marked Rejected.
    /// Emits an immutable Refund receipt linked to the latest TRAIN receipt (if any).
    pub fn refund_expired(env: Env, requester: Address, bounty_id: u64) -> Result<i128, Error> {
        requester.require_auth();
        let mut b = load_bounty(&env, bounty_id)?;
        if b.requester != requester {
            return Err(Error::NotRequester);
        }
        if is_terminal(b.status) {
            return Err(Error::AlreadyFinalized);
        }
        if env.ledger().timestamp() <= b.verify_deadline {
            return Err(Error::VerifyDeadlineNotReached);
        }

        let mut sub_id: u64 = 0;
        let mut train_rid: u64 = 0;
        let mut worker_addr = requester.clone();
        let mut approvals_after: u32 = 0;
        let mut rejections_after: u32 = 0;
        let mut proof_hash = b.task_spec_hash.clone();

        if b.current_submission > 0 {
            let mut s = load_submission(&env, b.current_submission)?;
            if b.status == BountyStatus::Submitted && s.status == SubmissionStatus::Pending {
                s.status = SubmissionStatus::Rejected;
                save_submission(&env, &s);

                let mut wp = load_worker_profile(&env, &s.worker);
                wp.rejected_submissions = wp
                    .rejected_submissions
                    .checked_add(1)
                    .ok_or(Error::Overflow)?;
                save_worker_profile(&env, &s.worker, &wp);
            }
            sub_id = s.id;
            train_rid = s.train_receipt;
            worker_addr = s.worker.clone();
            approvals_after = s.approvals;
            rejections_after = s.rejections;
            proof_hash = composite_digest(&env, b.id, s.id, 0)?;
        }

        let contract = env.current_contract_address();
        token::Client::new(&env, &b.token).transfer(&contract, &b.requester, &b.amount);

        let rid = next_id(&env, DataKey::NextReceipt);
        let receipt = VerificationReceipt {
            receipt_id: rid,
            kind: ReceiptKind::Refund,
            bounty_id: b.id,
            submission_id: sub_id,
            train_receipt_id: train_rid,
            worker: worker_addr,
            issuer: contract,
            approved: false,
            proof_hash,
            notes_hash: b.task_spec_hash.clone(),
            approvals_after,
            rejections_after,
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        store_receipt(&env, &receipt);

        b.status = BountyStatus::Refunded;
        b.refund_receipt = rid;
        save_bounty(&env, &b);

        let mut st = load_stats(&env);
        st.refunded = st.refunded.checked_add(1).ok_or(Error::Overflow)?;
        st.total_refunded = st
            .total_refunded
            .checked_add(b.amount)
            .ok_or(Error::Overflow)?;
        save_stats(&env, &st);

        BountyRefunded {
            bounty_id,
            requester,
            refund_receipt_id: rid,
            amount: b.amount,
        }
        .publish(&env);
        Ok(b.amount)
    }

    // ----- Read-only queries -----

    pub fn get_bounty(env: Env, bounty_id: u64) -> Result<Bounty, Error> {
        load_bounty(&env, bounty_id)
    }

    /// Paginated read of bounties starting at start_id (1-based), capped at MAX_PAGE_LIMIT.
    pub fn list_bounties(env: Env, start_id: u64, limit: u32) -> Vec<Bounty> {
        let st = load_stats(&env);
        let mut out: Vec<Bounty> = Vec::new(&env);
        if st.bounties == 0 || limit == 0 {
            return out;
        }
        let cap = if limit > MAX_PAGE_LIMIT {
            MAX_PAGE_LIMIT
        } else {
            limit
        };
        let mut id = if start_id == 0 { 1 } else { start_id };
        let mut count: u32 = 0;
        while id <= st.bounties && count < cap {
            if let Some(b) = env.storage().persistent().get::<_, Bounty>(&DataKey::Bounty(id)) {
                out.push_back(b);
                count += 1;
            }
            id += 1;
        }
        out
    }

    pub fn get_submission(env: Env, submission_id: u64) -> Result<Submission, Error> {
        load_submission(&env, submission_id)
    }

    pub fn list_bounty_submissions(env: Env, bounty_id: u64) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::BountySubmissions(bounty_id))
            .unwrap_or(Vec::new(&env))
    }

    pub fn get_receipt(env: Env, receipt_id: u64) -> Result<VerificationReceipt, Error> {
        let key = DataKey::Receipt(receipt_id);
        let r: VerificationReceipt = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::ReceiptNotFound)?;
        bump(&env, &key);
        Ok(r)
    }

    pub fn list_bounty_receipts(env: Env, bounty_id: u64) -> Vec<VerificationReceipt> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::BountyReceipts(bounty_id))
            .unwrap_or(Vec::new(&env));
        let mut out: Vec<VerificationReceipt> = Vec::new(&env);
        for id in ids.iter() {
            if let Some(r) = env
                .storage()
                .persistent()
                .get::<_, VerificationReceipt>(&DataKey::Receipt(id))
            {
                out.push_back(r);
            }
        }
        out
    }

    pub fn get_vote(env: Env, submission_id: u64, verifier: Address) -> Option<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::Vote(submission_id, verifier))
    }

    pub fn get_verifier_profile(env: Env, verifier: Address) -> VerifierProfile {
        load_verifier_profile(&env, &verifier)
    }

    pub fn get_worker_profile(env: Env, worker: Address) -> WorkerProfile {
        load_worker_profile(&env, &worker)
    }

    pub fn get_receipt_digest(env: Env, receipt_id: u64) -> Result<BytesN<32>, Error> {
        let r: VerificationReceipt = env
            .storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
            .ok_or(Error::ReceiptNotFound)?;
        Ok(receipt_digest(&env, &r))
    }

    /// Checks that a receipt exists, is indexed under its bounty, links properly to its
    /// TRAIN receipt (for Train/Verify/Settlement and submission-linked Refund), and
    /// (if expected_digest is given) matches the recomputed SHA-256 digest.
    /// For Settlement and submission-linked Refund receipts, the composite digest is
    /// recomputed over the submission's TRAIN + VERIFY receipts and compared.
    pub fn verify_receipt_integrity(
        env: Env,
        receipt_id: u64,
        expected_digest: Option<BytesN<32>>,
    ) -> bool {
        let r: VerificationReceipt = match env
            .storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
        {
            Some(r) => r,
            None => return false,
        };
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::BountyReceipts(r.bounty_id))
            .unwrap_or(Vec::new(&env));
        if !ids.contains(receipt_id) {
            return false;
        }

        if r.kind == ReceiptKind::Refund && r.submission_id == 0 {
            // Unsubmitted cancel or timeout refund: must link to the bounty's task_spec_hash.
            if r.train_receipt_id != 0 {
                return false;
            }
            let b: Bounty = match env.storage().persistent().get(&DataKey::Bounty(r.bounty_id)) {
                Some(b) => b,
                None => return false,
            };
            if r.worker != b.requester || r.proof_hash != b.task_spec_hash {
                return false;
            }
        } else {
            let train: VerificationReceipt = match env
                .storage()
                .persistent()
                .get(&DataKey::Receipt(r.train_receipt_id))
            {
                Some(t) => t,
                None => return false,
            };
            if train.kind != ReceiptKind::Train
                || train.submission_id != r.submission_id
                || train.bounty_id != r.bounty_id
                || train.worker != r.worker
            {
                return false;
            }
            if r.kind == ReceiptKind::Settlement || r.kind == ReceiptKind::Refund {
                match composite_digest(&env, r.bounty_id, r.submission_id, receipt_id) {
                    Ok(c) => {
                        if c != r.proof_hash {
                            return false;
                        }
                    }
                    Err(_) => return false,
                }
            }
        }

        match expected_digest {
            Some(d) => d == receipt_digest(&env, &r),
            None => true,
        }
    }

    /// Verifies the entire receipt audit chain for a bounty in a single on-chain call:
    /// checks every indexed receipt via verify_receipt_integrity, strictly increasing IDs,
    /// and confirms terminal bounties reference a valid Settlement or Refund receipt.
    pub fn verify_bounty_receipt_chain(env: Env, bounty_id: u64) -> bool {
        let b: Bounty = match env.storage().persistent().get(&DataKey::Bounty(bounty_id)) {
            Some(b) => b,
            None => return false,
        };
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::BountyReceipts(bounty_id))
            .unwrap_or(Vec::new(&env));

        let mut prev: u64 = 0;
        for id in ids.iter() {
            if id <= prev {
                return false;
            }
            prev = id;
            if !Self::verify_receipt_integrity(env.clone(), id, None) {
                return false;
            }
        }

        match b.status {
            BountyStatus::Settled => b.settlement_receipt > 0 && ids.contains(b.settlement_receipt),
            BountyStatus::Refunded | BountyStatus::Cancelled => {
                b.refund_receipt > 0 && ids.contains(b.refund_receipt)
            }
            BountyStatus::Open | BountyStatus::Submitted => true,
        }
    }

    pub fn get_stats(env: Env) -> Stats {
        load_stats(&env)
    }
}

#[cfg(test)]
mod test;
