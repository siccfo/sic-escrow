# SIC task ledger

A read-only Base mainnet viewer for SICEscrow v0.3.0. No wallet, credentials, libraries, build or telemetry. MIT licensed.

## Run and publish

Open index.html in a browser, or run `python3 -m http.server 8080 --bind 127.0.0.1` here and visit http://127.0.0.1:8080/. For GitHub Pages, publish the contents of this folder as a static Pages artifact, or select the branch root in a fork and visit /sic-escrow/examples/task-board/ under that fork's Pages origin.

## How it works

Each refresh verifies chain ID 8453 and the contract version, then reads nextTaskId and getTask at one block, 20 tasks per batch. No polling. Select a status locally. The HTTPS RPC override lasts until reload. On failure the board tries mainnet.base.org and base-rpc.publicnode.com. These public providers can see your IP and the public queries.

The large figure is the posted amount, not the worker's net payout. After settlement the contract clears the stored amount. The board estimates the posting block from recent block cadence and checks a narrow window for TaskPosted matching contract, ID and spec hash. Historical log requests may fall back to PublicNode. A cadence change, pruning or rate limiting can leave the original amount unavailable. Task links go to the posting transaction when recovered, otherwise to the contract reader. Relative deadlines reflect the last render. Open is the contract status, not a guarantee the job can be claimed.

## Manual smoke check

1. Compare IDs 1–4 to getTask on [BaseScan](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472#readContract). At block 69874326 all four were Accepted, with 0 USDC remaining. Posting logs showed 1, 5, 5 and 5 USDC respectively. Follow each transaction link to verify the event.
2. Filter to Accepted, then Open, then All statuses. The filter must not make network calls. Verify long hashes wrap at 360 CSS pixels.
3. Block mainnet.base.org in browser developer tools and refresh. Confirm the fallback notice. Block both providers and refresh. Check the stale-data warning and confirm the existing cards remain.
