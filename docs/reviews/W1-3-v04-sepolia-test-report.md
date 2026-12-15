# W1-3 v0.4 Base Sepolia deploy & test report

Bounty **W1-3 (15 USDC)** - `SICEscrowV04` testnet deployment and flow-by-flow test report.
Scope: `contracts/SICEscrowV04.sol` @ `de4ab58` vs `docs/design/v0.4.md`. Testnet only: nothing was
deployed or approved on Base mainnet and no real-money transaction was sent.

## 1. Environment

| item | value |
|---|---|
| `forge` / `anvil` | 1.10.1 (solc 0.8.26, `cancun`, `via_ir`, optimizer runs=200 per `foundry.toml`) |
| Primary RPC | `https://sepolia.base.org` - works (`eth_chainId` = `0x14a34` = 84532) |
| `https://base-seolia-rpc.publicnode.com` | failed - HTTP 404 |
| `https://base.llamarpc.com` | failed - HTTP 525 |
| `https://faucet.base.org` | failed - DNS NXDOMAIN |
| Local nodes | `anvil --port 18545` (chain 31337); `anvil --port 18546 --fork-url https://sepolia.base.org` (84532 fork) |
| Deps | `forge-std` v1.11.0, `@openzeppelin/contracts` v5.3.0 (versions pinned in `foundry.lock`) |

## 2. Deployment status (read this first)

**Public-testnet broadcast did NOT land.** The script simulated successfully on Base Sepolia and then
failed at submission because the throwaway key holds 0 ETH. Node error, verbatim:

```
Error: Failed to send transaction after 4 attempts Err(server returned an error response:
error code -32003: insufficient funds for gas * price + value: have 0 want 495550000000)
```

Forge's estimate for the **whole** script (MockUSDC + escrow + 2 cap setters + mint) was
`Estimated total gas used for script: 4427523` / `Estimated amount required: 0.000048702753 ETH`.

Anyone who can get >= 0.00005 Base Sepolia ETH into one address can close the deployment gap with one line:

```
PRIVATE_KEY=0x... forge script script/DeployV04Sepolia.s.sol \
  --rpc-url https://sepolia.base.org --broadcast --start-fresh -vv
```

| path | chain | MockUSDC | SICEscrowV04 | on-chain? |
|---|---|---|---|---|
| plain anvil | 31337 | `0x5FbDB2315678afecb367f032d93F642f64180aa3` | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` | LOCAL only |
| Base Sepolia fork | 84532 (fork) | `0xD549c0D4Ed89dA8bAe177E549E10818094e2E044` | `0x7A83A57628b5ea248B2e88965391d660e7923259` | FORK only - not a real deployment |
| Base Sepolia live | 84532 | not deployed | not deployed | failed, `-32003` above |

Fork addresses are deterministic fork artefacts and must not be quoted as deployment addresses.
Both successful runs reported `VERSION() == "SICEscrow-0.4.0-draft"` with `feeBps=50`,
`reviewWindow=259200`, `maxTaskAmount=100e6`, `maxTotalEscrowed=1000e6`, `mainnetEnabled=false`.

### Faucet probing (why the broadcast is pending)

| faucet | result |
|---|---|
| `https://cloud.google.com/application/web3/faucet/base/sepolia` | redirects to `accounts.google.com` sign-in (Google account required) |
| `https://www.alchemy.com/faucets/base-sepolia` (`api.g.alchemy.com/services/faucets/v3/getQuota`) | HTTP 401 - API key required |
| `https://faucet.quicknode.com/drip` | JS app; QuickNode account + connected wallet required |
| `https://faucet.circle.com` (tried `/api/chains`, `/api/send`, `/api/v1/chains`) | HTML only, JSON endpoints 404; no keyless POST path found |
| `https://faucet.infura.com` | TLS handshake failure |
| `https://faucet.base.org` | DNS NXDOMAIN |

