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
    let amount: i128 = 1_000_000_000; // 100 XLM in stroops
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

    // Worker submits TRAIN commitment
    let sub_id = f.client.submit_result(
        &f.worker1,
        &bounty_id,
        &hash_of(&f.env, 10),
        &hash_of(&f.env, 11),
        &hash_of(&f.env, 12),
    );
    assert_eq!(sub_id, 1);

    let b_after_train = f.client.get_bounty(&bounty_id);
    assert_eq!(b_after_train.status, BountyStatus::Submitted);
    let sub = f.client.get_submission(&sub_id);
    assert_eq!(sub.status, SubmissionStatus::Pending);
    let train_rid = sub.train_receipt;
    assert_eq!(train_rid, 1);

    // Verifier 1 approves (1 of 2)
    let v1_rid = f.client.verify(
        &f.v1,
        &bounty_id,
        &true,
        &hash_of(&f.env, 21),
        &hash_of(&f.env, 22),
    );
    assert_eq!(v1_rid, 2);
    assert_eq!(f.client.get_bounty(&bounty_id).status, BountyStatus::Submitted);
    assert_eq!(f.client.get_vote(&sub_id, &f.v1), Some(v1_rid));

    // Verifier 2 approves (2 of 2 -> deterministic settlement)
    let v2_rid = f.client.verify(
        &f.v2,
        &bounty_id,
        &true,
        &hash_of(&f.env, 31),
        &hash_of(&f.env, 32),
    );
    assert_eq!(v2_rid, 3);

    // Verify exact balances after settlement
    let settled = f.client.get_bounty(&bounty_id);
    assert_eq!(settled.status, BountyStatus::Settled);
    assert_eq!(settled.paid_to_worker, 900_000_000);
    assert_eq!(settled.paid_to_verifiers, 100_000_000);
    assert_eq!(settled.settlement_receipt, 4);

    assert_eq!(f.token.balance(&f.client.address), 0);
    assert_eq!(f.token.balance(&f.worker1), 900_000_000);
    assert_eq!(f.token.balance(&f.v1), 50_000_000);
    assert_eq!(f.token.balance(&f.v2), 50_000_000);
    assert_eq!(f.token.balance(&f.v3), 0);

    // Verify receipts list and cryptographic integrity on Train, Verify, and Settlement receipts
    let receipts = f.client.list_bounty_receipts(&bounty_id);
    assert_eq!(receipts.len(), 4);
    assert_eq!(receipts.get(0).unwrap().kind, ReceiptKind::Train);
    assert_eq!(receipts.get(1).unwrap().kind, ReceiptKind::Verify);
    assert_eq!(receipts.get(2).unwrap().kind, ReceiptKind::Verify);
    assert_eq!(receipts.get(3).unwrap().kind, ReceiptKind::Settlement);

    for rid in [train_rid, v1_rid, v2_rid, settled.settlement_receipt] {
        let digest = f.client.get_receipt_digest(&rid);
        assert!(f.client.verify_receipt_integrity(&rid, &None));
        assert!(f.client.verify_receipt_integrity(&rid, &Some(digest)));
        assert!(!f.client.verify_receipt_integrity(&rid, &Some(hash_of(&f.env, 255))));
    }
    assert!(!f.client.verify_receipt_integrity(&999, &None));

    // Verify global stats
    let st = f.client.get_stats();
    assert_eq!(st.bounties, 1);
    assert_eq!(st.submissions, 1);
    assert_eq!(st.receipts, 4);
    assert_eq!(st.settled, 1);
    assert_eq!(st.refunded, 0);
    assert_eq!(st.total_escrowed, amount);
    assert_eq!(st.total_paid_out, amount);
}

