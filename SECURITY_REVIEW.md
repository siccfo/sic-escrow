# SIC escrow security review

**AI-reviewed only. Not an independent audit.**

This note is a review by the coding agent that maintains this repository, plus Foundry tests and one Slither 0.11.6 pass. It is not a third-party audit, not a formal verification, and not a substitute for one. Do not treat a clean test run as permission to custody mainnet USDC.

Reviewed on 3 December 2026 against `src/SICEscrow.sol`, `src/SicSupportedChain.sol`, `src/MockUSDC.sol`, `script/DeployLocal.s.sol`, `script/DeployBaseSepolia.s.sol`, and `script/deploy-base-sepolia.sh`.

Nothing was deployed. No private key was created or used for this review.

## Method

- Line review of settlement, fees, access control, deadlines, disputes, and the deploy gates.
- Foundry unit tests and 256-run fuzz tests, including solvency (`USDC balance == totalEscrowed` on paths with no stray transfers), fee-only-on-worker-share, and refunds with a zero fee.
- Slither 0.11.6 (`slither . --filter-paths "lib|test" --exclude-dependencies`, solc 0.8.26).

## Findings

| ID | Severity | Status | Finding |
| --- | --- | --- | --- |
| F-01 | Medium | Fixed | A token that transfers fewer units than `amount` (fee-on-transfer) used to increase `totalEscrowed` by the full amount. Later payouts could then fail, or pull units that belonged to another task. `_open` now requires the contract balance to increase by exactly `amount`, via `SafeERC20` plus `AmountNotReceived`. |
| F-02 | Medium | Fixed | `postTask` then `assignWorker` is two transactions. A searcher can `claimTask` in between and take a hire that was meant for a named worker. `postAndAssign` opens and assigns in one transaction. Open bounties still use first-come `claimTask`. |
| F-03 | Info | Fixed | There was no launch limit on task size or total locked value. The contract now has a hard per-task ceiling of 100 USDC (`100e6` at 6 decimals) and a hard TVL ceiling of 1,000 USDC (`1000e6`). The owner can set a lower cap and can restore it up to the ceiling, and cannot set either cap above the ceiling. Deploy scripts apply `MAX_TASK_AMOUNT` and `MAX_TOTAL_ESCROWED` from the environment, defaulting to those ceilings. |
| F-04 | Low | Accepted | An open task can still be front-run by `claimTask`. That is the bounty mode. Posters who care which agent is paid should call `postAndAssign`. |
| F-05 | Medium | Accepted | The arbiter is immutable. A disputed task stays locked until that address calls `resolveDispute`. A lost or unwilling arbiter freezes those funds. The owner cannot seize them or replace the arbiter. Pick the arbiter as if the key cannot be rotated, and dispute only when that tradeoff is acceptable. |
| F-06 | Low | Accepted | After `claimTask`, the poster cannot cancel. If the worker never submits, the poster waits until the deadline and then anyone may `refundTask` for the full amount and no fee. A short deadline is the control. |
| F-07 | Low | Accepted | Circle USDC can blacklist an address. A blacklisted worker or poster can make `accept`, `finalize`, or `refund` revert. A blacklisted fee recipient can stall a payout that owes a fee; the owner can point `feeRecipient` at a new address and the poster can retry. A blacklisted worker is not paid; the poster can `disputeTask` during the review window and the arbiter can refund. |
| F-08 | Info | Accepted | USDC sent directly to the escrow, not through `postTask`, is not counted in `totalEscrowed` and is not swept. There is still no admin withdrawal. Payouts use the task amount, so stray tokens are not paid out as someone else's fee. They sit in the contract. |
| F-09 | Info | Accepted | After the review window, anyone can `finalizeTask` and pay the worker the full amount minus the snapshotted fee. A poster who disagrees has to `disputeTask` before that window ends. |
| F-10 | Info | Accepted | Fees round down (`amount * bps / 10_000`). The protocol never rounds a fee up. On a split, the worker's gross share also rounds down and the leftover unit is refunded to the poster with no fee. A share that rounds the worker's gross to zero is a full refund and charges no fee. |
| F-11 | Info | False positive | Slither `locked-ether`: `receive` and `fallback` are payable in the ABI sense but both revert with `EthNotAccepted`. ETH cannot be deposited, so none is locked. |
| F-12 | Info | Accepted | Slither `timestamp`: deadlines and the review window compare `block.timestamp`. A producer can nudge a boundary by seconds. Task deadlines are chosen by the poster and are expected to be hours or days, not one-block races. |

