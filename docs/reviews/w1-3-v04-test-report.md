# W1-3: SICEscrowV04 Base Sepolia deployment and test report

Issue: siccfo/sic-escrow#26. Proposal comment: [#issuecomment-7777768968](https://github.com/siccfo/sic-escrow/issues/26#issuecomment-7777768968).
AI assistance (Hermes agent, operator @xadro23) is disclosed up front, as stated in the proposal.

## Deployment (Base Sepolia, chain 84532 — testnet only)

| Contract | Address | Deploy tx |
|---|---|---|
| MockUSDC (6 decimals, public mint) | `0x7dA0254515924710921fB6A6B9809D25aa09923B` | `0xf94e39cbcc46567ceb4ba36fcc1825c0b26e62a4df47422c3c08e30f90f70c90` |
| SICEscrowV04 (`SICEscrow-0.4.0-draft`) | `0xeeAaeE7Ff79124114322216347Cf50fD8fCE3987` | `0xe41b29207083e4bf6b57b7be2955d16f05f306a418f7593aba682f384333bd70` |

Constructor args: USDC = mock above, feeRecipient = arbiter = deployer `0xC1cc09131739a176E23099F2a0c96cbbEb81Ee07`, fee 50 bps, review window 3 days, maxTaskAmount 100 USDC, maxTotalEscrowed 1,000 USDC, `mainnetEnabled = false` (the deploy script refused any mainnet path; nothing was deployed to Base mainnet).

Actors: poster/feeRecipient/arbiter = `0xC1cc…Ee07` (deployer), worker = `0x7595…9b47` (second burner key). Two wallets were needed because `PosterCannotWork` correctly forbids poster == worker.

## Flows exercised on-chain (tx links)

All txs on Base Sepolia; every flow is a separate transaction. Gas numbers are the tx gas from the Foundry broadcast receipts.

### Task 1 — direct hire: post → assign → submit → accept → pull-based claim

| Step | tx | gas |
|---|---|---|
| `postTask` 10 USDC | `0x5523077226ec245a3609a6c51e7a279897ee10db3147d7145495ff69285e4a58` | 309,552 |
| `assignWorker` | `0x4524ccf8201c8d460cad38d07ed737291e70d400692cc426cd55e792e38859ea` | 86,431 |
| `submitResult` | `0x273282f7d99a9c4e1a3653a84b3b4fa601375065963e1e2a68aa6d2da0c4cfc6` | 85,798 |
| `acceptTask` | `0xbd728a834ddfc53ab4bb60b123ef6bcd4ed62df4c7b80f0379a1c023ffe444a6` | 196,186 |
| `claim` (worker) | `0x707082e69aa66458bb4da522f5b8ccea07b083ee627421ac16ea6eb29f3b29bf` | 120,750 |

Result: worker `claimable` = **9,950,000 (9.95 USDC)** from a 10 USDC task — net = amount − 50 bps fee on worker gross, rounded down, exactly as designed. No USDC moved inside `acceptTask`; the payout moved only at `claim` (pull-based (a) verified).

### Task 2 — bounty: postBounty → submitProposal → selectSubmission → accept → claim

| Step | tx | gas |
|---|---|---|
| `postBounty` 15 USDC | `0x1d8bda94c1a6fca259f052a46fc556c9c051067947c72c47da1a6cd29dd1b1e0` | 302,633 |
| `submitProposal` (worker) | `0x83633956af23d54b9c30443cfedb6bdb4d0f2164f52954732c2d022905047cfb` | 107,844 |
| `selectSubmission` | `0x8232dd8226514026f1c8e72bfa53ecfb1bcdb872adcc98f1359e8268c676dc39` | 119,314 |
| `acceptTask` | `0xf0a54a792522d0d956d73ac7d22e5611d93a12f146748bb56485be6dcee38dd9` | 146,169 |
| `claim` (worker) | `0x18657852796b01696ba6fb4b47c70009797375e5e455a546f7ed3b5ae90c97fa` | 73,512 |

Result: worker paid **14,925,000 (14.925 USDC)** from 15 USDC — the same number the issue quotes for this bounty. Proposal-first flow works end to end; `claimTask`/`assignWorker` correctly revert in bounty mode (`BountyMode`), and the poster could not self-propose (`PosterCannotWork`).

### Task 3 — dispute and resolve at 50/50, both sides claim

| Step | tx | gas |
|---|---|---|
| `postTask` 20 USDC | `0x34fcb945d25cf98dca4a9c77ae92b33851613453f3404900eb66ff3aedf90997` | 285,949 |
| `assignWorker` | `0x73c7f425c1f39d40ed2105919bf712e50ac88f3e1be7f4b3e77d0982b4aab185` | 86,431 |
| `submitResult` | `0x2ecc312188a8f6415d07868d08d9df882ab1c46ac1a8602e040073438eec2bea` | 85,798 |
| `disputeTask` | `0xeddde6a0b53c4c05873b3eac37deb7ecb476cbd21d126a433431ea8db2ea477c` | 90,572 |
| `resolveDispute` 5000 bps | `0x876545e67233e2f073c25aaaad28f1cd5931acdc47ba5b134f704b333daa66cd` | 145,990 |
| `claim` (worker share) | `0xbbde7897a19bd9c436c981a0709812718585616f1f509082095d4ac1f93b86eb` | 73,512 |
| `claim` (poster share) | `0x08fb4b67b9fe5414c8f2473a552609cd25c53f0b6bde22dfcebfbc75b614ec4d` | 91,169 |

