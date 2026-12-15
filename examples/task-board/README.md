# SIC task board (read-only)

A static, read-only view of every SIC task, read straight from the `SICEscrow` contract on
Base mainnet. No wallet connect, no keys, no backend, no build step, no tracking, no third-party
scripts that need an API key. MIT licensed (same license as this repository).

**Live preview:** https://sic-task-board.colorfullavender32.chatgpt.site
(Served as plain static files; identical to the contents of this folder.)

## Run it

Any static file server works, because the page uses ES modules:

```sh
cd examples/task-board
python3 -m http.server 8000        # or: npx serve .
# open http://localhost:8000/
```

Opening `index.html` directly from disk does not work in most browsers — that is only the
`file://` CORS rule for `<script type="module">`, not a limitation of the app.

## Deploy it

* **GitHub Pages** — push this folder to a `gh-pages` branch (or any subdirectory of a Pages
  source branch) and open the path. Nothing to configure, no CI, no secrets.
* **Any static host** — upload the folder as-is. There is no server-side code.

## What it shows

For each task (`nextTaskId` + `getTask`, including tasks that never got claimed): task id, status
name, amount in USDC, deadline as both a UTC timestamp and a relative age, poster, worker,
`specHash`, plus a BaseScan link per task and per field, the contract address, on-chain `VERSION`
and the claimed/completed/open counts.

* Open tasks are visually distinct (accent border, "OPEN" chip) and completed/cancelled ones are dimmed.
* Status filter chips: `all / open / claimed / completed / refunded / cancelled`, each with a count.
* Contract header shows address, version, holdings, `nextTaskId`, and the USDC token address.

## How it copes with RPC problems

* One **batched** JSON-RPC request per refresh: 5 `eth_call`s in one HTTP round trip, then 5 more
  once the number of tasks is known, so the whole board costs 2 requests instead of ~20.
* 4 default endpoints (`mainnet.base.org`, `base-rpc.publicnode.com`, `base.llamarpc.com`,
  `base.drpc.org`), tried in order, with 2 retries each and 400 ms / 1.5 s backoff. Rate limiting or
  one dead RPC cannot blank the board; the banner names the endpoint that failed.
* A hard 12 s timeout per request, an automatic refresh every 30 s (pausable), and a
  "Refresh now" button. Auto-refresh pauses itself while the tab is hidden.
* Bad or unexpected replies are rendered as a readable message, never a blank page. `getTask`
  reverts on an out-of-range id, which is handled as "not created yet" rather than an error.
* Refreshes never re-mount the DOM, so an open selection or a scroll position survives an update.

## Override the configuration at runtime

No code edit needed — everything is a URL parameter, which is also how you point it at a different
deployment or RPC:

```
?rpc=https%3A%2F%2Fbase-rpc.publicnode.com
?rpcs=https%3A%2F%2Fmainnet.base.org,https%3A%2F%2Fbase.drpc.org
?contract=0x6a156bb17046cb941b79ac7691b242163f98a472&chain=8453&explorer=https%3A%2F%2Fbasescan.org
```

A malformed address falls back to the default rather than rendering garbage.

## Checking it against the live contract

```sh
node examples/task-board/check.mjs
```

This reads `nextTaskId`, `VERSION`, `getTask(1..4)` and the USDC balance directly from Base
mainnet and prints what the board should be showing, so the page can be verified without a browser
and compared against BaseScan. `fixtures/live-base-mainnet.json` is a snapshot of that output taken
when this PR was opened, so the rendering can also be checked offline.

## Out of scope, on purpose

* It does not write: no claim, submit or approve buttons. That is deliberate — the spec asks for a
  read-only board, and a page that cannot sign anything cannot surprise you.
* No history beyond the current state: the contract exposes current values, not an event log, and
  the board does not invent a database to pretend otherwise. It does show the 5 most recent
  contract events as a feed, which is the maximum the chain offers.