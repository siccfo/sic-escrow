#!/usr/bin/env node
// Live read-only smoke test against SICEscrow v0.3.0 on Base mainnet (zero dependencies).
import assert from "node:assert/strict";
import {
  DEFAULT_CONTRACT,
  DEFAULT_RPCS,
  MULTICALL3,
  SELECTORS,
  decodeAggregate3,
  decodeString,
  decodeTask,
  decodeUint256,
  encodeAggregate3,
  encodeGetTask,
  formatUsdc,
  formatUtc,
} from "./sic-abi.js";

async function rpcCall(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(res.status, 200, `RPC HTTP ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

async function main() {
  let rpc = process.env.BASE_RPC_URL || DEFAULT_RPCS[0];
  let blockHex;
  for (const cand of [rpc, ...DEFAULT_RPCS]) {
    try {
      blockHex = await rpcCall(cand, { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });
      rpc = cand;
      break;
    } catch {}
  }
  assert.ok(blockHex, "Could not reach any Base mainnet public RPC");
  const blockNum = Number(BigInt(blockHex));

  // 1. Metadata batch via Multicall3
  const metaData = encodeAggregate3([
    { target: DEFAULT_CONTRACT, allowFailure: false, callData: SELECTORS.VERSION },
    { target: DEFAULT_CONTRACT, allowFailure: false, callData: SELECTORS.nextTaskId },
    { target: DEFAULT_CONTRACT, allowFailure: false, callData: SELECTORS.totalEscrowed },
    { target: DEFAULT_CONTRACT, allowFailure: false, callData: SELECTORS.feeBps },
  ]);
  const metaRaw = await rpcCall(rpc, {
    jsonrpc: "2.0",
    id: 2,
    method: "eth_call",
    params: [{ to: MULTICALL3, data: metaData }, blockHex],
  });
  const meta = decodeAggregate3(metaRaw);
  const version = decodeString(meta[0].returnData);
  const nextTaskId = Number(decodeUint256(meta[1].returnData));
  const totalEscrowed = decodeUint256(meta[2].returnData);
  const feeBps = Number(decodeUint256(meta[3].returnData));

  assert.equal(version, "SICEscrow-0.3.0");
  assert.ok(nextTaskId >= 5, `Expected nextTaskId >= 5, got ${nextTaskId}`);
  console.log(`OK | RPC=${rpc} | Block=${blockNum} | Version=${version} | nextTaskId=${nextTaskId} | totalEscrowed=${formatUsdc(totalEscrowed)} USDC | feeBps=${feeBps}`);

  // 2. Fetch tasks 1..(nextTaskId-1) in a single Multicall3 eth_call
  const calls = [];
  for (let id = 1; id < nextTaskId; id++) {
    calls.push({ target: DEFAULT_CONTRACT, allowFailure: false, callData: encodeGetTask(id) });
  }
  const tasksRaw = await rpcCall(rpc, {
    jsonrpc: "2.0",
    id: 3,
    method: "eth_call",
    params: [{ to: MULTICALL3, data: encodeAggregate3(calls) }, blockHex],
  });
  const decoded = decodeAggregate3(tasksRaw).map((r, i) => decodeTask(i + 1, r.returnData));
  assert.equal(decoded.length, nextTaskId - 1);

  for (const t of decoded) {
    assert.ok(t.poster.startsWith("0x") && t.poster.length === 42);
    assert.ok(t.specHash.startsWith("0x") && t.specHash.length === 66);
    console.log(`  Task #${t.id} | ${t.status.padEnd(9)} | ${formatUsdc(t.amountRaw)} USDC | deadline=${formatUtc(t.deadline)} | poster=${t.poster.slice(0, 10)}… | worker=${t.worker.slice(0, 10)}…`);
  }
  console.log(`ALL CHECKS PASSED (${decoded.length} live Base mainnet tasks decoded via Multicall3).`);
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
