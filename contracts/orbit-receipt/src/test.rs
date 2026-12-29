#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    vec, Address, BytesN, Env,
};

struct TestFixture<'a> {
    env: Env,
    client: OrbitReceiptClient<'a>,
    token_id: Address,
    token: TokenClient<'a>,
    requester: Address,
    worker1: Address,
    worker2: Address,
    v1: Address,
    v2: Address,
    v3: Address,
    outsider: Address,
}

fn setup<'a>() -> TestFixture<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_000;
        li.sequence_number = 100;
    });

    let contract_id = env.register(OrbitReceipt, ());
    let client = OrbitReceiptClient::new(&env, &contract_id);

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let sac_client = StellarAssetClient::new(&env, &token_id);
    let token = TokenClient::new(&env, &token_id);

    let requester = Address::generate(&env);
    let worker1 = Address::generate(&env);
    let worker2 = Address::generate(&env);
    let v1 = Address::generate(&env);
    let v2 = Address::generate(&env);
    let v3 = Address::generate(&env);
    let outsider = Address::generate(&env);

    sac_client.mint(&requester, &10_000_000_000);

    TestFixture {
        env,
        client,
        token_id,
        token,
        requester,
        worker1,
        worker2,
        v1,
        v2,
        v3,
        outsider,
    }
}

fn hash_of(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

#[test]
fn happy_path_2_of_3_quorum_and_receipt_integrity() {
    let f = setup();
    let amount: i128 = 1_000_000_000; // 100 XLM
    let fee_bps: u32 = 1_000; // 10% -> 100_000_000 split across 2 approvers = 50_000_000 each
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone(), f.v3.clone()];

    let start_req_bal = f.token.balance(&f.requester);
    let bounty_id = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 1),
        &verifiers,
        &2,
        &fee_bps,
        &2_000,
        &3_000,
    );
    assert_eq!(bounty_id, 1);
    assert_eq!(f.token.balance(&f.requester), start_req_bal - amount);
    assert_eq!(f.token.balance(&f.client.address), amount);

    let sub_id = f.client.submit_result(
        &f.worker1,
        &bounty_id,
        &hash_of(&f.env, 2),
        &hash_of(&f.env, 3),
        &hash_of(&f.env, 4),
    );
    assert_eq!(sub_id, 1);

    let r_v1 = f.client.verify(
        &f.v1,
        &bounty_id,
        &true,
        &hash_of(&f.env, 5),
        &hash_of(&f.env, 6),
    );
    assert_eq!(f.client.get_bounty(&bounty_id).status, BountyStatus::Submitted);
    assert_eq!(f.client.get_vote(&sub_id, &f.v1), Some(r_v1));

    // v2 rejects, still possible for v3 to reach quorum 2
    let r_v2 = f.client.verify(
        &f.v2,
        &bounty_id,
        &false,
        &hash_of(&f.env, 7),
        &hash_of(&f.env, 8),
    );
    assert_eq!(f.client.get_bounty(&bounty_id).status, BountyStatus::Submitted);

    // v3 approves -> quorum 2 reached -> deterministic settlement
    let r_v3 = f.client.verify(
        &f.v3,
        &bounty_id,
        &true,
        &hash_of(&f.env, 9),
        &hash_of(&f.env, 10),
    );

    let b = f.client.get_bounty(&bounty_id);
    assert_eq!(b.status, BountyStatus::Settled);
    assert_eq!(b.paid_to_worker, 900_000_000);
    assert_eq!(b.paid_to_verifiers, 100_000_000);
    assert!(b.settlement_receipt > 0);
    assert_eq!(b.refund_receipt, 0);

    // Exact SAC balances
    assert_eq!(f.token.balance(&f.client.address), 0);
    assert_eq!(f.token.balance(&f.worker1), 900_000_000);
    assert_eq!(f.token.balance(&f.v1), 50_000_000);
    assert_eq!(f.token.balance(&f.v2), 0); // rejected, not in approving set
    assert_eq!(f.token.balance(&f.v3), 50_000_000);

    // Receipt chain & integrity
    let receipts = f.client.list_bounty_receipts(&bounty_id);
    assert_eq!(receipts.len(), 5); // Train + 3 Verify + Settlement
    assert_eq!(receipts.get_unchecked(0).kind, ReceiptKind::Train);
    assert_eq!(receipts.get_unchecked(1).receipt_id, r_v1);
    assert_eq!(receipts.get_unchecked(2).receipt_id, r_v2);
    assert_eq!(receipts.get_unchecked(3).receipt_id, r_v3);
    assert_eq!(receipts.get_unchecked(4).kind, ReceiptKind::Settlement);

    for r in receipts.iter() {
        let d = f.client.get_receipt_digest(&r.receipt_id);
        assert!(f.client.verify_receipt_integrity(&r.receipt_id, &Some(d)));
        assert!(!f
            .client
            .verify_receipt_integrity(&r.receipt_id, &Some(hash_of(&f.env, 0xFF))));
    }
    assert!(f.client.verify_bounty_receipt_chain(&bounty_id));

    // Reputation profiles
    let wp = f.client.get_worker_profile(&f.worker1);
    assert_eq!(wp.submissions, 1);
    assert_eq!(wp.settled_bounties, 1);
    assert_eq!(wp.rejected_submissions, 0);
    assert_eq!(wp.total_earned, 900_000_000);

    let vp1 = f.client.get_verifier_profile(&f.v1);
    assert_eq!(vp1.total_votes, 1);
    assert_eq!(vp1.approvals, 1);
    assert_eq!(vp1.settled_agreements, 1);
    assert_eq!(vp1.total_earned, 50_000_000);

    let vp2 = f.client.get_verifier_profile(&f.v2);
    assert_eq!(vp2.total_votes, 1);
    assert_eq!(vp2.rejections, 1);
    assert_eq!(vp2.settled_agreements, 0);
    assert_eq!(vp2.total_earned, 0);
}

