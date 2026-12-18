#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# One-command SIC autonomous agent demo (issue #25).
#
#   ./examples/agent-demo/run.sh             dry-run (default, sends nothing)
#   ./examples/agent-demo/run.sh --execute   local Anvil + MockUSDC deploy + full lifecycle
#
# The execute path reuses the existing local deploy flow
# (script/DeployLocal.s.sol): it starts Anvil, deploys MockUSDC and
# SICEscrow, mints mock USDC to the poster, then runs agent-demo.ts, which
# drives post-and-assign / submit / accept and post-and-assign / submit /
# finalize through the SDK with two separate keys.
#
# If SIC_ESCROW_ADDRESS is set, --execute skips Anvil and the deploy and
# runs against that deployment instead (for example Base Sepolia). Base
# mainnet (8453) is refused unless SIC_MAINNET=true; that check lives in
# agent-demo.ts and in the SDK.
#
# The deployer key below is Anvil account #0 from the Foundry book. It is
# public, shared by every local Anvil, and holds no value. It is only ever
# used against the local Anvil this script starts.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ -d "${HOME}/.foundry/bin" ]]; then
  export PATH="${HOME}/.foundry/bin:${PATH}"
fi

MODE="dry-run"
case "${1:-}" in
  ""|--dry-run) MODE="dry-run" ;;
  --execute) MODE="execute" ;;
  -h|--help)
    echo "Usage: ./examples/agent-demo/run.sh [--dry-run | --execute]"
    echo "Dry-run is the default and sends nothing."
    exit 0
    ;;
  *)
    echo "Unknown argument: $1" >&2
    echo "Usage: ./examples/agent-demo/run.sh [--dry-run | --execute]" >&2
    exit 1
    ;;
esac

for cmd in node npm; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing ${cmd}. Install Node.js 20+." >&2
    exit 1
  fi
done

if [[ ! -d sdk/node_modules ]]; then
  echo "Installing SDK dependencies"
  npm install --prefix sdk --no-fund --no-audit
fi

if [[ ! -d examples/agent-demo/node_modules ]]; then
  echo "Installing agent demo dependencies"
  npm install --prefix examples/agent-demo --no-fund --no-audit
fi

if [[ "${MODE}" == "dry-run" ]]; then
  exec npx --prefix sdk tsx examples/agent-demo/agent-demo.ts --dry-run
fi

# Execute against an existing deployment when one is configured.
if [[ -n "${SIC_ESCROW_ADDRESS:-}" ]]; then
  exec npx --prefix sdk tsx examples/agent-demo/agent-demo.ts --execute
fi

# Local path: Anvil + the existing DeployLocal flow + the demo.
for cmd in forge anvil cast; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing ${cmd}. Install Foundry (https://book.getfoundry.sh/getting-started/installation)." >&2
    exit 1
  fi
done

PORT="${SIC_DEMO_PORT:-18545}"
RPC="http://127.0.0.1:${PORT}"
ANVIL_DEPLOYER_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"

if timeout 1 bash -c "echo >/dev/tcp/127.0.0.1/${PORT}" 2>/dev/null; then
  echo "Port ${PORT} is already in use. Stop that process or set SIC_DEMO_PORT." >&2
  exit 1
fi

if [[ ! -d lib/forge-std || ! -d lib/openzeppelin-contracts ]]; then
  # Same pinned versions as the Makefile / foundry.lock. --no-git keeps the
  # demo from staging submodules into the user's git index; lib/ is ignored.
  echo "Installing pinned Foundry dependencies"
  forge install --no-git foundry-rs/forge-std@v1.11.0 OpenZeppelin/openzeppelin-contracts@v5.3.0
fi

ANVIL_PID=""
cleanup() {
  if [[ -n "${ANVIL_PID}" ]] && kill -0 "${ANVIL_PID}" 2>/dev/null; then
    kill "${ANVIL_PID}" 2>/dev/null || true
    wait "${ANVIL_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "Starting Anvil on ${RPC}"
anvil --host 127.0.0.1 --port "${PORT}" --chain-id 31337 --silent > /tmp/sic-agent-demo-anvil.log 2>&1 &
ANVIL_PID=$!

ready=0
for _ in $(seq 1 50); do
  if cast chain-id --rpc-url "${RPC}" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 0.1
done
if [[ "${ready}" -ne 1 ]]; then
  echo "Anvil did not become ready. Log:" >&2
  cat /tmp/sic-agent-demo-anvil.log >&2 || true
  exit 1
fi

echo "Deploying MockUSDC and SICEscrow (script/DeployLocal.s.sol)"
PRIVATE_KEY="${ANVIL_DEPLOYER_KEY}" forge script script/DeployLocal.s.sol:DeployLocal \
  --rpc-url "${RPC}" \
  --broadcast \
  --non-interactive

echo "Running the two-agent lifecycle through the SDK"
SIC_RPC_URL="${RPC}" npx --prefix sdk tsx examples/agent-demo/agent-demo.ts --execute