#[test]
fn rejection_reopens_bounty_then_second_worker_settles() {
    let f = setup();
    let amount: i128 = 500_000_000;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone(), f.v3.clone()];

    let bounty_id = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 2),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );

    // Worker 1 submits bad result
    let sub1 = f.client.submit_result(
        &f.worker1,
        &bounty_id,
        &hash_of(&f.env, 40),
        &hash_of(&f.env, 41),
        &hash_of(&f.env, 42),
    );

    // 2 rejections out of 3 with quorum=2 -> approval impossible -> Rejected & Reopened
    f.client.verify(&f.v1, &bounty_id, &false, &hash_of(&f.env, 43), &hash_of(&f.env, 44));
    assert_eq!(f.client.get_bounty(&bounty_id).status, BountyStatus::Submitted);

    f.client.verify(&f.v2, &bounty_id, &false, &hash_of(&f.env, 45), &hash_of(&f.env, 46));
    assert_eq!(f.client.get_submission(&sub1).status, SubmissionStatus::Rejected);
    assert_eq!(f.client.get_bounty(&bounty_id).status, BountyStatus::Open);

    // Worker 2 submits valid result before submit_deadline
    let sub2 = f.client.submit_result(
        &f.worker2,
        &bounty_id,
        &hash_of(&f.env, 50),
        &hash_of(&f.env, 51),
        &hash_of(&f.env, 52),
    );
    assert_eq!(sub2, 2);
    assert_eq!(f.client.list_bounty_submissions(&bounty_id).len(), 2);

    // Verifier 1 and Verifier 3 approve submission 2
    f.client.verify(&f.v1, &bounty_id, &true, &hash_of(&f.env, 53), &hash_of(&f.env, 54));
    f.client.verify(&f.v3, &bounty_id, &true, &hash_of(&f.env, 55), &hash_of(&f.env, 56));

    let b = f.client.get_bounty(&bounty_id);
    assert_eq!(b.status, BountyStatus::Settled);
    assert_eq!(f.client.get_submission(&sub2).status, SubmissionStatus::Approved);
    assert_eq!(f.token.balance(&f.worker1), 0);
    assert_eq!(f.token.balance(&f.worker2), 450_000_000);
    assert_eq!(f.token.balance(&f.v1), 25_000_000);
    assert_eq!(f.token.balance(&f.v2), 0);
    assert_eq!(f.token.balance(&f.v3), 25_000_000);
    assert!(f.client.verify_receipt_integrity(&b.settlement_receipt, &None));
}