#[test]
fn happy_path_2_of_2_quorum_50_xlm_exact_split() {
    let f = setup();
    let amount: i128 = 500_000_000; // 50 XLM
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 11),
        &verifiers,
        &2,
        &1_000, // 10% -> 5 XLM split 2.5 XLM each
        &2_000,
        &3_000,
    );
    f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 12),
        &hash_of(&f.env, 13),
        &hash_of(&f.env, 14),
    );
    f.client
        .verify(&f.v1, &bid, &true, &hash_of(&f.env, 15), &hash_of(&f.env, 16));
    f.client
        .verify(&f.v2, &bid, &true, &hash_of(&f.env, 17), &hash_of(&f.env, 18));

    assert_eq!(f.token.balance(&f.worker1), 450_000_000);
    assert_eq!(f.token.balance(&f.v1), 25_000_000);
    assert_eq!(f.token.balance(&f.v2), 25_000_000);
    assert_eq!(f.token.balance(&f.client.address), 0);
    assert!(f.client.verify_bounty_receipt_chain(&bid));
}

#[test]
fn happy_path_1_of_1_quorum_zero_verifier_fee() {
    let f = setup();
    let amount: i128 = 250_000_000;
    let verifiers = vec![&f.env, f.v1.clone()];

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 21),
        &verifiers,
        &1,
        &0,
        &2_000,
        &3_000,
    );
    f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 22),
        &hash_of(&f.env, 23),
        &hash_of(&f.env, 24),
    );
    f.client
        .verify(&f.v1, &bid, &true, &hash_of(&f.env, 25), &hash_of(&f.env, 26));

    assert_eq!(f.token.balance(&f.worker1), amount);
    assert_eq!(f.token.balance(&f.v1), 0);
    assert_eq!(f.token.balance(&f.client.address), 0);
    let vp = f.client.get_verifier_profile(&f.v1);
    assert_eq!(vp.settled_agreements, 1);
    assert_eq!(vp.total_earned, 0);
}

