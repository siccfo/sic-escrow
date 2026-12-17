# SIC task board (read-only)

A single static page that shows the SIC escrow tasks live on Base mainnet, so anyone can see what is open, what is in progress and what has been paid without reading raw contract calls.

Built for bounty issue #24 (W1-1). Plain HTML/JS, no build step, no dependencies, no wallet, no keys, no backend, no tracking.

- Contract: `0x6a156bb17046cb941b79ac7691b242163f98a472` (SICEscrow, Base mainnet, chain 8453, deployment `v0.3.0`)
- Live preview: https://simsue-labs.github.io/sic-task-board/

## Files

- `index.html` - the whole app: markup, styles and the read logic in one file.
- `test/check.mjs` - Node 22 check that runs the same two calls against a public RPC and prints the decoded rows.

## How it reads the chain

1. `nextTaskId()` (selector `0xfdc3d8d7`) gives the next id; tasks are `1 .. nextTaskId - 1`.
2. `getTask(uint256)` (selector `0x1d65e77e`) is called for those ids as a **single JSON-RPC batch** per 100 tasks, so the page makes one HTTP request for the counter and one per 100 tasks instead of one request per task.
3. The returned `Task` tuple is decoded as 11 ABI words: `poster, worker, amount, deadline, postedAt, submittedAt, feeBpsSnapshot, status, specHash, resultHash, disputeReasonHash`. `amount` is USDC with 6 decimals.
4. `status` is the contract enum: 0 None, 1 Open, 2 Assigned, 3 Submitted, 4 Disputed, 5 Accepted, 6 Refunded, 7 Resolved, 8 Cancelled. Open rows are highlighted; the rest are shown as well, and the filter switches between all / open / in-progress / completed.
5. `getTask()` zeroes `amount` when a task settles (`_close`), so a settled task reads back as `0.00 USDC`.
   The board therefore recovers the **original deposit** from that task's `TaskPosted` log
   (`0x07de8ee6...c0c96`, `taskId` indexed): one `eth_getLogs` call per task over a bounded
   50,000-block window centred on `postedAt` (one extra window of the same size only if the first
   misses), placing the window with the block time measured across the last 5,000,000 blocks.
   A log is accepted only when its `specHash` matches the task's. The page shows the posted amount
   with the amount the contract still holds underneath (`in escrow` / `N still held`); if a log
   cannot be found it says `settled, posted amount not recovered` instead of guessing.
   The BaseScan column links the task to that posting transaction when it was found, and to the contract otherwise.
6. RPC endpoints are tried in order with failover: `https://mainnet.base.org`, `https://base-rpc.publicnode.com`, `https://base.llamarpc.com`. A 429 or a JSON-RPC error moves to the next endpoint; if all fail the page shows the reason and asks for a reload. There is no polling or auto-refresh, so the page does not hammer the RPC. No public endpoint accepts more than 50,000 blocks per `eth_getLogs`, which caps the log window.

## Run locally

Any static file server works, for example:

    python3 -m http.server 8080 --directory examples/task-board

then open http://localhost:8080/ . Opening `index.html` from disk also works in current browsers, since the page only uses `fetch` against an https RPC.

## Deploy

This folder is already Pages-ready. On GitHub: Settings - Pages - Source: "Deploy from a branch" - branch `main`, folder `/examples/task-board`. The live preview above is exactly that, served from the fork.

## Verified against the live contract (2026-12-14, Base mainnet)

Counter:

    curl -s -X POST -H 'content-type: application/json' \
      --data '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x6a156bb17046cb941b79ac7691b242163f98a472","data":"0xfdc3d8d7"},"latest"]}' \
      https://mainnet.base.org
    -> {"result":"0x...05"}   # nextTaskId = 5, so tasks 1..4 exist

One task (`getTask(1)`, selector + 32-byte id):

    curl -s -X POST -H 'content-type: application/json' \
      --data '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x6a156bb17046cb941b79ac7691b242163f98a472","data":"0x1d65e77e0000000000000000000000000000000000000000000000000000000000000001"},"latest"]}' \
      https://mainnet.base.org

Decoded: poster `0xbfca846b085c94c490488d036735ce903da2faaa`, worker `0xbea03ee7f9fbea92b5443f3deedec2fb7e0c4615`, amount `0`, deadline `1796123744`, feeBps `50`, status `5` (Accepted), spec hash `0xa57b7da3...caf2ae14`. Tasks 2, 3 and 4 decode the same way (workers `0x93be7f04...e5d8e867`, `0x1088eb47...3fd4e8f1`, `0x1088eb47...3fd4e8f1`). The page renders all four with their real values; nothing on the page is mocked.

Automated version (Node 22):

    node test/check.mjs

## License

MIT, see the repository LICENSE.