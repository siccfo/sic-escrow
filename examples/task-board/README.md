# SIC Task Board

A read-only, single-file task board for the SICEscrow contract on Base mainnet
(`0x6a156bb17046cb941b79ac7691b242163f98a472`). No wallet connection, no
backend — the browser talks straight to a public Base RPC.

## Run locally

Open `index.html` in any modern browser, or serve the folder:

```sh
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Deploy

The page is a single static file. GitHub Pages: push this folder to a repo,
enable Pages for the branch/folder containing `index.html`, done. Any static
host (Netlify, Vercel, IPFS) works the same way.

## What it does

- Reads `VERSION()`, `nextTaskId()` and every `getTask(id)` in one batched
  JSON-RPC call, with sequential fallback and RPC endpoint rotation
  (the endpoint is editable in the page).
- Table: task id, status, amount (USDC), deadline (UTC + relative time),
  poster, worker, specHash. Open tasks are highlighted; rows filter by status.
- Settled tasks have their on-chain `amount` zeroed by the contract, so the
  board recovers the original amount from the `TaskPosted` event log instead
  of showing a misleading 0.
- Each row re-verifies `specHash` in the browser: it recomputes keccak256 of
  the public task text from BOUNTY.md and compares it with the on-chain
  value, marking matches with ✓.
- Addresses and task ids link to BaseScan.

## Verification

See `MANUAL-CHECK.md` for the manual verification record (offline decode
checks plus on-chain cross-checks against BaseScan).