#[test]
fn rounding_dust_stays_with_worker_zero_locked_stroops() {
    let f = setup();
    // 100 stroops, 10% fee = 10 stroops across 3 approving verifiers -> 3 each = 9, 1 dust to worker (91).
    let amount: i128 = 100;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone(), f.v3.clone()];

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 31),
        &verifiers,
        &3,
        &1_000,
        &2_000,
        &3_000,
    );
    f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 32),
        &hash_of(&f.env, 33),
        &hash_of(&f.env, 34),
    );
    f.client
        .verify(&f.v1, &bid, &true, &hash_of(&f.env, 35), &hash_of(&f.env, 36));
    f.client
        .verify(&f.v2, &bid, &true, &hash_of(&f.env, 37), &hash_of(&f.env, 38));
    f.client
        .verify(&f.v3, &bid, &true, &hash_of(&f.env, 39), &hash_of(&f.env, 40));

    assert_eq!(f.token.balance(&f.v1), 3);
    assert_eq!(f.token.balance(&f.v2), 3);
    assert_eq!(f.token.balance(&f.v3), 3);
    assert_eq!(f.token.balance(&f.worker1), 91);
    assert_eq!(f.token.balance(&f.client.address), 0);
}

#[test]
fn rejection_reopens_bounty_then_second_worker_settles() {
    let f = setup();
    let amount: i128 = 500_000_000;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone(), f.v3.clone()];
    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 1),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );

    let sub1 = f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 2),
        &hash_of(&f.env, 3),
        &hash_of(&f.env, 4),
    );
    f.client
        .verify(&f.v1, &bid, &false, &hash_of(&f.env, 5), &hash_of(&f.env, 6));
    f.client
        .verify(&f.v2, &bid, &false, &hash_of(&f.env, 7), &hash_of(&f.env, 8));

    assert_eq!(f.client.get_submission(&sub1).status, SubmissionStatus::Rejected);
    assert_eq!(f.client.get_bounty(&bid).status, BountyStatus::Open);
    assert_eq!(f.client.get_worker_profile(&f.worker1).rejected_submissions, 1);

    // Second worker submits and gets approved
    let sub2 = f.client.submit_result(
        &f.worker2,
        &bid,
        &hash_of(&f.env, 20),
        &hash_of(&f.env, 21),
        &hash_of(&f.env, 22),
    );
    assert_eq!(sub2, 2);
    f.client
        .verify(&f.v1, &bid, &true, &hash_of(&f.env, 23), &hash_of(&f.env, 24));
    f.client
        .verify(&f.v3, &bid, &true, &hash_of(&f.env, 25), &hash_of(&f.env, 26));

    assert_eq!(f.client.get_bounty(&bid).status, BountyStatus::Settled);
    assert_eq!(f.token.balance(&f.worker1), 0);
    assert_eq!(f.token.balance(&f.worker2), 450_000_000);
    assert_eq!(f.client.list_bounty_submissions(&bid).len(), 2);
    assert!(f.client.verify_bounty_receipt_chain(&bid));
}

#[test]
fn reject_quorum_then_timeout_refund_issues_linked_refund_receipt() {
    let f = setup();
    let amount: i128 = 300_000_000;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];
    let start_req = f.token.balance(&f.requester);

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 41),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );
    let sub_id = f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 42),
        &hash_of(&f.env, 43),
        &hash_of(&f.env, 44),
    );
    // 1 rejection on 2-of-2 makes quorum impossible -> immediately rejected & reopened
    f.client
        .verify(&f.v1, &bid, &false, &hash_of(&f.env, 45), &hash_of(&f.env, 46));
    assert_eq!(f.client.get_submission(&sub_id).status, SubmissionStatus::Rejected);
    assert_eq!(f.client.get_bounty(&bid).status, BountyStatus::Open);

    // Advance past verify_deadline -> requester reclaims escrow
    f.env.ledger().with_mut(|li| li.timestamp = 3_001);
    let refunded = f.client.refund_expired(&f.requester, &bid);
    assert_eq!(refunded, amount);
    assert_eq!(f.token.balance(&f.requester), start_req);
    assert_eq!(f.token.balance(&f.client.address), 0);

    let b = f.client.get_bounty(&bid);
    assert_eq!(b.status, BountyStatus::Refunded);
    assert!(b.refund_receipt > 0);

    let rr = f.client.get_receipt(&b.refund_receipt);
    assert_eq!(rr.kind, ReceiptKind::Refund);
    assert_eq!(rr.submission_id, sub_id);
    assert_eq!(rr.train_receipt_id, 1);
    assert!(f.client.verify_receipt_integrity(&rr.receipt_id, &None));
    assert!(f.client.verify_bounty_receipt_chain(&bid));
}

