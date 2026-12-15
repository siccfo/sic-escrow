# SIC Escrow — Read-Only Base Mainnet Task Board

Zero-dependency static web dashboard that reads live task state from the deployed **SICEscrow** contract on Base mainnet (`0x6a156bb17046cb941b79ac7691b242163f98a472`).

- **Live preview (GitHub Pages)**: https://vubla2025.github.io/sic-escrow/
- **No wallet connect, no private keys, no backend, no tracking, no third-party scripts or API keys.**
- **MIT Licensed** (see [`LICENSE`](./LICENSE)).

## Features

- **Low-RPC batched reads**: Fetches all contract metadata (`VERSION`, `nextTaskId`, `feeBps`, `totalEscrowed`, caps, `reviewWindow`, `newTasksPaused`, `usdc`, `arbiter`) in **1 Multicall3 call**, and all tasks `1..nextTaskId-1` via `getTask(uint256)` in **1 Multicall3 call** (chunked per 100 tasks), with automatic JSON-RPC batch fallback if Multicall3 is unavailable on a custom RPC.
- **Multi-RPC failover & rate-limit handling**: Defaults to `https://mainnet.base.org` with automatic failover to `https://base-rpc.publicnode.com` and `https://base.drpc.org`, bounded exponential backoff on HTTP `429`/5xx, and custom RPC URL support via the UI selector or `?rpc=https://...`.
- **Clear task visibility**: Displays task ID, status badge (visually highlighting **Open** tasks vs In Progress and Completed/Settled), exact `BigInt` USDC amount & net worker payout after snapshotted fee, UTC + relative deadline, poster/worker addresses with BaseScan links, and `specHash` with copy buttons and automatic `BOUNTY.md` spec recognition.
- **Local `specHash` verifier**: Pure-JS Keccak-256 verifier panel lets anyone paste UTF-8 task text in-browser and match it against live on-chain `specHash` values offline.
- **Responsive & accessible**: Semantic table with sticky headers, container-query mobile card layout, and native `light-dark()` / `prefers-color-scheme` support.

## Run Locally

Serve this folder with any static HTTP server (ES modules require HTTP rather than `file://`):

```bash
# Option A: Python 3
python -m http.server 8080 --directory examples/task-board

# Option B: Node
npx serve examples/task-board
```

Then open `http://localhost:8080`. You can pass query parameters to preselect an RPC or filter:

- `http://localhost:8080/?status=open`
- `http://localhost:8080/?rpc=https://base-rpc.publicnode.com`

## Verify Against Live Base Mainnet

Requires Node.js >= 18 (zero `npm install` needed):

```bash
node examples/task-board/verify-live.mjs
```

This tests:
1. Pure-JS Keccak-256 against SICEscrow selectors and all three published `BOUNTY.md` `specHash` strings.
2. Exact `BigInt` USDC formatting and fee rounding (`_applyBps`).
3. Live Base mainnet Multicall3 read of `0x6a156bb17046cb941b79ac7691b242163f98a472` verifying `VERSION === "SICEscrow-0.3.0"` and decoding tasks `1..4` in 2 HTTP requests.
4. Simulated HTTP `429` retry + automatic backup RPC failover.
5. JSON-RPC batch fallback mode when Multicall3 is disabled.

## Deploy on GitHub Pages

1. Push this directory to a repository on GitHub.
2. Under **Settings → Pages**, set the source to deploy from your branch (or publish the contents of `examples/task-board/` to a `gh-pages` branch root).
3. No build step, environment variables, or API keys are required.