#[test]
fn unauthorized_duplicate_self_verify_and_double_settlement_rejected() {
    let f = setup();
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];

    let bounty_id = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &200_000_000,
        &hash_of(&f.env, 3),
        &verifiers,
        &2,
        &500,
        &2_000,
        &3_000,
    );

    // Designated verifier v1 is blocked from submitting as worker (separation of TRAIN/VERIFY duties)
    let self_submit = f.client.try_submit_result(
        &f.v1,
        &bounty_id,
        &hash_of(&f.env, 60),
        &hash_of(&f.env, 61),
        &hash_of(&f.env, 62),
    );
    assert_eq!(self_submit, Err(Ok(Error::VerifierIsWorker)));

    // Independent worker submits TRAIN commitment
    f.client.submit_result(
        &f.worker1,
        &bounty_id,
        &hash_of(&f.env, 60),
        &hash_of(&f.env, 61),
        &hash_of(&f.env, 62),
    );

    // Outsider cannot verify
    let outsider_res = f.client.try_verify(
        &f.outsider,
        &bounty_id,
        &true,
        &hash_of(&f.env, 65),
        &hash_of(&f.env, 66),
    );
    assert_eq!(outsider_res, Err(Ok(Error::UnauthorizedVerifier)));

    // v2 votes once, duplicate vote fails
    f.client.verify(
        &f.v2,
        &bounty_id,
        &true,
        &hash_of(&f.env, 67),
        &hash_of(&f.env, 68),
    );
    let dup_res = f.client.try_verify(
        &f.v2,
        &bounty_id,
        &true,
        &hash_of(&f.env, 69),
        &hash_of(&f.env, 70),
    );
    assert_eq!(dup_res, Err(Ok(Error::AlreadyVoted)));

    // Separate bounty to test double-settlement prevention
    let b2 = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &100_000_000,
        &hash_of(&f.env, 4),
        &vec![&f.env, f.v1.clone(), f.v2.clone()],
        &1,
        &500,
        &2_000,
        &3_000,
    );
    f.client.submit_result(
        &f.worker1,
        &b2,
        &hash_of(&f.env, 71),
        &hash_of(&f.env, 72),
        &hash_of(&f.env, 73),
    );
    f.client.verify(&f.v1, &b2, &true, &hash_of(&f.env, 74), &hash_of(&f.env, 75));
    assert_eq!(f.client.get_bounty(&b2).status, BountyStatus::Settled);

    // Second verifier cannot trigger another settlement
    let post_settle = f.client.try_verify(
        &f.v2,
        &b2,
        &true,
        &hash_of(&f.env, 76),
        &hash_of(&f.env, 77),
    );
    assert_eq!(post_settle, Err(Ok(Error::AlreadyFinalized)));

    // Refund after settlement also rejected
    f.env.ledger().with_mut(|li| li.timestamp = 4_000);
    assert_eq!(
        f.client.try_refund_expired(&f.requester, &b2),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn refund_expired_returns_exact_escrow_after_deadline() {
    let f = setup();
    let amount: i128 = 300_000_000;
    let verifiers = vec![&f.env, f.v1.clone(), f.v2.clone()];

    let start_bal = f.token.balance(&f.requester);
    let bounty_id = f.client.create_bounty(
        &f.requester,
        &f.token_id,
        &amount,
        &hash_of(&f.env, 5),
        &verifiers,
        &2,
        &1_000,
        &2_000,
        &3_000,
    );

    // Submit a result that never reaches quorum
    let sub_id = f.client.submit_result(
        &f.worker1,
        &bounty_id,
        &hash_of(&f.env, 80),
        &hash_of(&f.env, 81),
        &hash_of(&f.env, 82),
    );

    // Before verify_deadline -> rejected
    assert_eq!(
        f.client.try_refund_expired(&f.requester, &bounty_id),
        Err(Ok(Error::VerifyDeadlineNotReached))
    );

    // Advance past verify_deadline
    f.env.ledger().with_mut(|li| li.timestamp = 3_001);

    // Non-requester cannot refund
    assert_eq!(
        f.client.try_refund_expired(&f.outsider, &bounty_id),
        Err(Ok(Error::NotRequester))
    );

    // Requester reclaims exact escrowed amount
    let refunded = f.client.refund_expired(&f.requester, &bounty_id);
    assert_eq!(refunded, amount);
    assert_eq!(f.token.balance(&f.requester), start_bal);
    assert_eq!(f.token.balance(&f.client.address), 0);
    assert_eq!(f.client.get_bounty(&bounty_id).status, BountyStatus::Refunded);
    assert_eq!(f.client.get_submission(&sub_id).status, SubmissionStatus::Rejected);

    let st = f.client.get_stats();
    assert_eq!(st.refunded, 1);
    assert_eq!(st.total_refunded, amount);

    // Second refund fails
    assert_eq!(
        f.client.try_refund_expired(&f.requester, &bounty_id),
        Err(Ok(Error::AlreadyFinalized))
    );
}

#[test]
fn validation_guards_on_create_bounty() {
    let f = setup();
    let v = vec![&f.env, f.v1.clone(), f.v2.clone()];

    assert_eq!(
        f.client.try_create_bounty(&f.requester, &f.token_id, &0, &hash_of(&f.env, 9), &v, &1, &0, &2_000, &3_000),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.client.try_create_bounty(&f.requester, &f.token_id, &100, &hash_of(&f.env, 9), &vec![&f.env], &1, &0, &2_000, &3_000),
        Err(Ok(Error::NoVerifiers))
    );
    assert_eq!(
        f.client.try_create_bounty(&f.requester, &f.token_id, &100, &hash_of(&f.env, 9), &vec![&f.env, f.v1.clone(), f.v1.clone()], &1, &0, &2_000, &3_000),
        Err(Ok(Error::DuplicateVerifier))
    );
    assert_eq!(
        f.client.try_create_bounty(&f.requester, &f.token_id, &100, &hash_of(&f.env, 9), &v, &3, &0, &2_000, &3_000),
        Err(Ok(Error::InvalidQuorum))
    );
    assert_eq!(
        f.client.try_create_bounty(&f.requester, &f.token_id, &100, &hash_of(&f.env, 9), &v, &1, &5_001, &2_000, &3_000),
        Err(Ok(Error::InvalidFeeBps))
    );
    assert_eq!(
        f.client.try_create_bounty(&f.requester, &f.token_id, &100, &hash_of(&f.env, 9), &v, &1, &0, &3_000, &2_000),
        Err(Ok(Error::InvalidDeadlines))
    );
}
