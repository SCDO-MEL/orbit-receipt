#!/usr/bin/env bash
# OrbitReceipt v2 — Stellar Testnet CLI demo & verification script.
#
# Modes:
#   inspect      Read-only: inspect live stats, bounties, receipts & integrity (no keys needed)
#   fund         Generate & fund 4 local testnet identities via Friendbot
#   lifecycle    Scenario A: Happy-path 50 XLM, 2-of-2 Approve -> 45 XLM worker + 2.5 XLM x 2 verifiers + Settlement receipt
#   adversarial  Scenario B: Safety paths — (1) Verifier Reject -> Reopen, (2) Pre-submit cancel_bounty -> 100% XLM returned + Refund receipt
#   all          Run both Scenario A (lifecycle) and Scenario B (adversarial)
#
# Usage:
#   ./scripts/demo_testnet.sh inspect
#   ./scripts/demo_testnet.sh fund [identity-prefix]
#   ./scripts/demo_testnet.sh lifecycle [identity-prefix]
#   ./scripts/demo_testnet.sh adversarial [identity-prefix]
#   ./scripts/demo_testnet.sh all [identity-prefix]

set -euo pipefail

CONTRACT_ID="${CONTRACT_ID:-CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP}"
NETWORK="${NETWORK:-testnet}"
MODE="${1:-inspect}"
PFX="${2:-orbit-demo}"

h() { printf '%s' "$1" | sha256sum | awk '{print $1}'; }

ro() {
  local src="${READ_SOURCE:-GB3RZ2LMPP6MUCIANXY6NDKXTVD3FAEK7NQHIHBPSSB7RR2S5GAOJF27}"
  stellar contract invoke --id "$CONTRACT_ID" --source-account "$src" --network "$NETWORK" --send=no -- "$@" 2>/dev/null
}

run_tx() {
  local label="$1" src="$2"; shift 2
  echo "-> $label (source: $src)"
  stellar contract invoke --id "$CONTRACT_ID" --source "$src" --network "$NETWORK" "$@"
}

inspect() {
  echo "== OrbitReceipt Testnet Inspection =="
  echo "Contract: $CONTRACT_ID"
  echo "Explorer: https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"
  echo
  echo "-- get_stats --"
  ro get_stats; echo
  echo "-- get_bounty(1) --"
  ro get_bounty --bounty_id 1; echo
  echo "-- list_bounty_receipts(1) --"
  ro list_bounty_receipts --bounty_id 1; echo
  echo "-- verify_receipt_integrity (receipts 1..4) --"
  for rid in 1 2 3 4; do
    d=$(ro get_receipt_digest --receipt_id "$rid" | tr -d '"')
    ok=$(ro verify_receipt_integrity --receipt_id "$rid" --expected_digest "$d")
    bad=$(ro verify_receipt_integrity --receipt_id "$rid" --expected_digest "$(printf 'ff%.0s' {1..32})")
    echo "  receipt #$rid digest=$d valid=$ok tampered=$bad"
  done
  echo "-- verify_bounty_receipt_chain(1) (v2) --"
  ro verify_bounty_receipt_chain --bounty_id 1 || echo "  (not present on v1 deployment; available on v2)"
}

fund() {
  for role in requester worker verifier1 verifier2; do
    local name="$PFX-$role"
    if ! stellar keys address "$name" >/dev/null 2>&1; then
      stellar keys generate "$name" --network "$NETWORK" --fund
    else
      echo "Identity $name already exists: $(stellar keys address "$name")"
    fi
  done
  echo "Funded identities:"
  for role in requester worker verifier1 verifier2; do
    echo "  $PFX-$role: $(stellar keys address "$PFX-$role")"
  done
}

