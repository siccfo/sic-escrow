#!/usr/bin/env -S npx tsx
/**
 * SIC agent demo — two agents run the full escrow lifecycle end to end.
 *
 *   post + assign (poster, atomic) -> submit (worker) -> accept (poster, pays worker)
 *
 * Safety:
 *  - dry-run by default; nothing is sent unless --execute (or SIC_DEMO_EXECUTE=true)
 *  - keys come from the environment (SIC_POSTER_PRIVATE_KEY / SIC_WORKER_PRIVATE_KEY) and are never printed
 *  - standard Anvil dev keys are only accepted when the chain id is 31337 or 1337
 *  - Base mainnet is refused unless SIC_MAINNET=true is explicitly set
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, getAddress, http, parseUnits, type Address } from "viem";
import { createSicClient, type SicClient } from "../../sdk/src/client.ts";

const EXECUTE = process.argv.includes("--execute") || process.env.SIC_DEMO_EXECUTE === "true";
const MAINNET = process.env.SIC_MAINNET === "true" || process.env.SIC_MAINNET === "1";
const SPEC =
  "Write a two-sentence status report on the SIC escrow: what it locks, when the worker is paid, and the fee.";
const RESULT =
  "SIC locks USDC in an escrow contract until the poster accepts the result or the review window ends. On acceptance the worker is paid the task amount minus a 0.50% protocol fee.";

function repoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
}

const ANVIL_DEV_KEYS: Record<string, string> = {
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906": "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", // poster
  "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65": "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", // worker
};

type BroadcastTx = { transactionType?: string; contractName?: string; contractAddress?: string | null };

function readLocalDeploy(root: string): { usdc: Address; escrow: Address } {
  const candidates = [
    path.join(root, "broadcast/DeployLocal.s.sol/31337/run-latest.json"),
    path.join(root, "broadcast/DeployLocal.s.sol/1337/run-latest.json"),
  ];
  const file = candidates.find((c) => existsSync(c));
  if (!file) throw new Error(`No local deploy found. Looked for:\n${candidates.join("\n")}\nRun ./script/demo.sh or: forge script script/DeployLocal.s.sol --rpc-url $RPC --broadcast`);
  const json = JSON.parse(readFileSync(file, "utf8")) as { transactions?: BroadcastTx[] };
  const creates = (json.transactions ?? []).filter((tx) => tx.transactionType === "CREATE");
  const usdc = creates.find((tx) => tx.contractName === "MockUSDC")?.contractAddress;
  const escrow = creates.find((tx) => tx.contractName === "SICEscrow")?.contractAddress;
  if (!usdc || !escrow) throw new Error(`Deploy file ${file} is missing MockUSDC or SICEscrow.`);
  return { usdc: getAddress(usdc), escrow: getAddress(escrow) };
}

function envAddress(name: string): Address | undefined {
  const v = process.env[name]?.trim();
  if (!v) return undefined;
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${name} is not a valid 0x address.`);
  return getAddress(v);
}

async function main(): Promise<void> {
  const rpcUrl = process.env.SIC_RPC_URL ?? "http://127.0.0.1:18545";
  const probe = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await probe.getChainId();
  const isLocal = chainId === 31337 || chainId === 1337;
  if (!isLocal && !MAINNET) {
    throw new Error(`Chain ${chainId} is not local Anvil. Set SIC_MAINNET=true only for an intentional Base mainnet round trip.`);
  }
  console.log(`SIC agent demo (${EXECUTE ? "EXECUTE" : "DRY RUN"})`);
  console.log(`Chain ${chainId}${isLocal ? " (anvil)" : MAINNET ? " (Base mainnet)" : ""}`);

  // Keys: explicit env first, otherwise local Anvil defaults (only accepted on local chain).
  const posterKey = process.env.SIC_POSTER_PRIVATE_KEY ?? (isLocal ? ANVIL_DEV_KEYS["0x90F79bf6EB2c4f870365E785982E1f101E93b906"] : undefined);
  const workerKey = process.env.SIC_WORKER_PRIVATE_KEY ?? (isLocal ? ANVIL_DEV_KEYS["0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"] : undefined);
  if (!posterKey || !workerKey) {
    throw new Error("Set SIC_POSTER_PRIVATE_KEY and SIC_WORKER_PRIVATE_KEY (two distinct keys: poster and worker).");
  }

  // Contract addresses: env overrides, else local deploy output.
  let usdc: Address;
  let escrow: Address;
  if (process.env.SIC_USDC_ADDRESS && process.env.SIC_ESCROW_ADDRESS) {
    usdc = envAddress("SIC_USDC_ADDRESS")!;
    escrow = envAddress("SIC_ESCROW_ADDRESS")!;
  } else if (isLocal) {
    ({ usdc, escrow } = readLocalDeploy(repoRoot()));
  } else {
    throw new Error("Set SIC_USDC_ADDRESS and SIC_ESCROW_ADDRESS for non-local runs.");
  }

  const poster = await createSicClient({ rpcUrl, usdc, escrow, privateKey: posterKey });
  const worker = await createSicClient({ rpcUrl, usdc, escrow, privateKey: workerKey });
  if (getAddress(poster.account) === getAddress(worker.account)) {
    throw new Error("Poster and worker must be two distinct keys.");
  }

  const decimals = await poster.decimals();
  const symbol = await poster.symbol();
  const config = await poster.readConfig();
  const amount = parseUnits(isLocal ? "1" : "0.01", decimals); // <= 1 USDC round trip on mainnet
  const quote = await poster.quoteFee(amount);

  console.log(`Escrow ${escrow}`);
  console.log(`USDC   ${usdc} (${symbol}, ${decimals} decimals)`);
  console.log(`Poster ${poster.account}`);
  console.log(`Worker ${worker.account}`);
  console.log(`Amount ${(Number(amount) / 10 ** decimals).toFixed(6)} ${symbol}, fee ${config.feeBps} bps, worker net ${(Number(quote.workerNet) / 10 ** decimals).toFixed(6)} ${symbol}`);

  if (!EXECUTE) {
    console.log("DRY RUN: would post, assign, submit, and accept the task. Pass --execute to send transactions.");
    return;
  }

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 86_400);

  console.log("\n1. Poster posts the task and assigns it to the worker (postAndAssign, atomic)");
  const posted = await poster.postAndAssign(amount, deadline, SPEC, worker.account);
  console.log(`   taskId ${posted.taskId}  tx ${posted.hash}`);
  let task = await poster.readTask(posted.taskId);
  console.log(`   status ${task.statusName}`);

  console.log("\n2. Worker proves ownership of the assignment (claim is a no-op on an assigned task) and submits");
  const submitted = await worker.submitResult(posted.taskId, RESULT);
  console.log(`   tx ${submitted.hash}`);
  task = await poster.readTask(posted.taskId);
  console.log(`   status ${task.statusName}`);

  console.log("\n3. Poster accepts; the worker is paid the amount minus the protocol fee");
  const accepted = await poster.acceptTask(posted.taskId);
  console.log(`   tx ${accepted.hash}`);
  task = await poster.readTask(posted.taskId);
  console.log(`   status ${task.statusName}`);

  const taskEnd = await poster.readTask(posted.taskId);
  const workerBal = await poster.balanceOf(worker.account);
  const escrowBal = await poster.balanceOf(escrow);
  console.log("\nResult");
  console.log(`  task ${taskEnd.id} status ${taskEnd.statusName}, fee snapshot ${taskEnd.feeBpsSnapshot} bps`);
  console.log(`  worker balance ${(Number(workerBal) / 10 ** decimals).toFixed(6)} ${symbol}`);
  console.log(`  escrow balance ${(Number(escrowBal) / 10 ** decimals).toFixed(6)} ${symbol}`);
  if (taskEnd.statusName !== "Accepted") throw new Error(`unexpected final status ${taskEnd.statusName}`);
  console.log("\nSIC agent demo passed.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
