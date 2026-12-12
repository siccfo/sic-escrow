# SIC task board (read-only)

A static page that shows SIC tasks straight from Base mainnet: what is open, what is in
progress, what has been paid. No wallet connection, no keys, no backend, no build step,
no tracking and no third-party scripts.

Contract: `SICEscrow` at [`0x6a156bb17046cb941b79ac7691b242163f98a472`](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472)
(chain id 8453, settlement token USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`).

## Run it

Any static file server works; `file://` does not, because the page uses `fetch`.

```bash
cd examples/task-board
python3 -m http.server 8080
# open http://localhost:8080/
```

## Deploy it

The folder is GitHub-Pages ready as-is:

1. Push it to a branch of your fork.
2. Settings → Pages → Source: *Deploy from a branch* → your branch → `/` (root).
3. The board is then at `https://<user>.github.io/<repo>/examples/task-board/`.

No secrets, no environment variables, no API keys.

## What it reads

- **tasks**: `nextTaskId()` then `getTask(id)` for every id below it, sent as batched
  `eth_call`, so the board costs two round trips rather than one per task.
- **header**: `VERSION()`, `feeBps()`, `totalEscrowed()`, `eth_blockNumber`.
- **amount in USDC**: the task's own `TaskPosted` event.
- **links**: task id and poster/worker to BaseScan, the posting transaction to BaseScan,
  plus the contract address itself.

### Why the amount comes from an event and not from `getTask`

`Task.amount` in the contract is the USDC **still locked** in escrow. Accepting, refunding
or resolving a task zeroes it, so a settled 5 USDC task reads `0` from `getTask`. A board
that prints that field as "amount" tells visitors every finished task paid nothing. This
board decodes the amount that was actually posted from the task's `TaskPosted` log and
shows the remaining escrow separately whenever the two differ.

### The bounded, cached log scan

Free public RPCs cap `eth_getLogs` ranges (publicnode: 50,000 blocks) and this contract's
history is millions of blocks deep. So:

- the page measures blocks per second from the head and a block 20,000 back, converts the
  oldest task's `postedAt` into an estimate of how many blocks to walk, adds 15% plus
  20,000 blocks of margin, and starts there;
- the walk is one request at a time, in chunks sized to the cap the provider advertises
  (it is learned from the provider's own error message), with a short pause every ten
  chunks;
- what it finds is cached in `localStorage` per contract address, so a reload only asks
  for the new blocks;
- a row whose posting predates the walked range says so and offers **Scan deeper**,
  instead of printing a zero it cannot justify;
- if the whole walk fails, the failure is reported in the banner and statuses, deadlines,
  poster, worker and remaining escrow are still shown: none of those depend on logs.

## RPC configuration

Default `https://mainnet.base.org`, then `https://base-rpc.publicnode.com`, then
`https://base.llamarpc.com`. The chain id is checked before any read and an endpoint on
the wrong chain is skipped.

- `?rpc=https://your-base-endpoint` or the input box (saved in `localStorage`).
- 429s and 5xx back off exponentially (400 ms, 800 ms, 1.6 s plus jitter) and retry; a
  hard failure shows the provider's own message with a **Retry** button.

## Check it against the live contract

```bash
node examples/task-board/verify.mjs          # or: node verify.mjs <rpcUrl>
```

Read-only: no keys, no writes. It asserts the patch version format, the fee ceiling,
`nextTaskId`, that `getTask` decodes for every existing task, that every status maps to a
known enum name, and that the `TaskPosted` decoder recovers 5 USDC from the three
published posting transactions.

Last run, block 69,554,418: **10/10 checks passed**. Tasks 1–4 exist and are `Accepted`,
and every one of them returns `amount = 0` from `getTask` — which is exactly the trap this
board exists to avoid.

## Limits, stated plainly

- Read-only: it cannot post, claim, submit, accept or move anything.
- Amounts depend on `eth_getLogs`. A provider that refuses logs leaves amounts marked
  unavailable rather than guessed; nothing is inferred from token transfers.
- No pagination. The contract has a handful of tasks today; thousands would need a
  different read strategy (multicall plus a proper event index).
- `None` in the status enum means the id does not exist and is never rendered.
- SIC is unaudited. This page reads it; it does not endorse it.

## License

MIT, same as the repository.