lifecycle() {
  local xlm req wrk v1 v2 now bid
  xlm=$(stellar contract id asset --asset native --network "$NETWORK")
  req=$(stellar keys address "$PFX-requester")
  wrk=$(stellar keys address "$PFX-worker")
  v1=$(stellar keys address "$PFX-verifier1")
  v2=$(stellar keys address "$PFX-verifier2")
  now=$(date +%s)

  echo "== Scenario A: Happy-Path 50 XLM, 2-of-2 Approve -> Deterministic Settlement =="
  echo "Native XLM SAC: $xlm"

  echo; echo "== A1. create_bounty: requester escrows 50 XLM, verifiers [v1, v2], quorum 2, fee 10% =="
  run_tx "create_bounty" "$PFX-requester" -- create_bounty \
    --requester "$req" --token "$xlm" --amount 500000000 \
    --task_spec_hash "$(h "orbit-v2-happy-spec-$now")" \
    --verifiers "$(printf '["%s","%s"]' "$v1" "$v2")" --quorum 2 --verifier_fee_bps 1000 \
    --submit_deadline "$((now + 3600))" --verify_deadline "$((now + 7200))"
  bid=$(ro get_stats | sed -E 's/.*"bounties":([0-9]+).*/\1/')
  echo "   bounty id: $bid"

  echo; echo "== A2. submit_result: worker TRAIN commitment =="
  run_tx "submit_result" "$PFX-worker" -- submit_result --worker "$wrk" --bounty_id "$bid" \
    --output_hash "$(h "orbit-v2-output-$bid")" \
    --artifact_uri_hash "$(h "ipfs://orbit-v2-artifact-$bid")" \
    --metrics_hash "$(h '{"val_loss":1.18,"accuracy":0.942}')"

  echo; echo "== A3. verify #1: verifier1 approves =="
  run_tx "verify(v1=approve)" "$PFX-verifier1" -- verify --verifier "$v1" --bounty_id "$bid" --approved true \
    --proof_hash "$(h "orbit-v2-v1-proof-$bid")" --notes_hash "$(h "reproduced-exact-seed-42")"

  echo; echo "== A4. verify #2: verifier2 approves -> 2-of-2 quorum -> 45 XLM worker + 2.5 XLM x 2 verifiers + Settlement receipt =="
  run_tx "verify(v2=approve)" "$PFX-verifier2" -- verify --verifier "$v2" --bounty_id "$bid" --approved true \
    --proof_hash "$(h "orbit-v2-v2-proof-$bid")" --notes_hash "$(h "reproduced-exact-seed-42")"

  echo; echo "== A5. Verify whole receipt chain & reputation profiles =="
  ro get_bounty --bounty_id "$bid"; echo
  ro verify_bounty_receipt_chain --bounty_id "$bid" || true; echo
  ro get_worker_profile --worker "$wrk" || true; echo
  ro get_verifier_profile --verifier "$v1" || true; echo
}

adversarial() {
  local xlm req wrk v1 v2 now bid_rej bid_can
  xlm=$(stellar contract id asset --asset native --network "$NETWORK")
  req=$(stellar keys address "$PFX-requester")
  wrk=$(stellar keys address "$PFX-worker")
  v1=$(stellar keys address "$PFX-verifier1")
  v2=$(stellar keys address "$PFX-verifier2")
  now=$(date +%s)

  echo "== Scenario B: Adversarial / Safety Paths (Reject + Cancel Refund Receipt) =="

  echo; echo "== B1. Create 10 XLM bounty (2-of-2) -> Worker submits -> Verifier1 Rejects -> Bounty Reopens =="
  run_tx "create_bounty(reject-test)" "$PFX-requester" -- create_bounty \
    --requester "$req" --token "$xlm" --amount 100000000 \
    --task_spec_hash "$(h "orbit-v2-reject-spec-$now")" \
    --verifiers "$(printf '["%s","%s"]' "$v1" "$v2")" --quorum 2 --verifier_fee_bps 1000 \
    --submit_deadline "$((now + 3600))" --verify_deadline "$((now + 7200))"
  bid_rej=$(ro get_stats | sed -E 's/.*"bounties":([0-9]+).*/\1/')

  run_tx "submit_result(bad-output)" "$PFX-worker" -- submit_result --worker "$wrk" --bounty_id "$bid_rej" \
    --output_hash "$(h "corrupted-weights-$bid_rej")" \
    --artifact_uri_hash "$(h "ipfs://bad-artifact-$bid_rej")" \
    --metrics_hash "$(h '{"val_loss":9.99}')"

  run_tx "verify(v1=reject)" "$PFX-verifier1" -- verify --verifier "$v1" --bounty_id "$bid_rej" --approved false \
    --proof_hash "$(h "mismatch-eval-log-$bid_rej")" --notes_hash "$(h "failed-repro-check")"

  echo "   Bounty #$bid_rej status after reject (should reopen as Open):"
  ro get_bounty --bounty_id "$bid_rej"; echo

  echo; echo "== B2. Create 15 XLM bounty -> cancel_bounty before submission -> 100% XLM returned + Refund receipt (v2) =="
  run_tx "create_bounty(cancel-test)" "$PFX-requester" -- create_bounty \
    --requester "$req" --token "$xlm" --amount 150000000 \
    --task_spec_hash "$(h "orbit-v2-cancel-spec-$now")" \
    --verifiers "$(printf '["%s","%s"]' "$v1" "$v2")" --quorum 2 --verifier_fee_bps 1000 \
    --submit_deadline "$((now + 3600))" --verify_deadline "$((now + 7200))"
  bid_can=$(ro get_stats | sed -E 's/.*"bounties":([0-9]+).*/\1/')

  run_tx "cancel_bounty" "$PFX-requester" -- cancel_bounty --requester "$req" --bounty_id "$bid_can"
  echo "   Bounty #$bid_can final state & chain integrity:"
  ro get_bounty --bounty_id "$bid_can"; echo
  ro verify_bounty_receipt_chain --bounty_id "$bid_can" || true; echo
  ro get_stats; echo
}

case "$MODE" in
  inspect) inspect ;;
  fund) fund ;;
  lifecycle) lifecycle ;;
  adversarial) adversarial ;;
  all) lifecycle; echo; adversarial ;;
  *) echo "usage: $0 {inspect|fund|lifecycle|adversarial|all} [identity-prefix]" >&2; exit 1 ;;
esac
