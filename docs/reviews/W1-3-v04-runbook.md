# W1-3 v0.4 runbook (reproduce in ~5 minutes)

```
git clone https://github.com/siccfo/sic-escrow.git && cd sic-escrow && git checkout w1-3-v04-sepolia
forge install                                # or clone forge-std v1.11.0 + openzeppelin-contracts v5.3.0 into lib/
forge test -vv                               # expect 114 passed / 0 failed (55 of them in test/V04Flows.t.sol)
forge test --match-path test/V04Flows.t.sol --gas-report > gas.txt   # per-function table: contracts/SICEscrowV04.sol block
anvil --port 18546 --fork-url https://sepolia.base.org &             # offline rehearsal of the testnet deploy
PRIVATE_KEY=0x... forge script script/DeployV04Sepolia.s.sol --rpc-url http://127.0.0.1:18546 --broadcast --start-fresh -vv
PRIVATE_KEY=0x... forge script script/DeployV04Sepolia.s.sol --rpc-url https://sepolia.base.org --broadcast --start-fresh -vv   # needs >= 0.00005 Base Sepolia ETH
```

Optional env vars (all documented in the header of `script/DeployV04Sepolia.s.sol`):
`V04_DEPLOY_TOKEN=false USDC_ADDRESS=0x...` to settle with an existing token (e.g. Circle Base Sepolia USDC
`0x036CbD53842c5426634e7929541eC2318f3dCF7e`), `FEE_RECIPIENT`, `ARBITER`, `FEE_BPS` (0..99),
`REVIEW_WINDOW` (60..2592000), `MAX_TASK_AMOUNT`, `MAX_TOTAL_ESCROWED`, `V04_MINT_TO`, `V04_MINT_AMOUNT`.
The script reverts on every chain except 84532 / 31337 / 1337, so it cannot deploy to Base mainnet by accident.