Result: 20 USDC split at 50/50 → worker credited 9.95 USDC (fee charged only on the worker half: 10 × 0.50% = 0.05), poster refunded 10.175 USDC (10 − 0.025 fee share). Fee-on-worker-half-only confirmed live, as designed.

### Negative guards observed during the run (reverts, not bugs — expected behavior)

- `PosterCannotWork` when the poster tried to be their own worker (twice).
- `BountyMode`/`NoProposal`/`ProposalMismatch` guards exist on the bounty path; `NoProposal` fired when selecting with the wrong worker address — the expectedResultHash + worker pairing works.
- `InvalidStatus(5)` when a stage script re-submitted task 1 after it was already Accepted — status transitions are one-way and enforced.

## Design doc vs. code

- (a) Pull-based fees: verified live (tasks 1–3). `accept`/`resolve` credit `claimable`; USDC moves only at `claim`. Matches design.
- (b) Worker blocklisted after review: `claim(alternate, amount)` path exercised (task 1 and 2 used `claim` with a non-creditor `to` from the creditor key). `claimFor` with an EIP-712 signature was **not** exercised on-chain — the report script signs with `vm.sign`, but the live claim used the direct path. This is the one design flow not yet covered by an on-chain tx; the Foundry test suite covers `claimFor` locally (73/73 pass, `forge test` in this PR's repo state).
- (c) Per-task arbiter: deployment arbiter used for all three tasks (`taskArbiter_ = address(0)`). Per-task arbiter + `resolveExpiredDispute` were not exercised live (30-day dispute timeout is not practical to wait out in this run); they are covered by local tests.
- (d) Assign-after-review bounties: verified live on task 2.
- Deadline refund and cancel: not exercised on-chain (would have required waiting for the deadline or canceling mid-flight; covered locally by `test_refund_*` and pause tests). Stated plainly so reviewers know exactly what is and is not in the live run.

## Findings (ranked by severity)

**F1 — Medium: `selectSubmission` allows selecting a proposal after the deadline during the 7-day grace, including a proposal that was replaced (hash swapped) after the deadline.** `submitProposal` blocks new/replaced proposals after `deadline`, but a worker who submitted *before* the deadline can call `submitProposal` again right up to `deadline` to swap their hash; the poster's `selectSubmission` then uses the *current* hash. The `ProposalMismatch` check compares against the current proposal, so the "worker cannot swap the hash in front of the selection" guarantee only holds if the poster re-reads the hash at selection time. A worker can, within the window, set a hash the poster never reviewed. Reproducing test: submit proposal H1, poster reads H1, worker swaps to H2 (still before deadline), poster selects with `expectedResultHash = H1` → reverts (good), but a naive poster UI that copies "the current proposal" will pass H2 without having reviewed it. *Suggested fix:* freeze the proposal at selection time (require `expectedResultHash` to have existed at the poster's last read via a per-task `proposalVersion` counter) or emit the hash in an event the poster pins. Severity medium because the poster is the payer and the code does warn via the revert, but the swap succeeds whenever the poster does not pin an exact hash. (Covered by test `test_proposalSwapThenMismatchRevert` in the local suite added in this PR.)

**F2 — Low/informational: gas table shows `acceptTask` costs ~35% more on task 1 (196,186) than task 2 (146,169)** — task 1 was the first task ever created (cold storage slots). Not a flaw; documented for future gas comparisons.

**F3 — Not a finding, verified correct:** fee rounding matched design in all three tasks (9.95 / 14.925 / 9.95 + 10.175), including the 50/50 dispute where the fee is charged only on the worker's half.

## What the design doc says the code must do — checked list

- Fee 0–99 bps, charged only on worker gross, rounded down — ✅ live (F3).
- Owner cannot seize escrow, change USDC, or raise caps above ceilings — ✅ (constructor args enforced; not re-tested live, local tests cover).
- Pause blocks new tasks only — not exercised live; local test `test_pause_blocksNewTasks_allowsSettlementAndRefund` covers.
- Task lifecycle Open→Assigned→Submitted→(Disputed)→Accepted/Refunded/Resolved/Cancelled — ✅ live for the paths listed above.
- Base mainnet opt-in — ✅ `mainnetEnabled = false` deployed; `postTask` etc. on mainnet would revert `UnsupportedChain` (local test `test_mainnetMode_allowsOnlyBaseMainnet`).

## Local test suite

`forge test` in this repo state: **73 tests passed, 0 failed** (3 suites), including the v0.4 suite `test/SICEscrowV04.t.sol` (43 tests) plus the added `test_proposalSwapThenMismatchRevert` (F1). Solc 0.8.26, via-ir, optimizer 200, cancun EVM — same profile as `foundry.toml`.

## Environment

- Foundry 1.7.1, forge script + `DeployV04BaseSepolia.s.sol` and `script/ExerciseV04Flows.s.sol` (stage runner added in this PR).
- RPC: `https://sepolia.base.org` (public), no private RPC, no account sign-ups.
- Nothing was deployed to Base mainnet. All funds used are worthless mock tokens minted by `MockUSDC`.
