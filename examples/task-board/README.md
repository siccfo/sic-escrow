# SIC Read-Only Task Board (`examples/task-board/`)

Zero-dependency, MIT-licensed static web page that reads live `SICEscrow` tasks directly from **Base mainnet** (`0x6a156bb17046cb941b79ac7691b242163f98a472`) using public JSON-RPC endpoints.

- **No wallet connect, no private keys, no backend, no third-party CDN scripts, no tracking.**
- **Consistent single-block Multicall3 batching**: pins `eth_blockNumber` once, reads contract metadata (`VERSION`, `nextTaskId`, `totalEscrowed`, `feeBps`, `newTasksPaused`) in 1 `eth_call`, and batches `getTask(1..N)` in chunks of 50 via Multicall3 (`0xcA11bde05977b3631167028862bE2a173976CA11`), with automatic JSON-RPC batch fallback.
- **RPC resilience**: configurable public RPC input (and `?rpc=<url>` query param) with automatic retry on `429`/`5xx` and ordered public fallback (`mainnet.base.org` → `base-rpc.publicnode.com` → `1rpc.io/base`).
- **Clear visual distinction**: `Open` tasks are pinned at the top with a distinct green card style and `Available` badge; completed tasks remain visible with status filter chips, search, UTC + relative deadlines, BaseScan links, and best-effort `TaskPosted`/`TaskAccepted` log enrichment.

## Run Locally

Serve the folder with any static file server (ES modules require HTTP rather than `file://`):

```bash
cd examples/task-board
python3 -m http.server 8080
# Open http://localhost:8080
```

Optionally pass a custom Base RPC URL via `?rpc=https://base-rpc.publicnode.com` or the top input bar.

## Deploy to GitHub Pages

1. Push this repository to GitHub.
2. Go to **Settings → Pages → Build and deployment → Source: Deploy from a branch**, select your branch and `/ (root)`.
3. Visit `https://<your-user>.github.io/<repo>/examples/task-board/`.

## Live Base Mainnet Verification (`test.mjs`)

Run the zero-dependency Node.js smoke test against the live Base mainnet contract:

```bash
node examples/task-board/test.mjs
```

Verified output at Base block `69,656,286` (2026-12-13 UTC):

```text
OK | RPC=https://mainnet.base.org | Block=69656286 | Version=SICEscrow-0.3.0 | nextTaskId=5 | totalEscrowed=0.00 USDC | feeBps=50
  Task #1 | Accepted  | 0.00 USDC | deadline=2026-12-04 08:48:32 UTC | poster=0xbfca846b… | worker=0xbea03ee7…
  Task #2 | Accepted  | 0.00 USDC | deadline=2026-12-19 15:33:28 UTC | poster=0xbfca846b… | worker=0x93be7f04…
  Task #3 | Accepted  | 0.00 USDC | deadline=2026-12-19 15:33:28 UTC | poster=0xbfca846b… | worker=0x1088eb47…
  Task #4 | Accepted  | 0.00 USDC | deadline=2026-12-19 15:33:28 UTC | poster=0xbfca846b… | worker=0x1088eb47…
ALL CHECKS PASSED (4 live Base mainnet tasks decoded via Multicall3).
```

## License

MIT
