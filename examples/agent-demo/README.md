# Two-agent SIC demo

Runs a full SICEscrow lifecycle with **two distinct keys** (poster and worker):

1. `postAndAssign` (poster) — posts the task and assigns it to the worker atomically.
2. `submitResult` (worker) — submits the result hash.
3. `acceptTask` (poster) — accepts the task and pays the worker the amount minus the 0.50% fee.

## Run against local Anvil

```bash
# from the repo root: starts anvil, deploys MockUSDC + SICEscrow
./script/demo.sh
# or just deploy:
export PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
forge script script/DeployLocal.s.sol:DeployLocal --rpc-url http://127.0.0.1:18545 --broadcast --non-interactive

cd examples/agent-demo
# make the SDK dependencies resolvable, then run the demo
ln -sfn ../../sdk/node_modules node_modules
npx tsx agent-demo.ts --execute
```

The script reads the local deploy from `broadcast/DeployLocal.s.sol/<chain>/run-latest.json` and uses the public
Anvil dev keys (accepted only on chain id 31337/1337).

## Safe by default

- **Dry run unless `--execute`** (or `SIC_DEMO_EXECUTE=true`): prints the plan, sends no transaction.
- **No keys printed**: keys come from `SIC_POSTER_PRIVATE_KEY` / `SIC_WORKER_PRIVATE_KEY`; docs use placeholders only.
- **Anvil dev keys rejected off-chain**: if the RPC chain id is not 31337/1337 the built-in dev keys are never used.
- **Base mainnet refused unless `SIC_MAINNET=true`** is set explicitly.

## Base mainnet (<= 1 USDC round trip, funded by you)

```bash
export SIC_MAINNET=true
export SIC_RPC_URL=https://mainnet.base.org
export SIC_ESCROW_ADDRESS=0x6a156bb17046cb941b79ac7691b242163f98a472
export SIC_USDC_ADDRESS=0x833589fCD6eDb6E08f4c7C32D4f71b54bDa02913
export SIC_POSTER_PRIVATE_KEY=0x...   # poster wallet key (never commit)
export SIC_WORKER_PRIVATE_KEY=0x...    # a second distinct wallet key
npx tsx agent-demo.ts --execute
```

The mainnet amount defaults to 0.01 USDC, so the whole round trip costs at most 1 USDC in escrow plus gas.

## Output

Each step prints the transaction hash and the resulting task status (`Assigned`, `Submitted`, `Accepted`),
then the worker and escrow balances. The task status is asserted to be `Accepted`; anything else exits non-zero.

MIT licensed.
