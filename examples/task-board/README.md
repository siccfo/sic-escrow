# SIC Task Board

A read-only task board for `SICEscrow` on Base mainnet (W1-1). It reads the
contract directly over public RPCs — no wallet, no keys, no backend, no build
step, no third-party dependencies. Drop the three files on any static host
(GitHub Pages works as-is) and open `index.html`.

## What it shows

- `nextTaskId()` and `getTask(id)` for every id from `0` to `nextTaskId - 1`,
  read with batched JSON-RPC `eth_call`s (20 `getTask` calls per batch).
- For every task: id, status (numeric enum mapped to its name), USDC amount
  (6 decimals), deadline in UTC plus a live relative countdown, poster, worker,
  `specHash`, posted/submitted timestamps, and the optional `resultHash` /
  `disputeReasonHash`.
- Open, active, and completed tasks are all listed. Open tasks are visually
  highlighted (`task--open`); status filters and counts sit above the list.
- Open tasks sort first, then active, then completed; within a group the task
  id is ascending.

## RPC calls (the complete list)

| Call | Purpose |
|---|---|
| `eth_chainId` | refuses to read from anything but Base mainnet (8453) |
| `eth_call` `nextTaskId()` (`0xfdc3d8d7`) | number of tasks ever created |
| `eth_call` `getTask(uint256)` (`0x1d65e77e`) | one task, batched 20 per JSON-RPC request |

Endpoints are tried in order: `?rpc=` or the saved custom endpoint first (if
valid `https`, `http` only for localhost), then
`https://mainnet.base.org`, `https://base-rpc.publicnode.com`,
`https://1rpc.io/base`, `https://base.blockpi.network/v1/rpc/public`.
Each attempt has a 15 s timeout; a failure falls through to the next endpoint.
HTTP 429 reads `Retry-After` (capped at 120 s).

## Failure handling

- A fresh failure (no prior success) replaces the list with an error banner that
  names every attempted endpoint and its failure, a **Retry now** button, and an
  automatic exponential backoff (5 s → 10 s → 20 s → 40 s → 60 s, or the
  server's `Retry-After` when present). A countdown shows in the toolbar.
- After a successful load, a later failure keeps the last good snapshot on
  screen and adds a warning banner with the sync time and retry countdown.
  Copy buttons can show `Copy failed — select the text and copy it manually.`
  when `navigator.clipboard` is unavailable.
- An RPC that is not on chain 8453 is rejected rather than decoded.
- RPC errors from a batch are per-result: an individual `getTask` error other
  than a revert fails the refresh; an id whose `getTask` reverts (unused id) is
  skipped. An id whose `getTask` reverts (unused id) is skipped.
- Auto-refresh runs every 45 s and pauses while the tab is hidden; returning to
  the tab triggers a refresh. The last successful snapshot (including task ids
  and raw amounts as decimal strings) is cached in `localStorage` so a reload
  paints immediately and marks itself stale until the next success.

## Files

| File | Role |
|---|---|
| `index.html` | static shell, accessible structure, no inline scripts |
| `style.css` | dark responsive theme, `prefers-reduced-motion` honoured |
| `abi.js` | dependency-free keccak-256 + selectors + ABI decode/format helpers (UMD) |
| `app.js` | RPC client, cache, state machine and DOM rendering |

No external fonts, images, analytics, or scripts are loaded. The only outgoing
requests are JSON-RPC POSTs to the Base endpoints named above.

## Run locally

```bash
cd examples/task-board
python3 -m http.server 8080
# open http://localhost:8080/
```

Any static server works. Opening `index.html` via `file://` also works in
browsers that allow `fetch` from file pages; a local server is recommended.

## Deploy

Publish the directory on GitHub Pages (or any static host). A custom RPC can be
passed in the URL: `?rpc=https://your-base-rpc.example` (it is persisted only
when the user presses **Save**).

## Contract facts used

- Contract: `0x6a156bb17046cb941b79ac7691b242163f98a472` (SICEscrow v0.3, Base mainnet)
- USDC: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, 6 decimals, 0.5 % fee
  (50 bps) charged only on completion
- Status enum: `None(0) Open(1) Assigned(2) Submitted(3) Disputed(4) Accepted(5) Refunded(6) Resolved(7) Cancelled(8)`
- `Task` is 11 static ABI words: `poster, worker, amount, deadline, postedAt,
  submittedAt, feeBpsSnapshot, status, specHash, resultHash, disputeReasonHash`
- `getTask(id)` is an unrestricted `view` function; it reverts only for ids that
  were never created (`_requireTask`). The board skips reverted ids as unused.

## Acceptance checklist

- [x] Static site in `examples/task-board/`, deployable to GitHub Pages
- [x] Reads `nextTaskId()` and `getTask(id)` on Base mainnet via public RPC
- [x] Shows id, status name, USDC amount, deadline (UTC + relative), poster, worker, specHash
- [x] Completed tasks visible and visually distinct from open tasks
- [x] Status filter
- [x] Graceful RPC errors and rate limiting (Retry-After)
- [x] No wallet, no keys, no backend
- [x] No external libraries, fonts, or trackers
- [x] Conservative polling: 45 s, paused while hidden, batched reads
