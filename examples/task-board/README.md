# SIC task board (read-only)

A zero-dependency static page that shows **SIC Escrow** tasks straight from Base mainnet, without reading raw contract calls. No wallet connect, no keys, no backend, no tracking, no third-party scripts.

Part of bounty **W1-1 (#24)** — `https://github.com/siccfo/sic-escrow/issues/24`.

## What it shows

- Contract version (`VERSION()` → `SICEscrow-0.3.0`), current block, address (BaseScan link) and total still in escrow (`totalEscrowed()`).
- Every task from `nextTaskId()` / `getTask(id)`: id, status name, USDC amount, deadline (UTC + relative), poster, worker, specHash, result hash and fee snapshot.
- Open / in-progress tasks are visually distinct (green accent, highlighted panel); completed tasks are muted.
- Filter by status (All, Open / in progress, Completed, or one exact status).
- RPC errors, rate limits and 429/5xx are retried with backoff and a fallback RPC list; the UI shows a clear error banner with a **Refresh** button.

## How it reads the chain

`app.js` talks to a public Base mainnet RPC (`eth_call` only). Each load makes **3 HTTP requests** total, regardless of task count, and every `eth_call` is pinned to **one block**:

1. `eth_blockNumber` (also picks the first RPC that answers).
2. One JSON-RPC batch: `VERSION()`, `nextTaskId()`, `totalEscrowed()` at that block.
3. One JSON-RPC batch: `getTask(1..nextTaskId-1)` at the same block.

Default RPCs: `mainnet.base.org`, `base-rpc.publicnode.com`, `base.blockpi.network/v1/rpc/public`. Override with `?rpc=https://your-rpc` or by setting `window.SIC_CONFIG = { rpcs: [...], contract: "0x…" }` before `main.js` loads.

Contract: `0x6a156bb17046cb941b79ac7691b242163f98a472` (Base mainnet, chain id 8453).

## Run locally

Plain static files — no build step. From the repository root:

```bash
python3 -m http.server 8000 --directory examples/task-board
# open http://localhost:8000
```

Any static server works (`npx serve examples/task-board`, GitHub Pages, etc.). Opening `index.html` via `file://` will not work because ES modules need HTTP.

## Deploy (GitHub Pages)

1. Fork this repository and push the branch containing `examples/task-board/`.
2. In the fork: **Settings → Pages → Source: Deploy from a branch → `main` (or your branch) `/ (root)`**.
3. The board is then served at `https://<user>.github.io/sic-escrow/examples/task-board/`.

Live preview on the fork: `https://kallok-code.github.io/sic-escrow/examples/task-board/`.

## Test

```bash
node --test examples/task-board/test.mjs
```

- Offline unit tests: calldata encoding, 11-word `getTask` decode, string/uint decode, USDC formatting, relative time, RPC fallback on 429.
- One live test (read-only) against Base mainnet: verifies `VERSION() == "SICEscrow-0.3.0"`, tasks 1–4 decode, task 2 `specHash == 0x7e08fd58…` (bounty 1), all `eth_call`s share one block tag and the page uses ≤ 4 HTTP requests.

Result on 2026-12-18: `10/10` tests pass (9 unit + 1 live), live read at Base block ~71,994,000.

## Manual check against the live contract

1. Open the page; the header shows `SICEscrow-0.3.0`.
2. Tasks 1–4 appear (all `Accepted` at the time of writing). Task 2's spec hash starts with `0x7e08fd58…`, matching `BOUNTY.md`.
3. Compare `totalEscrowed()` in the summary with `cast call 0x6a156bb17046cb941b79ac7691b242163f98a472 "totalEscrowed()(uint256)" --rpc-url https://mainnet.base.org`.
4. Click **Refresh**; the block number advances and the page re-reads.

## Files

| File | Role |
|---|---|
| `index.html` | Static shell (no inline logic, no third-party assets) |
| `app.js` | Testable data layer: ABI encode/decode, batched pinned reads, retry/fallback |
| `main.js` | DOM rendering and filter buttons |
| `style.css` | Layout, active vs completed styling |
| `test.mjs` | `node --test` suite (unit + live) |

## License

MIT — see the repository `LICENSE`.
