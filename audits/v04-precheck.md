# SICEscrowV04 Pre-Audit Check

**Status: NOT independently audited.** This file records pre-audit hardening, Foundry test results, and automated static analysis triage prior to engaging an independent security reviewer.

## Scope and line counts

| File | Total lines | SLOC |
| --- | ---: | ---: |
| `contracts/SICEscrowV04.sol` | 706 | 589 |
| `src/SicSupportedChain.sol` | 31 | 21 |
| **Combined** | **737** | **610** |

(`src/SICEscrow.sol` is the live v0.3 contract on Base mainnet and is unchanged.)

## Pre-audit hardening fixes

1. **Direct-hire task claiming (`postDirectTask` + `claimTask` guard)**:
   - Added `postDirectTask(amount, deadline, specHash, intendedWorker_, taskArbiter_)`, which opens a non-bounty task in `Status.Open` reserved for `intendedWorker_` (emitting `DirectTaskOffered`).
   - Updated `claimTask(taskId)` to check `task.status == Status.Open` first and then enforce `if (task.worker != address(0) && msg.sender != task.worker) revert NotWorker()`.
   - Open tasks (`postTask`), atomic direct assignments (`postAndAssign`), and bounties (`postBounty`) keep their existing behavior.
2. **Maximum deadline (`MAX_DEADLINE_DURATION = 365 days`)**:
   - Added `uint64 public constant MAX_DEADLINE_DURATION = 365 days` and `error DeadlineTooFar(uint64 deadline, uint64 maxDeadline)`.
   - Enforced `deadline <= block.timestamp + MAX_DEADLINE_DURATION` in `_open`, preventing accidental millisecond timestamps and permanent TVL lockups if an assigned worker disappears.
3. **Dispute splits on tiny amounts (`_resolve`)**:
   - Fixed `_resolve` so the terminal `Status` branches on `workerShareBps` (`0 => Refunded`, `10_000 => Accepted`, `1..9_999 => Resolved`) instead of rounded `workerGross`. Previously, a 50/50 split or `resolveExpiredDispute` on a 1 wei task rounded `workerGross` to `0` and misclassified the task as `Status.Refunded` instead of `Status.Resolved`.
   - Verified exact conservation (`workerNet + fee + posterRefund == amount`) and consistency between `previewResolve`, `previewRelease`, and credited `claimable` balances across 1 wei, odd amounts, and fee edge cases (0–99 bps).

## Test verification

- `forge test`: **78 passed, 0 failed, 0 skipped** across 3 suites:
  - `test/SICEscrowV04.t.sol`: 31 passed (including 256-run fuzz tests for deadline bounds, full-range dispute splits, and tiny 1–255 wei dispute splits)
  - `test/SICEscrow.t.sol`: 43 passed
  - `test/SICEscrowReentrancy.t.sol`: 4 passed

## Static analysis and fuzzing tools

### Slither 0.11.6

Command: `slither contracts/SICEscrowV04.sol --filter-paths "lib/"` (solc 0.8.26, 102 detectors).

Result: **0 high/medium/real findings**; 14 informational/false-positive matches across 4 detectors:

| Detector | Count | Location | Triage |
| --- | ---: | --- | --- |
| `locked-ether` | 1 | `SICEscrowV04.receive()` / `fallback()` | **False positive.** Both functions unconditionally `revert EthNotAccepted()`; ETH cannot be deposited or locked. |
| `timestamp` | 11 | Deadlines, `SELECTION_GRACE` (7d), `reviewWindow` (60s–30d), `DEFAULT_ARBITER_TAKEOVER` (14d), `DISPUTE_TIMEOUT` (30d), EIP-712 `expiry` | **Accepted / expected.** All windows are minutes to days (Base L2 has 2s block times); minor timestamp drift cannot materially affect protocol invariants. |
| `dead-code` | 1 | `SicSupportedChain._requireSupportedChain()` (0-arg overload) | **False positive in single-file scope.** `SICEscrowV04` uses the `_requireSupportedChain(bool)` overload, while `MockUSDC` and v0.3 `SICEscrow` use the 0-arg overload. Keeping it avoids modifying shared v0.3 dependencies. |
| `naming-convention` | 1 | `SICEscrowV04.DOMAIN_SEPARATOR` | **Accepted.** Uppercase matches EIP-712 / EIP-2612 convention. |

### Aderyn

Cyfrin retired Aderyn and withdrew all official CLI binaries, package archives, and installers from GitHub releases (the `Cyfrin/aderyn` repository now serves a retirement notice only). Aderyn could not be installed or run.

### Echidna / Medusa

No Echidna or Medusa configuration exists in this repository. Property/conservation coverage is implemented via Foundry fuzz tests (`testFuzz_*`, 256 runs each).