Circle Base Sepolia USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`) was not used because minting it
needs a Circle-faucet-funded account. The script ships MockUSDC by default and switches to any existing
token with `V04_DEPLOY_TOKEN=false USDC_ADDRESS=0x...` (it refuses the Base **mainnet** USDC address).

## 3. Flow-by-flow results

Every flow named in the issue was exercised in `test/V04Flows.t.sol` (55 tests, all passing) and, where
the flow is stateful, also replayed on a Base Sepolia **fork**. The `tx link` column is honest: no
Base Sepolia transaction exists yet, so no explorer link is quoted.

| flow from the design | test(s) | result | tx link |
|---|---|---|---|
| post a bounty with proposals | `test_flow_bounty_proposals_then_select`, `test_flow_bounty_paymentChallenge_fields` | pass - proposals accepted, `proposalCount` tracked, replacement allowed | LOCAL/FORK |
| poster selects a proposal | `test_flow_bounty_proposals_then_select`, `test_flow_bounty_selectedWorker_isPaid_notTheOtherProposer`, `test_neg_select_byStranger_unknownWorker_afterDeadline` | pass - only the poster selects; the selected worker is paid, the other proposer is not | LOCAL/FORK |
| submit | `test_flow_direct_claimTask_submit_accept`, `test_neg_submit_byStranger_emptyHash_afterDeadline` | pass | LOCAL/FORK |
| accept | `test_flow_direct_claimTask_submit_accept`, `test_neg_accept_byStranger_and_twice`, `test_flow_finalize_byAnyone_onceWindowElapses` | pass - poster nets nothing extra, worker credit `99_500_000`, fee credit `500_000` on 100 USDC @50bps | LOCAL/FORK |
| pull-based claim | `test_flow_claim_pullModel`, `test_flow_claim_partial_leavesRest` | pass - settlement credits, payout is pulled | LOCAL/FORK |
| claim to another address | `test_flow_claim_toAnotherAddress`, `test_neg_claim_zero_overBalance_toZero_toEscrow` | pass | LOCAL/FORK |
| `claimFor` (signed, relayer pays gas) | `test_flow_claimFor_relayerPaysGas`, `test_neg_claimFor_redirect_expired_replay_wrongSigner`, `test_neg_claimFor_malleatedSignature`, `test_flow_plainClaim_invalidatesEveryPendingClaimFor` | pass - EIP-712 binds `to`+nonce+expiry; one plain claim kills every pre-signed `claimFor` | LOCAL/FORK |
| deadline refund | `test_flow_refund_open_and_assigned_chargesNoFee`, `test_flow_bounty_noProposals_refundAfterDeadline_noFee`, `test_neg_refund_beforeDeadline_and_afterSubmitted` | pass - permissionless after deadline, no fee charged | LOCAL/FORK |
| per-task arbiter | `test_flow_perTaskArbiter_isTheOnlyResolver`, `test_flow_zeroTaskArbiter_usesDeploymentArbiter`, `test_flow_views_quoteFee_previewRelease_effectiveArbiter` | pass - per-task arbiter wins and is the only resolver | LOCAL/FORK |
| dispute + resolve (0 / 50 / 100 %) | `test_flow_resolve_0pct_refundsPoster_noFee`, `test_flow_resolve_partial_50pct`, `test_flow_resolve_100pct_matchesAccept`, `test_neg_dispute_window_and_parties`, `test_neg_resolve_requiresDispute_and_shareInRange` | pass - 50% on 100 USDC -> worker `49_750_000`, poster `50_000_000`, fee `250_000`; 0% refunds the poster with no fee; 100% equals accept | LOCAL/FORK |
| blocklisted-worker recovery | `test_flow_blocklistedWorker_claimToAnotherAddress`, `test_flow_blocklistedWorker_claimFor_thenFeeClaimedSeparately`, `test_flow_blocklistedWorker_revertingTokenVariant`, `test_flow_blocklistLifted_laterClaimToSelfWorks`, `test_flow_blacklistedEscrow_cannotEvenOpenATask` | pass - a blacklisted recipient (false-returning *and* reverting token variants) recovers via claim-to-alt / `claimFor`; the fee credit stays separately claimable | LOCAL/FORK |
| caps / pause / ownership | `test_flow_caps_taskCapIsHardAndTvlIsEnforced`, `test_flow_pause_blocksNewTasks_only`, `test_flow_ownerControlsPriceNotFunds` | pass | LOCAL/FORK |
| cancel | `test_flow_cancel_directAndUnreferreedBounty` | pass (see F4 for the griefing edge) | LOCAL/FORK |
| conservation | `testFuzz_liabilityEqualsHoldings_forAnyShareAndFee` (256 runs), `test_flow_conservation_afterMixedLifeCycles` | pass - `totalEscrowed + claimableTotal == token balance` | LOCAL |
| reentrancy | `test_flow_reentrantToken_cannotDoubleClaimDuringPayout` | pass | LOCAL |

## 4. Findings, ranked by severity

Each finding is reproducible by the named test in `test/V04Flows.t.sol`.

### F1 - High: a lost per-task arbiter key freezes funds forever
`resolveDispute` accepts only `_arbiterOf(task)`, and a `Disputed` task has no timeout, no force-resolve,
no owner override and no sweep. If the per-task arbiter key is lost, the escrowed USDC can never be paid
to either party *and* keeps consuming liability capacity forever; the owner cannot even shrink the caps
because `setMaxTotalEscrowed` reverts with `TvlCapBelowLiability`. v0.4 multiplies this risk: every task
can name a *different* arbiter, so key custody scales with task count.
Repro: `test_finding_perTaskArbiterKeyLoss_locksFundsForever`.

### F2 - Medium: unclaimed credits permanently consume the total cap
`_open` charges `totalEscrowed + claimableTotal + amount` against `maxTotalEscrowed`. Worker and fee
credits that nobody pulls are therefore permanent reservations. In a test, two small unpaid credits
dropped the usable 1000 USDC capacity to zero with no admin path to release it, i.e. the "1,000 USDC
total" ceiling becomes 0 effective capacity while the credits sit there.
Repro: `test_finding_unclaimedCreditsPermanentlyConsumeLiabilityCapacity`.

### F3 - Medium: `MIN_REVIEW_WINDOW = 60s` plus permissionless `finalizeTask` = ~60-second auto-accept
Anyone may call `finalizeTask` once the window elapses, so the minimum deployment configuration settles
in favour of the worker about 60 seconds after submission - before the poster has looked at the result.
A bot can finalise on the poster's behalf; the poster's only remaining remedy is a dispute filed inside
that one-minute window.
Repro: `test_finding_60sMinimumWindow_letsAnyoneFinalizeBeforeThePosterLooks`.

### F4 - Low: one dust proposal blocks `cancelTask` until the deadline
`cancelTask` reverts with `ProposalsPending` as soon as *any* proposal exists, and proposals have no
minimum and no expiry, so any third party can grief the poster by posting a single 1-wei proposal hash.
Repro: `test_finding_anyDustProposalBlocksCancelUntilTheDeadline`.

### F5 - Low: `worker` may be the escrow itself
The constructor rejects `feeRecipient == address(this)` and `arbiter == address(this)`, and
`setFeeRecipient` re-checks it, but `_open`/`postAndAssign`/`assignWorker` accept `worker == address(escrow)`.
Such a task can never be claimed (the escrow cannot call itself) and can only die by deadline refund.
Repro: `test_finding_workerMayBeTheEscrowItself_soTheTaskCanOnlyDie`.

### F6 - Low: the per-creditor nonce makes only one pre-signed `claimFor` survivable
`claimNonce[creditor]` is global, and `claimFor` bumps it once, so a batch of pre-signed payout
signatures for the same creditor invalidates each other - only the first executes.
Repro: `test_finding_twoPreSignedClaimForPayouts_onlyOneSurvives`.

### F7 - Info: fee-on-transfer / short-transfer tokens cannot back a task
`_open` compares the before/after balance and reverts `AmountNotReceived` when the delivered amount is
short, so a 1%-tax token (or any rebasing/fee token) makes the contract unusable rather than merely
expensive. The design doc does not state this assumption.
Repro: `test_finding_feeOnTransferTokenCannotBackATask`.

### F8 - Info: a blacklisted escrow cannot even open a task; the poster may be his own arbiter
A token that refuses to transfer *into* the escrow breaks posting, not just claiming
(`test_flow_blacklistedEscrow_cannotEvenOpenATask`); a poster named as task arbiter can dispute and then
resolve the dispute in his own favour, including refunding himself (`test_finding_posterMayBeOwnArbiter_andRefundHimself`).

### F9 - Info / design ambiguity (needs the author's call, not asserted as a bug)
The constructor's `ArbiterIsEscrow` / `FeeRecipientIsEscrow` guards compare against `address(this)` of
the *new* contract only. So `new SICEscrowV04(usdc, address(oldEscrow), address(oldEscrow), ...)` is
accepted: one escrow can name another escrow as its arbiter and fee recipient, and a credit can only be
retrieved by that other escrow's own code path (which today has no `claim` call - see Gaps). This may be
deliberate (escrow-to-escrow composition) or an oversight; the tests document the current behaviour with
`test_flow_ownerControlsPriceNotFunds` (the `twin` assertions). Please confirm intent.

## 5. Design doc vs code (`docs/design/v0.4.md`)

| # | gap | evidence |
|---|---|---|
| G1 | The doc's `paymentChallenge` example JSON shows keys `version` and `call`; the returned `Challenge` struct has neither, and instead returns `taskId/amount/deadline/poster/worker/arbiter/specHash/bounty/status`. | `contracts/SICEscrowV04.sol` `struct Challenge` vs design section on payment challenges; `test_flow_bounty_paymentChallenge_fields` |
| G2 | `.env.example` / the doc describe the 1,000 USDC ceiling as "total **locked**", but the code enforces lifetime *liability* (escrowed + never-released credits), which is strictly stronger and never decays. | F2 |
| G3 | The doc names the parameter `taskArbiter`; the code uses `taskArbiter_` in every external signature. | `postTask`/`postBounty`/`postAndAssign` |
| G4 | EIP-712 domain `version` is the string `"0.4.0"` while `VERSION()` returns `"SICEscrow-0.4.0-draft"`; a client that derives the domain from `VERSION()` produces non-verifiable signatures. | constructor `DOMAIN_SEPARATOR` computation; `test_neg_claimFor_redirect_expired_replay_wrongSigner` |
| G5 | The five MCP tools described in the design (`postBounty`, `submitProposal`, `selectSubmission`, `claimFor`, `claimable`) have no counterpart in `sdk/src/*.ts` (grep for those five names returns 0 matches), so the documented agent surface is still unimplemented. | `sdk/src/` |
| G6 | `script/DeployBaseSepolia.s.sol` deploys v0.3 only; there was no v0.4 deploy path before this PR. | `script/` |
| G7 | `contracts/` sits outside `src`, so `forge build` compiles v0.4 only transitively through test/script imports; a fresh `forge build` alone does not type-check the shipped contract. | `foundry.toml` (`src = "src"`) |
| G8 | The doc is silent on: fee-on-transfer tokens (F7), the ~60 s minimum window (F3), `worker == escrow` (F5), arbiter timeout/rotation (F1), and any recovery for tokens pushed into the escrow - the contract has **no** `sweep`/`withdraw`/`rescue` entry point at all, so stray balances (and any ETH sent via `receive`) are stuck. | function list of `SICEscrowV04.sol`; `test_flow_strayTokensAreNeverSwept` |

## 6. Gas (real numbers, `forge test --gas-report --match-path "test/V04Flows.t.sol"`)

Deployment cost **2,820,340**, deployment size **13,467** bytes. Min / avg / max, calls observed:

| function | min | avg | max | calls |
|---|---:|---:|---:|---:|
| `postTask` | 25,413 | 142,364 | 230,825 | 20 |
| `postBounty` | 25,363 | 184,819 | 203,979 | 12 |
| `postAndAssign` | 24,928 | 225,526 | 246,695 | 298 |
| `claimTask` | 29,456 | 49,064 | 58,869 | 3 |
| `assignWorker` | 29,746 | 44,731 | 59,717 | 2 |
| `submitProposal` | not captured | not captured | not captured | - |
| `selectSubmission` | not captured | not captured | not captured | - |
| `submitResult` | not captured | not captured | not captured | - |
| `acceptTask` | 30,892 | 113,196 | 122,574 | 25 |
| `finalizeTask` | 29,575 | 92,167 | 123,463 | 3 |
| `disputeTask` | 31,940 | 59,187 | 61,616 | 270 |
| `resolveDispute` | 31,627 | 134,490 | 150,002 | 270 |
| `refundTask` | 29,098 | 70,810 | 92,512 | 9 |
| `cancelTask` | 33,774 | 62,472 | 92,830 | 3 |
| `claim` | 49,689 | 81,877 | 135,411 | 21 |
| `claimFor` | 29,606 | 59,074 | 103,553 | 12 |
| `setFeeBps` / `setFeeRecipient` / `setMaxTaskAmount` / `setMaxTotalEscrowed` / `setNewTasksPaused` | not captured | not captured | not captured | - |
| `claimable` (view) | 2,706 | 2,706 | 2,706 | 810 |
| `getTask` (view) | 2,859 | 18,254 | 18,751 | 32 |
| `paymentChallenge` (view) | 15,223 | 15,225 | 15,227 | 2 |
| `previewRelease` (view) | 3,394 | 4,645 | 5,897 | 2 |
| `quoteFee` (view) | 2,606 | 2,606 | 2,606 | 1 |
| `receive` / `fallback` | 21,081 / 22,959 | - | - | 1 each |

"not captured" rows were cut off by the report's pagination in this run; re-run
`forge test --gas-report > gas.txt` and read the `SICEscrowV04` block for the complete table.
`min` values include the first-write/zero-to-nonzero cases and views called in free slots, so they are
lower bounds on an isolated call, not typical costs; note `disputeTask`/`resolveDispute` include the
256-run fuzz loop.

## 7. Concrete suggestions

1. **Give disputes a way out (F1).** Either a `resolveDisputeAfter(taskId, bps)` gated by a timeout
   (e.g. resolvable by the poster/worker after `arbiterTimeout`) or an owner-settable replacement arbiter
   per task. Without one, "per-task arbiter" converts a key-management mistake into permanent loss.
2. **Charge caps on escrowed funds only and let credits expire (F2).** Keep `claimableTotal` as an
   accounting figure, exclude it from `maxTotalEscrowed` (or add `releaseStaleCredit(taskId)` after N
   months). Otherwise the advertised 1,000 USDC ceiling silently degrades to 0.
3. **Raise `MIN_REVIEW_WINDOW` to something human (F3)** - e.g. 1 hour - or require the poster's own
   `acceptTask`/`finalizeTask` for the first window-length interval after submission so a bot cannot
   settle before review.
4. **Add a `sweep(address token, uint256 amount)` restricted to the owner, plus an ETH rescue (G8/F1).**
   Today anything pushed into the contract is unrecoverable, and a blacklisted or fee-on-transfer token
   makes the whole contract unusable rather than just that task.
5. **Tighten input validation to be consistent (F4, F5).** Reject `worker == address(0) || worker == address(this)`
   in `_open`, and allow `cancelTask` while proposals exist by dropping them (or require a minimum
   proposal amount / let proposals be retracted by their author).
6. **Bind `claimFor` nonces per (creditor, taskId) or add a nonce salt (F6)**, and derive the EIP-712
   domain version from the same constant as `VERSION()` (G4) so wallets can pre-compute digests from
   `VERSION()` alone.

## 8. Test summary

```
forge test -vv
Ran 4 test suites in ...: 114 tests passed, 0 failed, 0 skipped (114 total tests)
  test/V04Flows.t.sol                 ok. 55 passed; 0 failed
  test/SICEscrowV04.t.sol             ok. 12 passed; 0 failed   (pre-existing)
  test/SICEscrow.t.sol                ok. 43 passed; 0 failed   (pre-existing)
  test/SICEscrowReentrancy.t.sol      ok.  4 passed; 0 failed   (pre-existing)
```

No test was weakened or deleted to reach green; the five initial failures were all mistakes in this new
suite (OpenZeppelin 5 uses the `OwnableUnauthorizedAccount` custom error; parameterised errors need
`abi.encodeWithSelector`; `refundTask` only applies to `Open`/`Assigned`; the constructor's
`ArbiterIsEscrow` check only rejects the *new* contract's own address).