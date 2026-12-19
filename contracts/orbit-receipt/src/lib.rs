#![no_std]
//! OrbitReceipt — Verifiable Compute Bounty Escrow & Independent Verification Receipts
//!
//! Workflow (TRAIN / VERIFY):
//!   1. Requester : create_bounty  -> locks SAC/SEP-41 tokens in escrow, fixes task spec hash,
//!                  independent verifier set, approval quorum, verifier reward split, deadlines.
//!   2. Worker    : submit_result  -> TRAIN commitment (output hash, artifact URI hash, metrics hash).
//!                  A Train receipt is recorded on-chain.
//!   3. Verifiers : verify         -> VERIFY attestation (approved/rejected, proof hash, notes/metrics hash).
//!                  An immutable Verify receipt linked to the TRAIN receipt is recorded.
//!   4. Settlement: once the approval quorum is reached the escrow settles deterministically
//!                  (worker payout + equal split of the verifier reward among approving verifiers)
//!                  and a Settlement composite receipt is recorded.
//!                  If approval becomes impossible the submission is Rejected; the bounty can be
//!                  re-submitted before the submission deadline or reclaimed by the requester after
//!                  the verification deadline (refund_expired).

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
    /// Composite settlement receipt id (0 = none).
    pub settlement_receipt: u64,
    pub paid_to_worker: i128,
    pub paid_to_verifiers: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Submission {
    pub id: u64,
    pub bounty_id: u64,
    pub worker: Address,
    /// TRAIN commitment.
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

/// Immutable on-chain verification receipt (TRAIN / VERIFY / Settlement).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerificationReceipt {
    pub receipt_id: u64,
    pub kind: ReceiptKind,
    pub bounty_id: u64,
    pub submission_id: u64,
    /// TRAIN receipt this record is linked to (itself for TRAIN receipts).
    pub train_receipt_id: u64,
    pub worker: Address,
    /// Issuer: worker for TRAIN, verifier for VERIFY, contract for Settlement.
    pub issuer: Address,
    pub approved: bool,
    /// TRAIN: output hash. VERIFY: verification proof hash. Settlement: composite digest.
    pub proof_hash: BytesN<32>,
    /// TRAIN: metrics hash. VERIFY: reproduced metrics / log hash. Settlement: artifact URI hash.
    pub notes_hash: BytesN<32>,
    pub approvals_after: u32,
    pub rejections_after: u32,
    pub ledger: u32,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    pub bounties: u64,
    pub submissions: u64,
    pub receipts: u64,
    pub settled: u64,
    pub refunded: u64,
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

fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    env.storage()
        .persistent()
        .extend_ttl(key, BUMP_THRESHOLD, BUMP_TO);
}

fn next_id(env: &Env, key: DataKey) -> u64 {
    let id: u64 = env.storage().instance().get(&key).unwrap_or(1);
    env.storage().instance().set(&key, &(id + 1));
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
            total_escrowed: 0,
            total_paid_out: 0,
            total_refunded: 0,
        })
}

