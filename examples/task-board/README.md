# SIC Task Board

A read-only page that shows every task in the live **SICEscrow** contract on Base mainnet — what is open,
what is assigned, what has been paid — without reading raw contract calls and without connecting a wallet.

- **Contract:** [`0x6a156bb17046cb941b79ac7691b242163f98a472`](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472) (SICEscrow v0.3.0, Base mainnet, chain 8453)
- **Settlement token:** Circle USDC [`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/address/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)
- **Live preview:** https://leeyy001.github.io/sic-escrow/
- **Stack:** plain HTML/CSS + ES modules. No build step, no bundler, no dependencies, no backend, no analytics.

## What it does

| Element | Source |
| --- | --- |
| Task id, status, amount, deadline, poster, worker, spec hash | `getTask(uint256)` for every id below `nextTaskId()` |
| Task count | `nextTaskId()` |
| Contract version | `VERSION()` |
| Escrowed now | `totalEscrowed()` |
| Review window, per-task cap | `reviewWindow()`, `maxTaskAmount()` |

Open and assigned tasks are visually distinct (amber row with a left marker plus a badge), and every column
can be filtered by status or searched by task id, address or spec hash. Poster, worker and the contract itself
link to BaseScan.

## Running it locally

The page is static, but ES modules do not load over `file://`, so serve the folder over HTTP:

```bash
cd examples/task-board
python3 -m http.server 8080
# or: npx --yes serve -l 8080 .
```

Then open <http://localhost:8080>.

## Deploying a preview

Any static host works; the page has no build output. GitHub Pages:

```bash
git subtree push --prefix examples/task-board origin gh-pages
# or, from a clean worktree:
git checkout --orphan gh-pages && git rm -r --cached . && cp -r examples/task-board/* . && git add . \
  && git commit -m "task board preview" && git push origin gh-pages
```

Then set **Settings → Pages → Source** to the `gh-pages` branch, root folder.

## RPC handling

Three public endpoints are tried in order, and the page rotates to the next one on failure:

1. `https://mainnet.base.org`
2. `https://base-rpc.publicnode.com`
3. `https://base.llamarpc.com`

Details that matter for public RPCs:

- **Batching:** every `eth_call` is sent in JSON-RPC batches of 20, so a board with 400 tasks is 20 HTTP
  requests instead of 400.
- **Retries:** up to 3 attempts per batch with exponential backoff, rotating endpoints each attempt. Rate
  limits (`429`/`-32005`) are treated as retryable; a plain revert on a single task is not — that task is
  flagged in its row and the rest of the board still renders.
- **Timeouts:** each request is aborted after 12s so a hanging endpoint cannot freeze the page.
- **Override:** `?rpc=https://your-endpoint` (comma-separated list also works) swaps in your own provider,
  e.g. `?rpc=https://base-mainnet.g.alchemy.com/v2/KEY` or a local node.

## The ABI detail this page had to get right

The struct in the main-branch Solidity source and the struct deployed at `0x6a15…a472` are **not the same
shape**. The deployed v0.3.0 `SICEscrow.Task` has **11 words** — `poster, worker, amount, deadline, postedAt,
submittedAt, feeBpsSnapshot (uint16), status (uint8), specHash, resultHash, disputeReasonHash` — while the
source struct has 10 and no `feeBpsSnapshot`.

That extra `uint16` sits *before* `status`. Decoding the live payload with the 10-word layout does not throw:
it silently shifts every field after `feeBpsSnapshot`, so a task with status `5` (Accepted) renders as
`50`, and the spec hash shown is actually the status word. The page therefore:

- decodes both shapes, choosing the layout by payload length (352 bytes vs 320 bytes);
- flags any status value outside the 0–8 enum as `Unknown(n)` with a warning marker instead of pretending
  it is a valid state;
- pins the four selectors (`nextTaskId()`, `getTask(uint256)`, `VERSION()`, `totalEscrowed()`) so there is
  no ABI library dependency at runtime.

`test/decode.test.mjs` locks this in: the fixture is a **real `eth_call` response** from Base mainnet, and one
test asserts that reading it with the 10-word layout produces `Unknown(50)` — i.e. the regression is caught
rather than displayed.

## Verification

Offline suite (no network, uses the captured mainnet fixture):

```bash
node --test examples/task-board/test/decode.test.mjs
```

Live check against the deployed contract (this is the "manual check" from the acceptance criteria, automated):

```bash
node examples/task-board/scripts/check-live.mjs
```

Output at the time of writing (2026-12-13, block ≈ 69,824,220):

```
contract  0x6a156bb17046cb941b79ac7691b242163f98a472
version   SICEscrow-0.3.0
escrowed  0 USDC
nextTask  5

  id  status     amount        deadline (UTC)        open?
    1  Accepted            0  2026-12-04T08:48:32Z  —
    2  Accepted            0  2026-12-19T15:33:28Z  —
    3  Accepted            0  2026-12-19T15:33:28Z  —
    4  Accepted            0  2026-12-19T15:33:28Z  —

OK: 4 task(s) decoded with a known status.
```

All four existing tasks are closed and paid, which is why the board currently shows no open work — the page
is still doing real reads, not an empty mock.

## Limits

- Read-only. There is no wallet connection and no transaction is ever sent.
- One page shows at most 400 tasks per load; `nextTaskId()` is shown so the cap is never silent.
- Values are read at the latest block only; there is no historical replay. Public RPC caching can make a
  very recent change appear a few seconds late — hit **Reload**.

## License

MIT, same as the repository.
