# Manual verification record

Contract: `0x6a156bb17046cb941b79ac7691b242163f98a472` (Base mainnet)
Board: `index.html` in this folder. Checked 2026-12-17.

## Offline checks (done)

- `getTask` tuple decoding aligned field-by-field with `sdk/src/abi.ts`
  (poster, worker, amount, deadline, postedAt, submittedAt, feeBpsSnapshot,
  status, specHash, resultHash, disputeReasonHash).
- specHash: the in-page keccak256 implementation recomputes the hashes of the
  public task texts for tasks 2, 3 and 4 and matches the values published in
  BOUNTY.md exactly.
- Synthetic on-chain payloads decode correctly: status Accepted, deadline
  1797694408, and a settled task's original 5 USDC amount recovered from its
  `TaskPosted` log layout (amount = word 0).
- Status filter, out-of-order RPC responses, and RPC failure rotation tested
  against mocked responses.

## On-chain cross-checks (BaseScan, 2026-12-17)

Contract page: https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472

- The contract is live and settling: recent transactions include
  `Claim Task`, `Submit Result`, `Accept Task` and `Finalize Task` calls,
  e.g. Finalize Task `0x510eeff2215c29b3348b0fdc6a0cee28f619f719aab2ccac05e7746c644282bb`
  (block 68044572) and Submit Result
  `0x3d86d721fcce4bdaf3e60df69b2f3a288bc7dfd069ad82c15eabe41402b2f4e2`
  (block 66742360). These match the board's expectation that tasks 1–4 are
  settled (amounts zeroed on-chain, originals recovered from logs).
- Prior-round settlement verified earlier from event logs: three 5 USDC
  bounties locked, submitted and finalized on Base mainnet.

## Final live check (run before opening the PR)

1. Open `index.html` in a browser (or the GitHub Pages preview).
2. Confirm the board loads tasks 1–4 from mainnet, shows recovered original
   amounts (1 / 5 / 5 / 5 USDC) marked "(orig.)", spec ✓ on tasks 2–4, and
   the Open filter returns empty.
3. Spot-check one row's BaseScan links (poster, worker, contract).
4. Record the date, RPC endpoint used, and a screenshot in the PR.