fn save_stats(env: &Env, s: &Stats) {
    env.storage().instance().set(&DataKey::Stats, s);
    env.storage()
        .instance()
        .extend_ttl(BUMP_THRESHOLD, BUMP_TO);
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

/// Canonical digest of a receipt's content (used for integrity checks and the
/// settlement composite receipt).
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
fn composite_digest(env: &Env, bounty_id: u64, submission_id: u64, skip: u64) -> Result<BytesN<32>, Error> {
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

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct OrbitReceipt;

#[contractimpl]
impl OrbitReceipt {
    /// Requester creates a compute bounty and escrows amount of token (SAC / SEP-41).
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
            paid_to_worker: 0,
            paid_to_verifiers: 0,
        };
        save_bounty(&env, &b);
        let mut st = load_stats(&env);
        st.bounties += 1;
        st.total_escrowed += amount;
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

    /// Worker submits a TRAIN (compute execution) result commitment.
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
        b.submission_count += 1;
        save_bounty(&env, &b);

        let mut st = load_stats(&env);
        st.submissions += 1;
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
        if b.status == BountyStatus::Settled || b.status == BountyStatus::Refunded {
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
            s.approvals += 1;
        } else {
            s.rejections += 1;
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

        let n = b.verifiers.len();
        if s.approvals >= b.quorum {
            s.status = SubmissionStatus::Approved;
            save_submission(&env, &s);
            Self::settle(&env, &mut b, &s)?;
        } else if s.rejections > n - b.quorum {
            // Approval quorum is mathematically impossible.
            s.status = SubmissionStatus::Rejected;
            save_submission(&env, &s);
            b.status = BountyStatus::Open;
            save_bounty(&env, &b);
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
            .ok_or(Error::InvalidAmount)?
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
        if fee_pool > 0 && !approvers.is_empty() {
            let share = fee_pool / (approvers.len() as i128);
            if share > 0 {
                for v in approvers.iter() {
                    client.transfer(&contract, &v, &share);
                    paid_verifiers += share;
                }
            }
        }
        // Rounding dust stays with the worker.
        let worker_pay = b.amount - paid_verifiers;
        client.transfer(&contract, &s.worker, &worker_pay);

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
        st.settled += 1;
        st.total_paid_out += b.amount;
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
    pub fn refund_expired(env: Env, requester: Address, bounty_id: u64) -> Result<i128, Error> {
        requester.require_auth();
        let mut b = load_bounty(&env, bounty_id)?;
        if b.requester != requester {
            return Err(Error::NotRequester);
        }
        if b.status == BountyStatus::Settled || b.status == BountyStatus::Refunded {
            return Err(Error::AlreadyFinalized);
        }
        if env.ledger().timestamp() <= b.verify_deadline {
            return Err(Error::VerifyDeadlineNotReached);
        }
        if b.status == BountyStatus::Submitted {
            let mut s = load_submission(&env, b.current_submission)?;
            s.status = SubmissionStatus::Rejected;
            save_submission(&env, &s);
        }
        token::Client::new(&env, &b.token).transfer(
            &env.current_contract_address(),
            &b.requester,
            &b.amount,
        );
        b.status = BountyStatus::Refunded;
        save_bounty(&env, &b);
        let mut st = load_stats(&env);
        st.refunded += 1;
        st.total_refunded += b.amount;
        save_stats(&env, &st);
        BountyRefunded {
            bounty_id,
            requester,
            amount: b.amount,
        }
        .publish(&env);
        Ok(b.amount)
    }

    // ----- Read-only queries -----

    pub fn get_bounty(env: Env, bounty_id: u64) -> Result<Bounty, Error> {
        load_bounty(&env, bounty_id)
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
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
            .ok_or(Error::ReceiptNotFound)
    }

    pub fn list_bounty_receipts(env: Env, bounty_id: u64) -> Vec<VerificationReceipt> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::BountyReceipts(bounty_id))
            .unwrap_or(Vec::new(&env));
        let mut out = Vec::new(&env);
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

    /// Receipt id a verifier produced for a submission (None if no vote).
    pub fn get_vote(env: Env, submission_id: u64, verifier: Address) -> Option<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::Vote(submission_id, verifier))
    }

    /// Canonical sha256 digest of a stored receipt, for off-chain audit trails.
    pub fn get_receipt_digest(env: Env, receipt_id: u64) -> Result<BytesN<32>, Error> {
        let r: VerificationReceipt = env
            .storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
            .ok_or(Error::ReceiptNotFound)?;
        Ok(receipt_digest(&env, &r))
    }

    /// Checks that a receipt exists, is indexed under its bounty, links to a TRAIN
    /// receipt of the same submission, and (if expected_digest is given) matches it.
    /// For Settlement receipts the composite digest is recomputed and compared.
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
        if r.kind == ReceiptKind::Settlement {
            match composite_digest(&env, r.bounty_id, r.submission_id, receipt_id) {
                Ok(c) => {
                    if c != r.proof_hash {
                        return false;
                    }
                }
                Err(_) => return false,
            }
        }
        match expected_digest {
            Some(d) => d == receipt_digest(&env, &r),
            None => true,
        }
    }

    pub fn get_stats(env: Env) -> Stats {
        load_stats(&env)
    }
}

#[cfg(test)]
mod test;
