#!/usr/bin/env bash
# OrbitReceipt v2 — One-Command Judge Verification Script (Zero Secrets Required)
# Verifies live Stellar Testnet v2 contract, TypeScript SDK, AI Agent Demo,
# Web RPC smoke test, and (if Rust/cargo is installed) all 16 Soroban unit tests.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACT_ID="CCDQPQVMJHE72QMNDTH2JNUWGMB3TCFIR4YS4PAYVYGRWDJVH73DT6DP"

SDK_STATUS="FAIL"
AGENT_STATUS="FAIL"
WEB_SMOKE_STATUS="FAIL"
CARGO_STATUS="SKIPPED"

echo "========================================================================"
echo " OrbitReceipt v2 — Stellar Hacks: Full Orbit Judge Verification"
echo " Contract: ${CONTRACT_ID}"
echo " Explorer: https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}"
echo " Live UI:  https://scdo-mel.github.io/orbit-receipt/"
echo " Video:    https://youtu.be/d490cYNYmLs"
echo "========================================================================"

echo ""
echo "[1/4] Building & testing @orbit-receipt/sdk (unit + live Testnet audit)..."
cd "${ROOT_DIR}/sdk"
if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund
fi
npm test
SDK_STATUS="PASS"

echo ""
echo "[2/4] Running Autonomous AI Agent Verification Demo..."
cd "${ROOT_DIR}"
node examples/ai-agent-verifier/run.mjs
AGENT_STATUS="PASS"

echo ""
echo "[3/4] Running Web live Stellar Testnet RPC smoke test..."
cd "${ROOT_DIR}/web"
if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund
fi
npm run smoke
WEB_SMOKE_STATUS="PASS"

echo ""
echo "[4/4] Checking Rust / Soroban smart contract unit tests..."
cd "${ROOT_DIR}"
if command -v cargo >/dev/null 2>&1; then
  cargo test --workspace
  CARGO_STATUS="PASS"
else
  echo "  (cargo not found on this machine — skipping local Rust build; live Testnet contract already verified above.)"
  CARGO_STATUS="SKIPPED (no cargo)"
fi

echo ""
echo "========================================================================"
echo " JUDGE VERIFICATION SUMMARY"
echo "------------------------------------------------------------------------"
printf "  %-42s %s\n" "1. TypeScript SDK (unit + live Testnet)" "${SDK_STATUS}"
printf "  %-42s %s\n" "2. Autonomous AI Agent Verification Demo" "${AGENT_STATUS}"
printf "  %-42s %s\n" "3. Web Live Testnet RPC Smoke Test" "${WEB_SMOKE_STATUS}"
printf "  %-42s %s\n" "4. Soroban Contract Unit Tests (16 tests)" "${CARGO_STATUS}"
echo "------------------------------------------------------------------------"
echo "  Stellar Expert: https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}"
echo "  Live Web Demo:  https://scdo-mel.github.io/orbit-receipt/"
echo "  YouTube Demo:   https://youtu.be/d490cYNYmLs"
echo "========================================================================"
