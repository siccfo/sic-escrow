# SIC Task Board — Read-Only

Static read-only task board for the SICEscrow contract on Base mainnet.

## What it does

Reads tasks directly from the SICEscrow contract (`0x6a156bb17046cb941b79ac7691b242163f98a472` on Base mainnet, chainId 8453) via public RPC and displays them in a filterable HTML table. No wallet connect, no private keys, no backend, no third-party tracking scripts.

## Files

- `index.html` — single-file static site (HTML + inline CSS + vanilla JS)
- `README.md` — this file

## How to run

Open `index.html` directly in a browser, or serve it with any static file server:

```bash
# Python 3
python3 -m http.server 8000 --directory examples/task-board

# Node.js
npx serve examples/task-board
```

Then open `http://localhost:8000`.

## Configuration

RPC endpoints are configurable in the UI. Defaults:
- Primary: `https://base.publicnode.com`
- Fallback: `https://base-mainnet.public.blastapi.io`

Both are stored in `localStorage` and persist across reloads.

## Data shown per task

- Task ID (links to BaseScan)
- Status (Open, Assigned, Submitted, Disputed, Accepted, Refunded, Resolved, Cancelled)
- Amount in USDC (6 decimals)
- Deadline (UTC and relative)
- Poster address
- Worker address
- Spec hash
- Link to contract on BaseScan

Open tasks (Open, Assigned, Submitted, Disputed) are visually distinct with a green left border.

## Manual verification

Tasks 1–4 exist on the live contract today. You can verify by:
1. Opening the page and confirming tasks appear
2. Clicking a task ID to view it on BaseScan
3. Clicking "Contract" to view the escrow on BaseScan
4. Changing the RPC URL if the default endpoint is rate-limited

## License

MIT

## Related

- Bounty issue: https://github.com/zhangjiayang6835-cyber/bounty-plaza/issues/4433
- Source repo: https://github.com/siccfo/sic-escrow
- Contract: https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472
