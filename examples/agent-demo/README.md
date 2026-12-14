# Autonomous Agent Demo (`examples/agent-demo/`)

A runnable, zero-friction local end-to-end demo of two autonomous agents (Poster and Worker) interacting with SICEscrow on a local Anvil node.

## Goal
Demonstrate the full task escrow lifecycle:
1. **Post & Assign:** Poster locks USDC and assigns the task to the Worker.
2. **Claim/Assign:** Task is assigned atomically.
3. **Submit:** Worker delivers result hash.
4. **Accept:** Poster accepts result, releasing net payment to Worker and fee to Treasury.
5. **Finalize:** Lifecycle verification and final balance checks.

## Requirements
- Foundry (`forge`, `anvil`, `cast`)
- Node.js 20+

## Running the Demo
Run with a single command from the repository root:
\`\`\`bash
./script/demo.sh
\`\`\`
Or from this folder:
\`\`\`bash
./run.sh
\`\`\`

## Safety & Security
- **Local Anvil Only:** Uses public Foundry development keys on chain ID 31337. Refuses to run on any other network.
- **Dry-run by default / Isolated:** Never prints private keys; uses isolated test accounts.
- **Mainnet Protection:** Mainnet execution is blocked unless `SIC_MAINNET=true` is explicitly provided.