#[test]
fn cancel_bounty_before_submission_returns_escrow_with_refund_receipt() {
    let f = setup();
    let amount: i128 = 400_000_000;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];
    let start_req = f.token.balance(&f.requester);

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 51),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );

    let returned = f.client.cancel_bounty(&f.requester, &bid);
    assert_eq!(returned, amount);
    assert_eq!(f.token.balance(&f.requester), start_req);
    assert_eq!(f.token.balance(&f.client.address), 0);

    let b = f.client.get_bounty(&bid);
    assert_eq!(b.status, BountyStatus::Cancelled);
    assert!(b.refund_receipt > 0);

    let rr = f.client.get_receipt(&b.refund_receipt);
    assert_eq!(rr.kind, ReceiptKind::Refund);
    assert_eq!(rr.submission_id, 0);
    assert_eq!(rr.train_receipt_id, 0);
    let d = f.client.get_receipt_digest(&rr.receipt_id);
    assert!(f.client.verify_receipt_integrity(&rr.receipt_id, &Some(d)));
    assert!(f.client.verify_bounty_receipt_chain(&bid));

    let st = f.client.get_stats();
    assert_eq!(st.cancelled, 1);
    assert_eq!(st.total_refunded, amount);

    // Double cancel fails
    assert_eq!(
        f.client.try_cancel_bounty(&f.requester, &bid),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn cancel_bounty_rejected_after_submission_or_by_non_requester() {
    let f = setup();
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];
    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &200_000_000,
        &hash_of(&f.env, 61),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );

    // Non-requester cannot cancel
    assert_eq!(
        f.client.try_cancel_bounty(&f.outsider, &bid),
        Err(Ok(Error::NotRequester))
    );

    // Worker submits -> requester cannot cancel
    f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 62),
        &hash_of(&f.env, 63),
        &hash_of(&f.env, 64),
    );
    assert_eq!(
        f.client.try_cancel_bounty(&f.requester, &bid),
        Err(Ok(Error::CannotCancelAfterSubmission))
    );

    // Even if submission is rejected and bounty reopens, submission_count > 0 so cancel is blocked
    f.client
        .verify(&f.v1, &bid, &false, &hash_of(&f.env, 65), &hash_of(&f.env, 66));
    assert_eq!(f.client.get_bounty(&bid).status, BountyStatus::Open);
    assert_eq!(
        f.client.try_cancel_bounty(&f.requester, &bid),
        Err(Ok(Error::CannotCancelAfterSubmission))
    );
}

