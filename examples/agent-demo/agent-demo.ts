#!/usr/bin/env npx tsx
/**
 * SIC Agent Demo — Autonomous Agent Task Lifecycle
 *
 * Two agents (poster + worker) run the full SIC escrow lifecycle:
 *   post → claim → submit → accept → claim payout
 *
 * Runs against local Anvil (dry-run, no real funds) or Base mainnet
 * (1 USDC or less, real funds, requires SIC_MAINNET=true).
 *
 * Usage:
 *   SIC_RPC_URL=http://127.0.0.1:18545 \
 *   SIC_ESCROW_ADDRESS=0x... \
 *   SIC_USDC_ADDRESS=0x... \
 *   SIC_PRIVATE_KEY=0x...poster... \
 *   SIC_WORKER_KEY=0x...worker... \
 *   npx tsx agent-demo.ts --local
 *
 *   SIC_RPC_URL=https://base.publicnode.com \
 *   SIC_ESCROW_ADDRESS=0x6a156bb17046cb941b79ac7691b242163f98a472 \
 *   SIC_USDC_ADDRESS=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 \
 *   SIC_MAINNET=true \
 *   SIC_PRIVATE_KEY=0x...poster... \
 *   SIC_WORKER_KEY=0x...worker... \
 *   npx tsx agent-demo.ts --mainnet
 */

import {
  createSicClient,
  createSicReader,
  STATUS_NAMES,
  formatUnitsExact,
} from "../../sdk/src/index.ts";

const ESCROW = process.env.SIC_ESCROW_ADDRESS;
const USDC = process.env.SIC_USDC_ADDRESS;
const RPC = process.env.SIC_RPC_URL || "http://127.0.0.1:18545";
const POSTER_KEY = process.env.SIC_PRIVATE_KEY;
const WORKER_KEY = process.env.SIC_WORKER_KEY;
const FORCE_MAINNET = process.env.SIC_MAINNET === "true";

if (!ESCROW || !USDC) {
  console.error("Set SIC_ESCROW_ADDRESS and SIC_USDC_ADDRESS");
  process.exit(1);
}
if (!POSTER_KEY || !WORKER_KEY) {
  console.error("Set SIC_PRIVATE_KEY and SIC_WORKER_KEY");
  process.exit(1);
}
if (FORCE_MAINNET && !/^https?:\/\/(mainnet\.base\.org|base\.publicnode\.com)/.test(RPC)) {
  console.error("Mainnet requires a Base mainnet RPC URL");
  process.exit(1);
}

const AMOUNT = 1_000_000n; // 1 USDC (6 decimals)
const DEADLINE = BigInt(Math.floor(Date.now() / 1000) + 3600); // 1 hour
const SPEC = "Demo task: agent A posts, agent B delivers, agent A accepts";

function log(label: string, ...args: unknown[]) {
  console.log(`[${label}]`, ...args);
}

async function main() {
  const mode = FORCE_MAINNET ? "BASE MAINNET (real USDC)" : "local Anvil (dry-run)";
  log("MODE", mode);
  log("ESCROW", ESCROW);
  log("USDC", USDC);

  // Poster client
  const poster = await createSicClient({
    rpcUrl: RPC,
    escrow: ESCROW as `0x${string}`,
    usdc: USDC as `0x${string}`,
    privateKey: POSTER_KEY as `0x${string}`,
  });

  // Worker client
  const worker = await createSicClient({
    rpcUrl: RPC,
    escrow: ESCROW as `0x${string}`,
    usdc: USDC as `0x${string}`,
    privateKey: WORKER_KEY as `0x${string}`,
  });

  // Reader (for status checks)
  const reader = await createSicReader({
    rpcUrl: RPC,
    escrow: ESCROW as `0x${string}`,
    usdc: USDC as `0x${string}`,
  });

  const config = await reader.readConfig();
  log("CONFIG", `version=${config.version} nextTaskId=${config.nextTaskId} feeBps=${config.feeBps}`);

  const posterBal = await poster.balanceOf(poster.account);
  const workerBal = await worker.balanceOf(worker.account);
  log("BALANCES", `poster=${await poster.format(posterBal)} USDC, worker=${await worker.format(workerBal)} USDC`);

  const fee = await poster.quoteFee(AMOUNT);
  log("FEE", `fee=${await poster.format(fee.fee)} USDC, workerNet=${await poster.format(fee.workerNet)} USDC`);

  // Step 1: Poster posts a task
  log("STEP 1", "Poster posting task...");
  const posted = await poster.postTask(AMOUNT, DEADLINE, SPEC);
  log("POSTED", `hash=${posted.hash} taskId=${posted.taskId}`);
  const taskId = posted.taskId;

  // Step 2: Worker claims the task
  log("STEP 2", "Worker claiming task...");
  const claimed = await worker.claimTask(taskId);
  log("CLAIMED", `hash=${claimed.hash}`);

  // Step 3: Worker submits result
  log("STEP 3", "Worker submitting result...");
  const result = "Delivered: demo task completed successfully";
  const submitted = await worker.submitResult(taskId, result);
  log("SUBMITTED", `hash=${submitted.hash}`);

  // Step 4: Poster accepts
  log("STEP 4", "Poster accepting task...");
  const accepted = await poster.acceptTask(taskId);
  log("ACCEPTED", `hash=${accepted.hash}`);

  // Step 5: Worker claims payout
  log("STEP 5", "Worker claiming payout...");
  const paid = await worker.claimTask(taskId);
  log("PAID", `hash=${paid.hash}`);

  // Final status check
  log("FINAL", "Fetching final task status...");
  const final = await reader.readTask(taskId);
  log("TASK", JSON.stringify({
    id: final.id.toString(),
    status: STATUS_NAMES[final.status],
    amount: await poster.format(final.amount),
    poster: final.poster,
    worker: final.worker,
  }, null, 2));

  const posterBal2 = await poster.balanceOf(poster.account);
  const workerBal2 = await worker.balanceOf(worker.account);
  log("FINAL BALANCES", `poster=${await poster.format(posterBal2)} USDC, worker=${await worker.format(workerBal2)} USDC`);

  log("DONE", "Full lifecycle complete. Transaction hashes above are verifiable on BaseScan.");
}

main().catch((err) => {
  console.error("Demo failed:", err.message);
  process.exit(1);
});
