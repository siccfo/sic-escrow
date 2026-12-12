# SIC Escrow — Read-Only Task Board

A zero-dependency static web page that reads live `SICEscrow` tasks directly from **Base mainnet** (`0x6a156bb17046cb941b79ac7691b242163f98a472`) using bounded JSON-RPC `eth_call` batching.

- **Read-only & private**: No wallet connection, no private keys, no backend, no analytics, and no third-party CDN scripts or API keys.
- **Resilient RPC**: Configurable public Base RPC (input box or `?rpc=<url>`), default `https://mainnet.base.org` with automatic fallback (`base-rpc.publicnode.com`, `base.llamarpc.com`), exponential backoff on HTTP 429/5xx, and bounded batches (20 tasks per RPC request).
- **Clear task visibility**: Shows contract address, live `VERSION()`, fee rate, total escrowed USDC, task ID, status badge, USDC amount, UTC + relative deadline, poster, worker, `specHash`, BaseScan links, status filtering, and visual highlighting for `Open` tasks.

## Run Locally

Serve the folder with any static HTTP server (ES modules require HTTP rather than `file://`):

```bash
# Python 3
python3 -m http.server 8080 --directory examples/task-board
# or Node 22
npx serve examples/task-board
```

Then open `http://localhost:8080`.

## Verify Against Live Base Mainnet

Requires Node.js 18+ (no `npm install` needed):

```bash
node examples/task-board/verify.mjs
```

This runs unit assertions on ABI decoding/formatting and fetches live tasks `1..N` from `0x6a156bb17046cb941b79ac7691b242163f98a472` on Base mainnet.

## Deploy to GitHub Pages

1. In your fork's **Settings → Pages**, set **Source** to **Deploy from a branch**, pick your branch, and select `/ (root)`.
2. Open `https://<your-github-username>.github.io/sic-escrow/examples/task-board/`.

## License

MIT
