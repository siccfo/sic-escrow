// MIT License — Live Base mainnet & resilience verification suite for examples/task-board.
// Run: node examples/task-board/verify-live.mjs

import assert from "node:assert/strict";
import {
  DEFAULT_CONTRACT_ADDRESS,
  DEFAULT_RPC_ENDPOINTS,
  KNOWN_SPECS,
  SELECTORS,
  computeWorkerNet,
  fetchBoardState,
  formatUsdcExact,
  keccak256Utf8,
} from "./sic-rpc.js";

async function run() {
  console.log("=== 1. Unit checks: Keccak-256 selectors, BOUNTY.md hashes, exact USDC math ===");

  // Verify pure-JS Keccak-256 matches Solidity function selectors verbatim
  assert.equal(keccak256Utf8("VERSION()").slice(0, 10), SELECTORS.VERSION);
  assert.equal(keccak256Utf8("nextTaskId()").slice(0, 10), SELECTORS.nextTaskId);
  assert.equal(keccak256Utf8("getTask(uint256)").slice(0, 10), SELECTORS.getTask);
  assert.equal(keccak256Utf8("aggregate3((address,bool,bytes)[])").slice(0, 10), SELECTORS.aggregate3);

  // Verify all 3 BOUNTY.md spec strings hash to their published on-chain specHash
  for (const [expectedHash, meta] of Object.entries(KNOWN_SPECS)) {
    const computed = keccak256Utf8(meta.specText);
    assert.equal(computed, expectedHash, `specHash mismatch for ${meta.label}`);
  }
  console.log("  [OK] Pure-JS Keccak-256 matches all selectors and all 3 BOUNTY.md specHashes.");

  // Verify exact integer fee math (matching SICEscrow._applyBps floor rounding)
  assert.equal(formatUsdcExact(5_000_000n), "5.00");
  assert.equal(formatUsdcExact(14_925_000n, 6, 3), "14.925");
  const fiveUsdc = computeWorkerNet(5_000_000n, 50);
  assert.equal(fiveUsdc.fee, 25_000n);
  assert.equal(fiveUsdc.workerNet, 4_975_000n);
  const fifteenUsdc = computeWorkerNet(15_000_000n, 50);
  assert.equal(fifteenUsdc.fee, 75_000n);
  assert.equal(fifteenUsdc.workerNet, 14_925_000n);
  console.log("  [OK] Exact BigInt USDC formatting & fee math verified.");

  console.log("\n=== 2. Live Base mainnet Multicall3 read (0x6a156bb17046cb941b79ac7691b242163f98a472) ===");
  const live = await fetchBoardState({ rpcs: DEFAULT_RPC_ENDPOINTS });
  assert.equal(live.meta.contractAddress, DEFAULT_CONTRACT_ADDRESS.toLowerCase());
  assert.equal(live.meta.version, "SICEscrow-0.3.0");
  assert.ok(live.meta.nextTaskId >= 5, `Expected nextTaskId >= 5, got ${live.meta.nextTaskId}`);
  assert.equal(live.batchMode, "multicall3", `Expected multicall3, got ${live.batchMode}`);
  assert.ok(live.httpCalls <= 2, `Expected <= 2 RPC calls via Multicall3, got ${live.httpCalls}`);
  assert.ok(live.tasks.length >= 4, `Expected >= 4 tasks, got ${live.tasks.length}`);

  console.log(`  [OK] Connected via ${live.rpcUrl} in ${live.httpCalls} HTTP call(s) [${live.batchMode}]`);
  console.log(`  [OK] Version=${live.meta.version} | nextTaskId=${live.meta.nextTaskId} | feeBps=${live.meta.feeBps} | totalEscrowed=${formatUsdcExact(live.meta.totalEscrowed)} USDC`);

  for (const t of live.tasks) {
    assert.ok(/^0x[0-9a-f]{40}$/.test(t.poster), `Invalid poster on task #${t.id}`);
    assert.ok(/^0x[0-9a-f]{40}$/.test(t.worker), `Invalid worker on task #${t.id}`);
    assert.ok(/^0x[0-9a-f]{64}$/.test(t.specHash), `Invalid specHash on task #${t.id}`);
    assert.ok(t.deadline > 0, `Invalid deadline on task #${t.id}`);
    const knownTag = t.knownSpec ? ` | ${t.knownSpec.label}` : "";
    console.log(
      `    Task #${t.id}: status=${t.statusName} | escrow=${formatUsdcExact(t.amount)} USDC | deadline=${new Date(t.deadline * 1000).toISOString()} | worker=${t.worker.slice(0, 10)}…${knownTag}`,
    );
  }

  // Tasks 2, 3, 4 must match the three published BOUNTY.md spec hashes
  assert.ok(live.tasks.find((t) => t.id === 2)?.knownSpec?.label.includes("Bounty 1"));
  assert.ok(live.tasks.find((t) => t.id === 3)?.knownSpec?.label.includes("Bounty 2"));
  assert.ok(live.tasks.find((t) => t.id === 4)?.knownSpec?.label.includes("Bounty 3"));
  console.log("  [OK] Tasks 2, 3, and 4 matched BOUNTY.md specHashes.");

  console.log("\n=== 3. Resilience test: HTTP 429 rate-limit + primary RPC failover ===");
  let simulatedCalls = 0;
  const mockFailoverFetch = async (url, init) => {
    if (url === "https://broken.invalid/rpc") {
      simulatedCalls += 1;
      return {
        ok: false,
        status: 429,
        headers: { get: () => "0" },
        json: async () => ({ error: { message: "Too Many Requests" } }),
      };
    }
    return fetch(url, init);
  };
  const failover = await fetchBoardState({
    rpcs: ["https://broken.invalid/rpc", DEFAULT_RPC_ENDPOINTS[0]],
    fetchImpl: mockFailoverFetch,
    maxRetries: 1,
    baseDelayMs: 50,
  });
  assert.equal(simulatedCalls, 2, "Expected 1 initial call + 1 retry on HTTP 429");
  assert.equal(failover.failedRpcs.length, 1);
  assert.equal(failover.rpcUrl, DEFAULT_RPC_ENDPOINTS[0]);
  assert.equal(failover.tasks.length, live.tasks.length);
  console.log("  [OK] HTTP 429 retried cleanly and failed over to backup RPC.");

  console.log("\n=== 4. JSON-RPC batch fallback test (when Multicall3 is disabled) ===");
  const batchOnly = await fetchBoardState({
    rpcs: [DEFAULT_RPC_ENDPOINTS[0]],
    useMulticall: false,
  });
  assert.equal(batchOnly.batchMode, "jsonrpc-batch");
  assert.equal(batchOnly.tasks.length, live.tasks.length);
  assert.equal(batchOnly.tasks[0].specHash, live.tasks[0].specHash);
  console.log(`  [OK] JSON-RPC batch fallback decoded ${batchOnly.tasks.length} tasks in ${batchOnly.httpCalls} HTTP calls.`);

  console.log("\nALL CHECKS PASSED.");
}

run().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
