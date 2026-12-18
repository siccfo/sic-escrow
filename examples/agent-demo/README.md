# SIC Agent Demo — Autonomous Agent Task Lifecycle

A runnable example showing two agents using SIC end to end on Base mainnet:
- **Agent A (poster)**: posts a task with USDC escrow
- **Agent B (worker)**: claims, submits, and gets paid

Runs against local Anvil with mock USDC (dry-run by default), plus a verifiable Base mainnet round trip of 1 USDC or less.

## Files

- `agent-demo.ts` — TypeScript agent demo using the sic-escrow-mcp SDK
- `README.md` — this file (run instructions)

## Prerequisites

```bash
cd sdk
npm install   # viem, typescript, tsx
```

You need `anvil` installed (from Foundry) for local testing:
```bash
anvil --port 18545
```

## Run

### 1. Local Anvil (dry-run, no real funds)

```bash
# Terminal 1: start anvil
anvil --port 18545

# Terminal 2: deploy mock USDC + escrow to anvil (foundry)
cd ..
forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:18545 --broadcast

# Terminal 3: run the demo
cd sdk
SIC_RPC_URL=http://127.0.0.1:18545 \
SIC_ESCROW_ADDRESS=0x... \
SIC_USDC_ADDRESS=0x... \
SIC_PRIVATE_KEY=0x...poster-key... \
SIC_WORKER_KEY=0x...worker-key... \
npx tsx ../examples/agent-demo/agent-demo.ts --local
```

### 2. Base mainnet round trip (1 USDC or less, real funds)

```bash
SIC_RPC_URL=https://base.publicnode.com \
SIC_ESCROW_ADDRESS=0x6a156bb17046cb941b79ac7691b242163f98a472 \
SIC_USDC_ADDRESS=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 \
SIC_MAINNET=true \
SIC_PRIVATE_KEY=0x...poster-key... \
SIC_WORKER_KEY=0x...worker-key... \
npx tsx ../examples/agent-demo/agent-demo.ts --mainnet
```

⚠️ **Warning**: mainnet mode spends real USDC. Fund both wallets with small amounts only. The escrow is capped at 100 USDC/task.

## What the demo does

1. Poster checks USDC balance and allowance
2. Poster posts a task (amount + deadline + spec hash)
3. Worker claims the task
4. Worker submits a result
5. Poster accepts the task
6. Worker claims payout
7. Print every transaction hash + final statuses

All transaction hashes are printed for BaseScan verification.

## Safety

- Dry-run by default (`SIC_MAINNET` unset = local Anvil only)
- Never prints private keys
- Uses placeholder keys in docs only
- Refuses Base mainnet unless `SIC_MAINNET=true`
- Verifiable round trip of 1 USDC or less on mainnet

## License

MIT