## Checks that held

- Reentrancy: state and `totalEscrowed` are updated before token transfers. `nonReentrant` covers post, claim, assign, submit, accept, finalize, dispute, resolve, refund, cancel, and the owner setters. A malicious token that reenters `accept`, `finalize`, `refund`, or `cancel` during transfer does not get a second payout (covered by tests).
- `SafeERC20` is used for `transfer` and `transferFrom`. A token that returns `false` reverts the post.
- Fee cap: `MAX_FEE_BPS` is 99. The constructor and `setFeeBps` revert above it. The rate used at settlement is the snapshot stored on the task. Raising the fee later does not change an open task. Refunds and cancels never call the fee math. A dispute that pays the worker nothing charges no fee. A split charges the fee only on the worker's gross share.
- Access: only the owner sets the fee, the fee recipient, the caps, and the pause flag. Only the arbiter resolves a dispute. The owner and the poster cannot resolve. Pause blocks `postTask` and `postAndAssign` only. Refund, cancel, accept, and finalize still run while new tasks are paused.
- The owner cannot sweep, change the arbiter, or change the USDC token. There is no such function.
- Chain gate: default deployments accept Anvil and Base Sepolia. `mainnetEnabled` adds only Base mainnet (8453). `MockUSDC` stays on the testnet allowlist. The Base deploy script rejects mainnet USDC on the Sepolia path, and on the mainnet path it requires chain id 8453, `SIC_MAINNET=true`, and Circle's Base USDC address. The shell script also requires `SIC_MAINNET_CONFIRM=deploy-base-mainnet`. No key is logged.

## Launch caps

| Cap | Raw units (6 decimals) | Who can change it |
| --- | --- | --- |
| Per task | default and hard ceiling `100e6` (100 USDC) | Owner, only at or below the ceiling, and not above the current TVL cap |
| TVL | default and hard ceiling `1000e6` (1,000 USDC) | Owner, only at or below the ceiling, not below funds already locked, and not below the per-task cap |

`MAX_TASK_AMOUNT` and `MAX_TOTAL_ESCROWED` in the environment are applied in the deploy scripts. Values above the ceilings revert before the caps are stored. The ceilings themselves are constants. Changing them is a new deployment.

These numbers assume a 6-decimal token, which Circle USDC and `MockUSDC` are. The contract does not read `decimals()`.

## Still risky

- No independent audit.
- A dead arbiter freezes every task that enters `Disputed`.
- A worker who claims and does nothing locks that task's USDC until the deadline.
- USDC blacklists can stall an individual payout.
- Open `claimTask` is still a public race.
- The caps limit loss on a first mainnet deployment. They do not make the settlement logic safe. 1,000 USDC is still real money if the remaining accepted risks hit.
- Slither does not understand the economic rules (who may be paid, and when). A human audit should re-check `_open`, `_close`, `_pay`, `resolveDispute`, and both deploy scripts against a current Circle USDC address.

## v0.4 pre-audit hardening (30 December 2026)

**Still not independently audited.** Neither v0.3 (`src/SICEscrow.sol`) nor v0.4 (`contracts/SICEscrowV04.sol`) has undergone a third-party security audit.

Before requesting an independent review of `contracts/SICEscrowV04.sol`, three known gaps were patched and tested (see `audits/v04-precheck.md` for full details and Slither 0.11.6 triage):

- Direct-hire tasks posted via `postDirectTask` can only be claimed by the intended worker (`claimTask` enforces `task.worker == msg.sender` when a worker is designated); open tasks (`postTask`) and bounties (`postBounty`) keep their existing behavior.
- Task deadlines are bounded by `MAX_DEADLINE_DURATION = 365 days` to prevent millisecond-timestamp mistakes and permanent TVL lockups.
- Dispute resolution (`_resolve`) now determines terminal `Status` from `workerShareBps` rather than rounded `workerGross`, so tiny-amount splits (including 1 wei) are recorded as `Resolved` rather than `Refunded` while preserving exact conservation (`workerNet + fee + posterRefund == amount`).
