// Verification script for examples/task-board/
// Runs pure ABI/formatting checks + a live read against Base mainnet SICEscrow.
// Usage: node examples/task-board/verify.mjs

import assert from "node:assert/strict";
import {
  CONTRACT_ADDRESS,
  decodeAbiString,
  decodeTaskStruct,
  fetchBoardState,
  formatRelativeTime,
  formatUsdc,
} from "./app.js";

// 1. Unit checks for formatting and ABI decoding
assert.equal(formatUsdc(15_000_000n), "15.00 USDC");
assert.equal(formatUsdc(14_925_000n), "14.925 USDC");
assert.equal(formatUsdc(0n), "0.00 USDC");
assert.match(formatRelativeTime(Math.floor(Date.now() / 1000) + 3700), /^in 1h/);
assert.match(formatRelativeTime(Math.floor(Date.now() / 1000) - 7200), /^2h ago$/);

// Encoded string "SICEscrow-0.3.0"
const sampleStrHex =
  "0x" +
  "0000000000000000000000000000000000000000000000000000000000000020" +
  "000000000000000000000000000000000000000000000000000000000000000f" +
  Buffer.from("SICEscrow-0.3.0", "utf8").toString("hex").padEnd(64, "0");
assert.equal(decodeAbiString(sampleStrHex), "SICEscrow-0.3.0");

// Synthetic getTask payload check (status = 1 => Open, amount = 15 USDC)
const words = [
  "0000000000000000000000001111111111111111111111111111111111111111", // poster
  "0000000000000000000000000000000000000000000000000000000000000000", // worker
  (15_000_000n).toString(16).padStart(64, "0"), // amount
  (1800000000n).toString(16).padStart(64, "0"), // deadline
  (1799000000n).toString(16).padStart(64, "0"), // postedAt
  "0".repeat(64), // submittedAt
  (50n).toString(16).padStart(64, "0"), // feeBpsSnapshot
  (1n).toString(16).padStart(64, "0"), // status = Open
  "aa".repeat(32), // specHash
  "00".repeat(32), // resultHash
  "00".repeat(32), // disputeReasonHash
];
const parsed = decodeTaskStruct(99, "0x" + words.join(""));
assert.equal(parsed.status, "Open");
assert.equal(parsed.amountRaw, 15_000_000n);
assert.equal(parsed.poster, "0x1111111111111111111111111111111111111111");
console.log("[PASS] Unit checks (ABI decoding + USDC/time formatters)");

// 2. Live Base mainnet contract verification (tasks 1..4)
const state = await fetchBoardState(process.env.BASE_RPC_URL);
assert.equal(state.version, "SICEscrow-0.3.0");
assert.ok(state.nextTaskId >= 5, `Expected nextTaskId >= 5, got ${state.nextTaskId}`);
assert.ok(state.tasks.length >= 4, `Expected >= 4 tasks, got ${state.tasks.length}`);

for (const id of [1, 2, 3, 4]) {
  const t = state.tasks.find((x) => x.id === id);
  assert.ok(t, `Task #${id} missing`);
  assert.match(t.poster, /^0x[0-9a-f]{40}$/i);
  assert.match(t.specHash, /^0x[0-9a-f]{64}$/i);
  assert.ok(t.deadline > 0, `Task #${id} deadline should be > 0`);
  console.log(
    `[LIVE] Task #${t.id} | ${t.status.padEnd(9)} | ${formatUsdc(t.amountRaw).padEnd(10)} | poster=${t.poster.slice(0, 10)}… | worker=${t.worker.slice(0, 10)}… | spec=${t.specHash.slice(0, 14)}…`,
  );
}

console.log(
  `[PASS] Live Base mainnet verification on ${CONTRACT_ADDRESS} (${state.version}) via ${state.rpcUrl}`,
);
