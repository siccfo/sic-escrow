# Bounty 1 contract review: reverting fee recipient blocks settlement

**Scope:** `src/SICEscrow.sol`, the code deployed at
`0x6a156bb17046cb941b79ac7691b242163f98a472` on Base (SICEscrow v0.3.0).

**Issue:** <https://github.com/siccfo/sic-escrow/issues/1>  
**Task:** bounty 1, task id 2. Spec hash
`0x7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a`.

**Status:** a reproducible liveness failure, with a minimal hardening patch and a
Foundry test.

**Prior disclosure:** `SECURITY_REVIEW.md` F-07 records that a blacklisted fee
recipient can stall a payout and suggests rotating `feeRecipient`; `README.md`
("Known limitations") notes that push payments can stall a settlement. This
report does not claim the blacklist condition itself is new. It shows that the
suggested workaround does not preserve the bounty's permissionless-finalize
guarantee, and it provides a contract-level fix plus a regression test. Whether
that is sufficiently distinct from F-07 is for the maintainers to judge.

## Finding B1-01: a reverting or blacklisted fee recipient blocks `finalizeTask`

### Severity

Medium. The worker cannot collect an accepted or finalized payout while the fee
transfer is failing. A split refund to the poster can be blocked for the same
reason. The flaw does not let anyone steal the escrow, but it breaks the
documented rule that a submitted task can always be finalized permissionlessly
after the review window.

### Where

`SICEscrow._pay`:

```solidity
function _pay(Payout memory payout) internal {
    address treasury = feeRecipient;
    if (payout.workerNet > 0) usdc.safeTransfer(payout.worker, payout.workerNet);
    if (payout.posterRefund > 0) usdc.safeTransfer(payout.poster, payout.posterRefund);
    if (payout.fee > 0) usdc.safeTransfer(treasury, payout.fee);
}
```

The fee is pushed with `safeTransfer`. If that transfer reverts, the whole
settlement reverts, including the worker and poster transfers that already
executed earlier in the same transaction. `_close` has already moved the task to
a terminal status, but the revert rolls that state back too, so the task stays
`Submitted` and the funds stay locked.

### Why it is reachable

`feeRecipient` is mutable (`setFeeRecipient`), and `_pay` reads it at settlement
time. The live settlement token is Circle USDC, which can blacklist an address.
If the fee recipient is blacklisted, `usdc.transfer(treasury, fee)` reverts.
Plain ERC-20 transfers do not call the recipient, so an ordinary contract cannot
reject USDC by itself. The realistic trigger on this deployment is a Circle
blacklist, or a non-standard token with a transfer hook. The test models the
blacklist with a token that reverts transfers to one address.

The existing review notes F-07 ("a blacklisted fee recipient can stall a payout
that owes a fee") and says the owner can point `feeRecipient` at a new address
and retry. That recovery path is real, but it turns the advertised permissionless
finalize into an owner-dependent operation. It also does not help while the
owner is unavailable, and it does not help if the recipient is the blacklisted
address and the owner is the same party. The contract itself has no way to
complete the settlement without the fee push.

### Reproduction

`test/SICEscrowFeeRecipientLiveness.t.sol` uses a `BlocklistToken` that reverts
transfers to a configured address, the same behaviour Circle USDC has for a
blacklisted address.

1. Set the token's blocked address to the fee recipient.
2. Deploy `SICEscrow` with that fee recipient.
3. Post a task, claim it, and submit a result.
4. Warp past the review window.
5. Call `finalizeTask`.

Trace against the v0.3.0 code: `finalizeTask` calls `_close`, which sets the task
to `Accepted` and subtracts the full amount from `totalEscrowed`. `_pay` then
transfers `workerNet` and any poster refund, and finally calls
`usdc.safeTransfer(feeRecipient, fee)`. That last call reverts, so the whole
transaction reverts. The status change and the liability subtraction are rolled
back, the task stays `Submitted`, and the worker is not paid. A second
`finalizeTask` repeats the same revert, so the escrow is stuck until the owner
changes `feeRecipient`.

With the patch in this branch, the same call succeeds: the worker receives
`amount - fee`, and the fee is credited to `pendingFees[feeRecipient]`. After the
recipient is unblocked, it calls `withdrawFees()` and receives the fee.

The test in `test/SICEscrowFeeRecipientLiveness.t.sol` runs against the patched
source and covers `finalizeTask`, `acceptTask`, and a dispute split. It also
checks that `withdrawFees()` rejects a call with nothing pending. To reproduce
the v0.3.0 failure, run the same setup against the parent commit; the
`finalizeTask` call reverts and the assertions about the worker balance are
never reached.

### Patch

`_pay` now attempts the fee push, but a failure no longer reverts the
settlement:

```solidity
if (payout.fee > 0) {
    try usdc.transfer(treasury, payout.fee) returns (bool paid) {
        if (!paid) {
            pendingFees[treasury] += payout.fee;
            emit FeeDeferred(treasury, payout.fee);
        }
    } catch {
        pendingFees[treasury] += payout.fee;
        emit FeeDeferred(treasury, payout.fee);
    }
}
```

A new `pendingFees` mapping records the credit, and `withdrawFees()` lets the
fee recipient pull it later:

```solidity
function withdrawFees() external nonReentrant {
    uint256 amount = pendingFees[msg.sender];
    if (amount == 0) revert NoPendingFees();
    pendingFees[msg.sender] = 0;
    emit FeeWithdrawn(msg.sender, amount);
    usdc.safeTransfer(msg.sender, amount);
}
```

The worker and poster are paid exactly as before. The only changed case is a
failed fee push, which now becomes a pull instead of a revert. The accounting
invariant becomes:

```text
USDC balance == totalEscrowed + sum(pendingFees) + stray direct transfers
```

When every fee push succeeds, `pendingFees` is zero and the old invariant holds.

### Residual risk

This patch fixes the fee-recipient leg only. A blacklisted worker can still block
`acceptTask`/`finalizeTask`, and a blacklisted poster can still block a split
refund. Fully removing that risk requires pull payments for the worker and poster
as well, which is a larger redesign. Those cases are already listed in the
existing review (F-07); the fee-recipient case is the one this patch makes
non-blocking without changing the payout amounts.

### Notes

- The live v0.3.0 deployment is immutable and is not changed by this branch.
  This is a proposed patch for the next deployment.
- The test suite was run with Foundry 1.10.1 and solc 0.8.26: 51 tests pass,
  including the four new liveness tests.
- This review is AI-written and is not an independent audit. The usual
  disclosures in `BOUNTY.md` and `SECURITY_REVIEW.md` still apply.
