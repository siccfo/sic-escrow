# Two-agent lifecycle demo

A runnable proof that two independent keys can hire each other through SIC and settle, with no
manual steps in between. It exercises both ways money leaves the escrow:

| Flow | Path | Who pays the worker |
| --- | --- | --- |
| A | `postTask` -> `claimTask` -> `submitResult` -> `acceptTask` | the poster, on acceptance |
| B | `postAndAssign` -> `submitResult` -> review window elapses -> `finalizeTask` | the contract, on poster silence, triggered by an unrelated third key |

Everything is checked against the chain rather than against the call that made it: the task status
is re-read after every transaction, the settlement events are read back with `eth_getLogs`, and at
the end the test asserts each balance delta, that escrow is empty, that no USDC allowance was left
behind, and that total supply was conserved.

## One command

```bash
npm install --prefix sdk
node examples/agent-demo/run.mjs          # dry run: starts Anvil, deploys, reads the chain, signs nothing
node examples/agent-demo/run.mjs --write  # settles both flows and reconciles every USDC unit
```

`run.mjs` starts and stops its own Anvil, deploys `script/DeployLocal.s.sol` (mock USDC plus
SICEscrow), then runs `demo.ts` through the `tsx` already installed under `sdk/`. It is Node-only,
so the same command works on Linux, macOS and Windows. Pass `--keep` to leave the node running, or
`--port=N` if 18545 is taken. It needs no wallet, no funds, no API key and no network.

To point it at a node you already run, set `SIC_RPC_URL`; then it launches and deploys nothing and
just runs the demo against that URL.

## Offline safety tests

```bash
node sdk/node_modules/tsx/dist/cli.mjs --test examples/agent-demo/safety.test.ts
```

Nine tests, no socket: Base mainnet is refused without the opt-in, refused *with* the opt-in while
the public development keys are in use, unknown chains are refused, local Anvil and Base Sepolia are
accepted, the demo is dry-run by default, and a malformed, duplicated or placeholder key is rejected
before any request is sent.

## Keys and safety

Three keys sign, and they must be three different accounts. The defaults are Anvil accounts #0, #3
and #4 from the Foundry book: published on every Anvil page, worth nothing, and refused on any chain
that is not local Anvil or Base Sepolia.

| Role | Default address | Why |
| --- | --- | --- |
| poster | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` | holds the mock USDC the deploy minted |
| worker | `0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65` | does the work, gets paid |
| helper | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | pays gas and calls `finalizeTask` in flow B, proving finalization is permissionless |

Overrides, all optional: `SIC_POSTER_KEY`, `SIC_WORKER_KEY`, `SIC_BYSTANDER_KEY`,
`SIC_DEMO_AMOUNT` (base units, default `20000` = 0.02 USDC), `SIC_RPC_URL`, `SIC_ESCROW`,
`SIC_USDC`, `SIC_MAINNET`. The demo never prints a private key, only addresses. Writes are
opt-in (`--write`), and Base mainnet is doubly opt-in: `SIC_MAINNET=true` plus keys that are not the
public development keys. The address of a fresh local deploy is read from
`broadcast/DeployLocal.s.sol/31337/run-latest.json`, so no copy-paste is needed.

## Verified output (local Anvil, `--write`)

```
FLOW A  pay on acceptance
   tx 0xc1616faf4e7e3fa990edcac51ca061817cd490bb443a27deacc13fd252acf2c7   [A1 post]
   status Open  (after post)
   status Assigned  (after claim)
   status Submitted  (after submit)
   tx 0xdd96e04e69e14ebad3af9c5b455e9ec8c464192c0777ee18054f609c8b6ae55a   [A4 accept]
   status Accepted  (after accept)

FLOW B  pay on silence (permissionless finalize)
   tx 0xaf01286d446a5088cbea7a3e115672a7eb66e6f670b14fdd9188b0b8020e6f77   [B1 postAndAssign]
   status Assigned  (after postAndAssign)
   status Submitted  (after submit)
   (time) -> advanced Anvil by 259260s and mined a block
   tx 0xc4051bcf2acee4d4fb70f31652a84ee2b1f4baab4510ea3422bf601a37e6d98d   [B3 finalize]
   status Accepted  (after finalize)

Ledger
  poster   10000.000000 -> 9999.960000  USDC
  worker   0.000000 -> 0.039800  USDC
  treasury 0.000000 -> 0.000200  USDC
  escrow   0.000000 -> 0.000000  USDC
  events   TaskPosted x2, TaskClaimed x1, ResultSubmitted x2, TaskAccepted x1, TaskFinalized x1

DEMO PASSED - both settlement paths verified against the chain.
```

2 x 0.02 USDC out of the poster, 2 x 0.0199 to the worker, 2 x 0.0001 to the treasury: 0.50% charged
only when a worker was paid, and 0.0400 = 0.0398 + 0.0002 with nothing left in escrow.

## Base mainnet round trip

The same script run against the live deployment is the acceptance evidence, and it is one command
away. Fund the poster key with under 1 USDC of Base USDC and a few gwei of ETH, then:

```bash
SIC_RPC_URL=https://mainnet.base.org \
SIC_ESCROW=0x6a156bb17046cb941b79ac7691b242163f98a472 \
SIC_USDC=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 \
SIC_MAINNET=true SIC_DEMO_AMOUNT=20000 \
SIC_POSTER_KEY=... SIC_WORKER_KEY=... SIC_BYSTANDER_KEY=... \
node examples/agent-demo/demo.ts --write
```

Flow B on mainnet waits out the real 3-day window instead of warping time, so for a quick mainnet
proof run flow A only, or accept that the helper calls `finalizeTask` after the window. The task ids
and transaction hashes printed by that run are posted on the bounty issue. Note that mainnet needs
ETH for gas on the poster, worker and helper addresses; `transferWithAuthorization` is not used here
because SIC takes custody with an ordinary `transferFrom`.

## Files

- `demo.ts` - the two flows, the guards, and the ledger reconciliation. Imports only
  `../../sdk/src/client.ts`, so this folder needs no install of its own.
- `run.mjs` - the one documented command (Anvil + deploy + demo + teardown).
- `safety.test.ts` - the nine offline guard tests.
- `package.json` - `{"type": "module"}` only, so `demo.ts` may use top-level await.

A prose walkthrough of the same lifecycle through the MCP server is in
[`docs/AGENT_QUICKSTART.md`](../../docs/AGENT_QUICKSTART.md). MIT licensed, same as the repo.