#[test]
fn refund_expired_boundary_before_and_after_deadline() {
    let f = setup();
    let amount: i128 = 300_000_000;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];
    let start_req = f.token.balance(&f.requester);

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 71),
        &verifiers,
        &2,
        &500,
        &2_000,
        &3_000,
    );
    let sub_id = f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 72),
        &hash_of(&f.env, 73),
        &hash_of(&f.env, 74),
    );

    // At exact deadline timestamp, still not expired
    f.env.ledger().with_mut(|li| li.timestamp = 3_000);
    assert_eq!(
        f.client.try_refund_expired(&f.requester, &bid),
        Err(Ok(Error::VerifyDeadlineNotReached))
    );

    // Non-requester cannot refund even after deadline
    f.env.ledger().with_mut(|li| li.timestamp = 3_001);
    assert_eq!(
        f.client.try_refund_expired(&f.outsider, &bid),
        Err(Ok(Error::NotRequester))
    );

    // Requester reclaims exact escrow; pending submission is marked Rejected
    let returned = f.client.refund_expired(&f.requester, &bid);
    assert_eq!(returned, amount);
    assert_eq!(f.token.balance(&f.requester), start_req);
    assert_eq!(f.client.get_bounty(&bid).status, BountyStatus::Refunded);
    assert_eq!(f.client.get_submission(&sub_id).status, SubmissionStatus::Rejected);
    assert_eq!(f.client.get_worker_profile(&f.worker1).rejected_submissions, 1);
    assert!(f.client.verify_bounty_receipt_chain(&bid));

    // Double refund rejected
    assert_eq!(
        f.client.try_refund_expired(&f.requester, &bid),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn refund_expired_on_open_bounty_with_no_submissions() {
    let f = setup();
    let amount: i128 = 150_000_000;
    let verifiers = vec![&f.env, f.v1.clone()];
    let start_req = f.token.balance(&f.requester);

    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 81),
        &verifiers,
        &1,
        &500,
        &2_000,
        &3_000,
    );
    f.env.ledger().with_mut(|li| li.timestamp = 3_500);
    let returned = f.client.refund_expired(&f.requester, &bid);
    assert_eq!(returned, amount);
    assert_eq!(f.token.balance(&f.requester), start_req);

    let b = f.client.get_bounty(&bid);
    assert_eq!(b.status, BountyStatus::Refunded);
    assert!(f.client.verify_receipt_integrity(&b.refund_receipt, &None));
    assert!(f.client.verify_bounty_receipt_chain(&bid));
}

#[test]
fn unauthorized_duplicate_self_verify_and_double_settlement_rejected() {
    let f = setup();
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];
    let bid = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &200_000_000,
        &hash_of(&f.env, 1),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );

    // Verifier cannot submit as worker (anti-self-verify)
    assert_eq!(
        f.client.try_submit_result(
            &f.v1,
            &bid,
            &hash_of(&f.env, 2),
            &hash_of(&f.env, 3),
            &hash_of(&f.env, 4),
        ),
        Err(Ok(Error::VerifierIsWorker))
    );

    // Verify before any submission fails
    assert_eq!(
        f.client.try_verify(
            &f.v1,
            &bid,
            &true,
            &hash_of(&f.env, 5),
            &hash_of(&f.env, 6),
        ),
        Err(Ok(Error::BountyNotSubmitted))
    );

    f.client.submit_result(
        &f.worker1,
        &bid,
        &hash_of(&f.env, 2),
        &hash_of(&f.env, 3),
        &hash_of(&f.env, 4),
    );

    // Second worker cannot overwrite an active submission
    assert_eq!(
        f.client.try_submit_result(
            &f.worker2,
            &bid,
            &hash_of(&f.env, 9),
            &hash_of(&f.env, 9),
            &hash_of(&f.env, 9),
        ),
        Err(Ok(Error::BountyNotOpen))
    );

    // Non-verifier rejected
    assert_eq!(
        f.client.try_verify(
            &f.outsider,
            &bid,
            &true,
            &hash_of(&f.env, 5),
            &hash_of(&f.env, 6),
        ),
        Err(Ok(Error::UnauthorizedVerifier))
    );

    // v1 votes once, duplicate rejected
    f.client
        .verify(&f.v1, &bid, &true, &hash_of(&f.env, 5), &hash_of(&f.env, 6));
    assert_eq!(
        f.client.try_verify(
            &f.v1,
            &bid,
            &true,
            &hash_of(&f.env, 5),
            &hash_of(&f.env, 6),
        ),
        Err(Ok(Error::AlreadyVoted))
    );

    // v2 settles
    f.client
        .verify(&f.v2, &bid, &true, &hash_of(&f.env, 7), &hash_of(&f.env, 8));

    // Post-settlement calls fail
    assert_eq!(
        f.client.try_verify(
            &f.v2,
            &bid,
            &true,
            &hash_of(&f.env, 7),
            &hash_of(&f.env, 8),
        ),
        Err(Ok(Error::AlreadyFinalized))
    );
    f.env.ledger().with_mut(|li| li.timestamp = 9_999);
    assert_eq!(
        f.client.try_refund_expired(&f.requester, &bid),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn deadline_enforcement_on_submit_and_verify() {
    let f = setup();
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];

    // Submit after submit_deadline rejected
    let bid1 = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &100_000_000,
        &hash_of(&f.env, 91),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );
    f.env.ledger().with_mut(|li| li.timestamp = 2_001);
    assert_eq!(
        f.client.try_submit_result(
            &f.worker1,
            &bid1,
            &hash_of(&f.env, 92),
            &hash_of(&f.env, 93),
            &hash_of(&f.env, 94),
        ),
        Err(Ok(Error::SubmitDeadlinePassed))
    );

    // Verify after verify_deadline rejected
    let bid2 = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &100_000_000,
        &hash_of(&f.env, 95),
        &verifiers,
        &2,
        &1_000,
        &4_000,
        &5_000,
    );
    f.client.submit_result(
        &f.worker1,
        &bid2,
        &hash_of(&f.env, 96),
        &hash_of(&f.env, 97),
        &hash_of(&f.env, 98),
    );
    f.env.ledger().with_mut(|li| li.timestamp = 5_001);
    assert_eq!(
        f.client.try_verify(
            &f.v1,
            &bid2,
            &true,
            &hash_of(&f.env, 99),
            &hash_of(&f.env, 100),
        ),
        Err(Ok(Error::VerifyDeadlinePassed))
    );
}

