# Autonomous agent demo

Two agents, two keys, one escrow. A poster agent locks USDC and assigns a
task to a worker agent in a single call, the worker submits a result, and
the task settles. The demo runs the lifecycle twice so both settlement
paths are exercised end to end through the SDK in
[`sdk/src/client.ts`](../../sdk/src/client.ts):

| Task | Steps | Settlement |
| --- | --- | --- |
| A | `postAndAssign` -> `submitResult` -> `acceptTask` | Poster accepts; worker is paid amount - fee |
| B | `postAndAssign` -> `submitResult` -> `finalizeTask` | Review window elapses with no dispute; anyone finalizes; worker is paid amount - fee |

Task B is why the local run uses Anvil: the review window is 3 days on the
local deploy, and Anvil can advance its clock (`evm_increaseTime`) so the
finalize path settles in seconds instead of days. `finalizeTask` settles
into the `Accepted` status; the contract emits `TaskFinalized` to tell the
two paths apart.

## Run it

Requirements: Node.js 20+ and [Foundry](https://book.getfoundry.sh/getting-started/installation)
(`forge`, `anvil`, `cast`). From the repo root:

```bash
# Dry run (default). Prints the plan, signs nothing, sends nothing.
./examples/agent-demo/run.sh

# Execute locally. Starts Anvil, deploys MockUSDC + SICEscrow with the
# existing script/DeployLocal.s.sol flow, then runs both tasks.
./examples/agent-demo/run.sh --execute
```

That second command is the whole demo. It installs SDK dependencies and the
pinned Foundry dependencies on first use, starts Anvil on
`http://127.0.0.1:18545` (override with `SIC_DEMO_PORT`), deploys, runs,
prints every step with its transaction hash and the task status read back
from chain, asserts the exact balance delta of every step, decodes each
settlement receipt, checks the final balances, and stops Anvil. It exits non-zero
if any status or balance check fails.

Expected shape of a passing execute run (hashes and addresses will differ):

```text
SIC autonomous agent demo - EXECUTE
Chain          31337 (local Anvil)
...
Amount / task  5.000000 USDC; fee 50 bps = 0.025000 USDC; worker net 4.975000 USDC

Task A: post-and-assign, submit, accept
  1. poster.postAndAssign -> task 1, tx 0x...
     task 1 status: Assigned (expected Assigned)
  2. worker.submitResult -> tx 0x...
     task 1 status: Submitted (expected Submitted)
  3. poster.acceptTask -> tx 0x...
     task 1 status: Accepted (expected Accepted)
     PASS  TaskAccepted decoded from receipt: task 1, workerNet 4.975000 USDC, fee 0.025000 USDC; no TaskFinalized in this tx
     PASS  acceptTask A pays worker and fee deltas: poster 0 USDC, worker +4.975000 USDC, fee recipient +0.025000 USDC, escrow -5.000000 USDC

Task B: post-and-assign, submit, finalize after the review window
  ...
  PASS  poster spent exactly the task amounts
  PASS  worker received amount - fee per task
  PASS  fee recipient received the fee per task
  PASS  escrow balance unchanged (nothing left locked)

Agent demo passed.
```

## What is asserted, step by step

Final balances alone can hide a wrong intermediate state, so every step is
reconciled on its own. After each transaction the demo reads the poster,
worker, fee recipient and escrow balances and asserts the exact delta:

| Step | Poster | Worker | Fee recipient | Escrow |
| --- | --- | --- | --- | --- |
| `postAndAssign` | -amount | 0 | 0 | +amount |
| `submitResult` | 0 | 0 | 0 | 0 |
| `acceptTask` / `finalizeTask` | 0 | +(amount - fee) | +fee | -amount |

Deltas are aggregated per address before comparing, so the assertions stay
correct even if two roles share one address. Any mismatch exits non-zero
with the step, party, actual and expected delta.

The two settlement paths both land in the `Accepted` status, so status
alone cannot tell them apart. The demo therefore decodes the settlement
receipt logs with the SDK ABI and asserts that `acceptTask` emitted exactly
one `TaskAccepted` (matching task id, worker, workerNet and fee) and no
`TaskFinalized`, while `finalizeTask` emitted exactly one `TaskFinalized`
(same fields, plus the caller) and no `TaskAccepted`.

## Safety defaults

- **Dry-run is the default.** Without `--execute` (or
  `SIC_DEMO_EXECUTE=true`) the demo only prints what it would do. If
  `SIC_RPC_URL` is set, dry-run probes the chain id so the mainnet refusal
  below is checked, but it still sends nothing.
- **Mainnet is refused by default.** Base mainnet (chain id 8453) is
  rejected in both modes unless `SIC_MAINNET=true` is set explicitly. The
  SDK enforces the same rule. This software is AI-reviewed only and not
  independently audited; see `SECURITY_REVIEW.md` at the repo root.
- **Keys are never printed.** Poster and worker keys come from the
  environment; output shows only the derived public addresses.
- **Local keys stay local.** With no keys in the environment, the demo
  uses the public Anvil development keys (poster = Anvil #3, worker =
  Anvil #4, from `sdk/scripts/anvilAccounts.ts`) and refuses to sign with
  them on any chain other than local Anvil (31337 or 1337).
- **Two keys, always.** The poster cannot be its own worker; the demo
  checks this before sending anything, and the contract enforces it too.

## Configuration

All configuration is environment variables; see
[`.env.example`](.env.example) for placeholders. Nothing needs to be set
for the local run.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIC_RPC_URL` | `http://127.0.0.1:18545` | RPC endpoint |
| `SIC_POSTER_PRIVATE_KEY` | Anvil #3 locally | Poster key, from your secret store |
| `SIC_WORKER_PRIVATE_KEY` | Anvil #4 locally | Worker key, must differ from the poster |
| `SIC_ESCROW_ADDRESS` | local deploy | Existing escrow; setting it makes `--execute` skip Anvil and the deploy |
| `SIC_USDC_ADDRESS` | local deploy | Settlement token for that escrow |
| `SIC_DEMO_AMOUNT_USDC` | `5` | Amount per task in USDC (contract cap: 100) |
| `SIC_DEMO_PORT` | `18545` | Local Anvil port for `run.sh` |
| `SIC_MAINNET` | unset | Must be exactly `true` to allow chain id 8453 |

On a non-local chain the demo runs Task A only: `finalizeTask` needs the
review window to elapse in real time, so Task B is skipped with a printed
note rather than leaving a second task locked. The poster wallet must
already hold enough USDC (and a little ETH for gas on both wallets); on
local Anvil the demo tops the poster up with mock USDC instead.

## How it maps to the SDK

`agent-demo.ts` is a thin driver over `createSicClient`, one client per
key. `postAndAssign` approves the escrow and opens the task already
assigned, so no third party can claim the hire first. `submitResult`
hashes the result text with keccak256; only the hash goes on chain.
Statuses are read back with `readTask` after every step, and the fee is
quoted with `quoteFee` before anything is sent.

For the MCP-tool version of the same flow, see
[`docs/AGENT_QUICKSTART.md`](../../docs/AGENT_QUICKSTART.md).

## License

MIT, same as the rest of this repository. See [`LICENSE`](../../LICENSE)
at the repo root.
