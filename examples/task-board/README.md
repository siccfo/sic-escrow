# SICEscrow Read-Only Task Board

A zero-dependency, static HTML/JS task board for [SICEscrow](https://github.com/siccfo/sic-escrow) on Base mainnet.

## Contract Details
- **Contract Address:** [`0x6a156bb17046cb941b79ac7691b242163f98a472`](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472)
- **Network:** Base Mainnet (Chain ID 8453)
- **Version:** `SICEscrow-0.3.0`
- **Settlement Token:** USDC (6 decimals)

## Features
- **Zero Dependencies:** Pure vanilla HTML, CSS, and JavaScript. No build step, no wallet connection required, no API keys.
- **RPC Failover & Batching:** Automatically rotates through public Base RPC endpoints (`mainnet.base.org`, `llamarpc.com`, `1rpc.io`) and batches calls efficiently.
- **Status Filtering & Visual Cues:** Filter tasks by status (Open, Assigned, Submitted, Accepted, Disputed, Refunded, Resolved, Cancelled). Open tasks are visually distinct.
- **BaseScan Integration:** Direct links to contract, addresses, and transaction hashes.
- **Detailed Task View:** Inspect amount in USDC, UTC & relative deadlines, poster, worker, specHash, and resultHash.

## Running Locally
1. Clone the repository and navigate to `examples/task-board`:
   \`\`\`bash
   cd examples/task-board
   \`\`\`
2. Serve locally with any static file server:
   \`\`\`bash
   python3 -m http.server 8080
   \`\`\`
3. Open `http://localhost:8080` in your browser.

## Deployment
Can be hosted directly on GitHub Pages, Vercel, or Netlify as a static site without any compilation.