#[test]
fn validation_guards_on_create_bounty() {
    let f = setup();
    let v = vec![&f.env, f.v1.clone(), f.v2.clone()];

    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &0, &hash_of(&f.env, 1), &v, &1, &500, &2_000, &3_000
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &-5, &hash_of(&f.env, 1), &v, &1, &500, &2_000, &3_000
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &vec![&f.env], &1, &500, &2_000, &3_000
        ),
        Err(Ok(Error::NoVerifiers))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester,
            &f.token_id,
            &100,
            &hash_of(&f.env, 1),
            &vec![&f.env, f.v1.clone(), f.v1.clone()],
            &1,
            &500,
            &2_000,
            &3_000
        ),
        Err(Ok(Error::DuplicateVerifier))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &v, &0, &500, &2_000, &3_000
        ),
        Err(Ok(Error::InvalidQuorum))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &v, &3, &500, &2_000, &3_000
        ),
        Err(Ok(Error::InvalidQuorum))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &v, &1, &(MAX_FEE_BPS + 1), &2_000, &3_000
        ),
        Err(Ok(Error::InvalidFeeBps))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &v, &1, &500, &500, &3_000
        ),
        Err(Ok(Error::InvalidDeadlines))
    );
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &v, &1, &500, &3_000, &2_500
        ),
        Err(Ok(Error::InvalidDeadlines))
    );

    // TooManyVerifiers (> MAX_VERIFIERS)
    let mut too_many = Vec::new(&f.env);
    for _ in 0..=MAX_VERIFIERS {
        too_many.push_back(Address::generate(&f.env));
    }
    assert_eq!(
        f.client.try_create_bounty(
            &f.requester, &f.token_id, &100, &hash_of(&f.env, 1), &too_many, &1, &500, &2_000, &3_000
        ),
        Err(Ok(Error::TooManyVerifiers))
    );
}

#[test]
fn receipt_integrity_and_tamper_detection_for_unknown_ids() {
    let f = setup();
    assert!(!f.client.verify_receipt_integrity(&999, &None));
    assert!(!f.client.verify_bounty_receipt_chain(&999));
    assert_eq!(f.client.try_get_bounty(&999), Err(Ok(Error::BountyNotFound)));
    assert_eq!(f.client.try_get_receipt(&999), Err(Ok(Error::ReceiptNotFound)));
    assert_eq!(
        f.client.try_get_submission(&999),
        Err(Ok(Error::SubmissionNotFound))
    );
}

