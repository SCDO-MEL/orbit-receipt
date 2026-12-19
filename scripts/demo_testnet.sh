#!/usr/bin/env bash
# OrbitReceipt - reproducible Stellar Testnet demo.
#
# Usage:
#   scripts/demo_testnet.sh inspect          # read-only: inspect live Bounty #1 and its TRAIN/VERIFY/Settlement receipts
#   scripts/demo_testnet.sh lifecycle [PFX]  # run a fresh bounty lifecycle on Testnet (submits real Testnet transactions)
#   scripts/demo_testnet.sh fund [PFX]       # create/fund the Testnet identities used by lifecycle
#
# No secret keys are stored in this repository. Identities live in the local Stellar CLI
# keystore (~/.config/stellar/identity) and are funded by Testnet Friendbot.
set -euo pipefail
export PATH="$HOME/.cargo/bin:$PATH"

NETWORK="testnet"
CONTRACT_ID="${ORBIT_CONTRACT_ID:-CAW6ZGPACV5EVONF2ZONHWBMWPHJS2NBWS2BFXTBNHDEUMSBATDVV4ET}"
MODE="${1:-inspect}"
PFX="${2:-orbit}"
READ_SOURCE="${PFX}-deployer"

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing required tool: $1" >&2; exit 1; }; }
need stellar
need sha256sum

ro() { # read-only invoke
  stellar contract invoke --id "$CONTRACT_ID" --source "$READ_SOURCE" --network "$NETWORK" --send=no -- "$@" 2>/dev/null
}

tx_link() { echo "   https://stellar.expert/explorer/testnet/tx/$1"; }

inspect() {
  echo "== OrbitReceipt on Stellar Testnet =="
  echo "Contract: $CONTRACT_ID"
  echo "Explorer: https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"
  echo
  echo "-- get_stats --";              ro get_stats
  local n
  n=$(ro get_stats | sed -E 's/.*"bounties":([0-9]+).*/\1/')
  for ((i = 1; i <= n; i++)); do
    echo
    echo "-- get_bounty($i) --";       ro get_bounty --bounty_id "$i"
    echo "-- list_bounty_submissions($i) --"; ro list_bounty_submissions --bounty_id "$i"
    echo "-- list_bounty_receipts($i) --";    ro list_bounty_receipts --bounty_id "$i"
  done
  echo
  echo "-- receipt digests + verify_receipt_integrity --"
  local total
  total=$(ro get_stats | sed -E 's/.*"receipts":([0-9]+).*/\1/')
  for ((r = 1; r <= total; r++)); do
    local d ok okd
    d=$(ro get_receipt_digest --receipt_id "$r")
    ok=$(ro verify_receipt_integrity --receipt_id "$r")
    okd=$(ro verify_receipt_integrity --receipt_id "$r" --expected_digest "$d")
    echo "receipt #$r  integrity=$ok  integrity(expected_digest)=$okd  digest=$d"
  done
}

ensure_identity() {
  local name="$1"
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    stellar keys generate "$name" --network "$NETWORK" --fund >/dev/null 2>&1
  else
    stellar keys fund "$name" --network "$NETWORK" >/dev/null 2>&1 || true
  fi
  echo "$name = $(stellar keys address "$name")"
}

fund() {
  echo "== Ensuring Testnet identities (Friendbot-funded, keys stay in local CLI keystore) =="
  for role in deployer requester worker verifier1 verifier2; do ensure_identity "$PFX-$role"; done
}

h() { printf '%s' "$1" | sha256sum | awk '{print $1}'; }

run_tx() { # run_tx <label> <source> -- <args...>
  local label="$1" src="$2"; shift 2
  local log; log=$(mktemp)
  stellar contract invoke --id "$CONTRACT_ID" --source "$src" --network "$NETWORK" "$@" >"$log.out" 2>"$log.err" || { cat "$log.err" >&2; exit 1; }
  local hash; hash=$(grep -oE 'explorer/testnet/tx/[0-9a-f]{64}' "$log.err" | head -1 | sed 's#.*/##')
  echo "$label -> result: $(tail -1 "$log.out")"
  [ -n "$hash" ] && tx_link "$hash"
  rm -f "$log" "$log.out" "$log.err"
}

lifecycle() {
  fund
  local xlm req wrk v1 v2 now bid
  xlm=$(stellar contract id asset --asset native --network "$NETWORK")
  req=$(stellar keys address "$PFX-requester")
  wrk=$(stellar keys address "$PFX-worker")
  v1=$(stellar keys address "$PFX-verifier1")
  v2=$(stellar keys address "$PFX-verifier2")
  now=$(date +%s)
  echo "Native XLM SAC: $xlm"

  echo; echo "== 1. create_bounty: requester escrows 10 XLM, verifiers [v1, v2], quorum 2, fee 10% =="
  run_tx "create_bounty" "$PFX-requester" -- create_bounty \
    --requester "$req" --token "$xlm" --amount 100000000 \
    --task_spec_hash "$(h "demo-task-spec-$(date +%s)")" \
    --verifiers "[\"$v1\",\"$v2\"]" --quorum 2 --verifier_fee_bps 1000 \
    --submit_deadline "$((now + 3600))" --verify_deadline "$((now + 7200))"
  bid=$(ro get_stats | sed -E 's/.*"bounties":([0-9]+).*/\1/')
  echo "   bounty id: $bid"

  echo; echo "== 2. submit_result: worker TRAIN commitment =="
  run_tx "submit_result" "$PFX-worker" -- submit_result --worker "$wrk" --bounty_id "$bid" \
    --output_hash "$(h "demo-output-$bid")" --artifact_uri_hash "$(h "ipfs://demo-artifact-$bid")" \
    --metrics_hash "$(h "{\"val_loss\":1.41}")"

  echo; echo "== 3. verify #1: verifier1 approves =="
  run_tx "verify(v1)" "$PFX-verifier1" -- verify --verifier "$v1" --bounty_id "$bid" --approved true \
    --proof_hash "$(h "demo-v1-proof-$bid")" --notes_hash "$(h "demo-v1-notes-$bid")"

  echo; echo "== 4. verify #2: verifier2 approves -> quorum -> deterministic settlement =="
  run_tx "verify(v2)" "$PFX-verifier2" -- verify --verifier "$v2" --bounty_id "$bid" --approved true \
    --proof_hash "$(h "demo-v2-proof-$bid")" --notes_hash "$(h "demo-v2-notes-$bid")"

  echo; echo "== 5. Final state =="
  ro get_bounty --bounty_id "$bid"; echo
  ro list_bounty_receipts --bounty_id "$bid"; echo
  ro get_stats; echo
}

case "$MODE" in
  inspect) inspect ;;
  fund) fund ;;
  lifecycle) lifecycle ;;
  *) echo "usage: $0 {inspect|fund|lifecycle} [identity-prefix]" >&2; exit 1 ;;
esac