#[test]
fn multi_bounty_isolation_pagination_and_protocol_stats() {
    let f = setup();
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];

    // Bounty 1: Settled (100 XLM)
    let b1 = f.client.create_bounty(
        &f.requester, &f.token_id, &1_000_000_000, &hash_of(&f.env, 1), &verifiers, &2, &1_000, &2_000, &3_000,
    );
    f.client.submit_result(&f.worker1, &b1, &hash_of(&f.env, 2), &hash_of(&f.env, 3), &hash_of(&f.env, 4));
    f.client.verify(&f.v1, &b1, &true, &hash_of(&f.env, 5), &hash_of(&f.env, 6));
    f.client.verify(&f.v2, &b1, &true, &hash_of(&f.env, 7), &hash_of(&f.env, 8));

    // Bounty 2: Cancelled (200 XLM)
    let b2 = f.client.create_bounty(
        &f.requester, &f.token_id, &2_000_000_000, &hash_of(&f.env, 10), &verifiers, &2, &1_000, &2_000, &3_000,
    );
    f.client.cancel_bounty(&f.requester, &b2);

    // Bounty 3: Timeout Refunded (300 XLM)
    let b3 = f.client.create_bounty(
        &f.requester, &f.token_id, &3_000_000_000, &hash_of(&f.env, 20), &verifiers, &2, &1_000, &2_000, &3_000,
    );
    f.env.ledger().with_mut(|li| li.timestamp = 3_001);
    f.client.refund_expired(&f.requester, &b3);

    // Pagination check
    let page1 = f.client.list_bounties(&1, &2);
    assert_eq!(page1.len(), 2);
    assert_eq!(page1.get_unchecked(0).id, b1);
    assert_eq!(page1.get_unchecked(1).id, b2);
    let page2 = f.client.list_bounties(&3, &10);
    assert_eq!(page2.len(), 1);
    assert_eq!(page2.get_unchecked(0).id, b3);
    assert_eq!(f.client.list_bounties(&99, &10).len(), 0);

    // Protocol stats & zero stuck balance
    let st = f.client.get_stats();
    assert_eq!(st.bounties, 3);
    assert_eq!(st.submissions, 1);
    assert_eq!(st.settled, 1);
    assert_eq!(st.cancelled, 1);
    assert_eq!(st.refunded, 1);
    assert_eq!(st.total_escrowed, 6_000_000_000);
    assert_eq!(st.total_paid_out, 1_000_000_000);
    assert_eq!(st.total_refunded, 5_000_000_000);
    assert_eq!(f.token.balance(&f.client.address), 0);

    assert!(f.client.verify_bounty_receipt_chain(&b1));
    assert!(f.client.verify_bounty_receipt_chain(&b2));
    assert!(f.client.verify_bounty_receipt_chain(&b3));
}

#[test]
fn verifier_and_worker_reputation_accumulates_across_bounties() {
    let f = setup();
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];

    for i in 1u8..=2u8 {
        let bid = f.client.create_bounty(
            &f.requester,
            &f.token_id,
            &500_000_000,
            &hash_of(&f.env, i),
            &verifiers,
            &2,
            &1_000,
            &2_000,
            &3_000,
        );
        f.client.submit_result(
            &f.worker1,
            &bid,
            &hash_of(&f.env, i + 10),
            &hash_of(&f.env, i + 20),
            &hash_of(&f.env, i + 30),
        );
        f.client
            .verify(&f.v1, &bid, &true, &hash_of(&f.env, i + 40), &hash_of(&f.env, i + 50));
        f.client
            .verify(&f.v2, &bid, &true, &hash_of(&f.env, i + 60), &hash_of(&f.env, i + 70));
    }

    let wp = f.client.get_worker_profile(&f.worker1);
    assert_eq!(wp.submissions, 2);
    assert_eq!(wp.settled_bounties, 2);
    assert_eq!(wp.total_earned, 900_000_000);

    let vp1 = f.client.get_verifier_profile(&f.v1);
    assert_eq!(vp1.total_votes, 2);
    assert_eq!(vp1.approvals, 2);
    assert_eq!(vp1.settled_agreements, 2);
    assert_eq!(vp1.total_earned, 50_000_000);
}
