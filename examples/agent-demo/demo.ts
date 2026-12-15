/**
 * SIC two-agent lifecycle demo (Bounty W1-2, issue #25).
 *
 * Flow A  pay on acceptance:  post -> claim -> submit -> accept
 * Flow B  pay on silence:     postAndAssign -> submit -> review window elapses -> finalize
 *
 * Every step is checked against the chain, not against the call that made it: the task
 * status is re-read after each transaction, the settlement events are read back with
 * eth_getLogs, and every USDC unit is reconciled at the end.
 *
 * Safety
 *   - Dry run unless --write is passed.
 *   - Refuses Base mainnet (8453) unless SIC_MAINNET=true, and it refuses before any key signs.
 *   - Refuses to sign with the public development keys anywhere but local Anvil or Base Sepolia.
 *   - Never prints a private key; prints addresses only.
 *   - Nothing is inferred: an unexpected status or a one-unit drift throws.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertSupportedChain,
  createSicClient,
  type SicClient,
} from "../../sdk/src/client.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");

/** event topic0 = keccak256 of the event signature, so nothing here needs a compiler. */
export const TOPICS = {
  TaskPosted: "0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96", // TaskPosted(uint256,address,uint256,uint64,bytes32,uint16)
  TaskClaimed: "0x1d8996e29d44a50435d568c283ce2580e5706f87b19ff3d34f455c9d2a994620", // TaskClaimed(uint256,address)
  ResultSubmitted: "0x9bb2295443670abcb0f3088e52668e961eca6816b19f155f2fca528c4b2fe345", // ResultSubmitted(uint256,address,bytes32)
  TaskAccepted: "0x47d03e85dde0d36e332c724240e4535e12d93354a8b9d5dd8086d790405bcaeb", // TaskAccepted(uint256,address,uint256,uint256)
  TaskFinalized: "0xa872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70", // TaskFinalized(uint256,address,address,uint256,uint256)
} as const;

/**
 * Anvil accounts #0, #3 and #4 from the Foundry book. Published on every Anvil page,
 * worth nothing, and refused on any chain that is not local or Base Sepolia.
 * Override with SIC_POSTER_KEY / SIC_WORKER_KEY / SIC_BYSTANDER_KEY.
 */
export const DEV_KEYS = {
  bystander: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", // #0, pays gas and calls finalizeTask
  poster: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", // #3, holds the mock USDC
  worker: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", // #4, does the work
} as const;

const LOCAL_CHAINS = new Set([31337, 1337, 84532]);

export type DemoConfig = {
  rpcUrl: string;
  escrow: string;
  usdc: string;
  amount: bigint;
  posterKey: string;
  workerKey: string;
  bystanderKey: string;
  write: boolean;
  allowMainnet: boolean;
  usedDevKeys: boolean;
};

/** Plain JSON-RPC over fetch: no viem import in this folder, so the example needs no install of its own. */
async function rpc(url: string, method: string, params: unknown[] = []): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(`${method} failed: ${body.error.message}`);
  return body.result;
}

function isPrivateKey(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

/** Read the addresses written by script/DeployLocal.s.sol so one command is enough. */
function addressesFromBroadcast(root: string): { escrow: string; usdc: string } | null {
  for (const chain of ["31337", "1337"]) {
    const file = path.join(root, `broadcast/DeployLocal.s.sol/${chain}/run-latest.json`);
    if (!existsSync(file)) continue;
    const json = JSON.parse(readFileSync(file, "utf8")) as {
      transactions?: { transactionType?: string; contractName?: string; contractAddress?: string | null }[];
    };
    const created = (json.transactions ?? []).filter((tx) => tx.transactionType === "CREATE");
    const usdc = created.find((tx) => tx.contractName === "MockUSDC")?.contractAddress;
    const escrow = created.find((tx) => tx.contractName === "SICEscrow")?.contractAddress;
    if (usdc && escrow) return { usdc, escrow };
  }
  return null;
}

export function resolveConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv.slice(2)): DemoConfig {
  const rpcUrl = env.SIC_RPC_URL ?? "http://127.0.0.1:18545";
  const allowMainnet = /^(1|true|yes)$/.test((env.SIC_MAINNET ?? "").trim().toLowerCase());
  const posterKey = env.SIC_POSTER_KEY ?? DEV_KEYS.poster;
  const workerKey = env.SIC_WORKER_KEY ?? DEV_KEYS.worker;
  const bystanderKey = env.SIC_BYSTANDER_KEY ?? DEV_KEYS.bystander;
  const usedDevKeys = posterKey === DEV_KEYS.poster || workerKey === DEV_KEYS.worker || bystanderKey === DEV_KEYS.bystander;
  for (const [label, key] of [["SIC_POSTER_KEY", posterKey], ["SIC_WORKER_KEY", workerKey], ["SIC_BYSTANDER_KEY", bystanderKey]] as const) {
    if (!isPrivateKey(key)) throw new Error(`${label} must be a 0x-prefixed 32-byte hex key.`);
  }
  if (posterKey === workerKey) throw new Error("The poster and the worker must be two different keys.");
  const amountRaw = env.SIC_DEMO_AMOUNT ?? "20000";
  const amount = BigInt(amountRaw);
  if (amount <= 0n) throw new Error(`SIC_DEMO_AMOUNT must be a positive integer of base units, got ${amountRaw}.`);

  let { escrow, usdc } = { escrow: env.SIC_ESCROW, usdc: env.SIC_USDC };
  if (!escrow || !usdc) {
    const fromBroadcast = addressesFromBroadcast(ROOT);
    if (!fromBroadcast) {
      throw new Error(
        "No escrow address. Run the deploy step, or set SIC_ESCROW and SIC_USDC. Looked for broadcast/DeployLocal.s.sol/31337/run-latest.json.",
      );
    }
    escrow = escrow ?? fromBroadcast.escrow;
    usdc = usdc ?? fromBroadcast.usdc;
  }
  return { rpcUrl, escrow, usdc, amount, posterKey, workerKey, bystanderKey, write: argv.includes("--write"), allowMainnet, usedDevKeys };
}

/** Chain gate. Called before any transaction is signed. */
export function assertChainAllowed(chainId: number, cfg: { allowMainnet: boolean; usedDevKeys: boolean }): void {
  assertSupportedChain(chainId, cfg.allowMainnet);
  if (cfg.usedDevKeys && !LOCAL_CHAINS.has(chainId)) {
    throw new Error(
      `Chain ${chainId} is not local Anvil or Base Sepolia: pass your own SIC_POSTER_KEY/SIC_WORKER_KEY instead of the public development keys.`,
    );
  }
}

async function timeWarp(url: string, seconds: number): Promise<void> {
  await rpc(url, "anvil_increaseTime", [seconds]);
  await rpc(url, "anvil_mine", [1]);
}

async function eventTopics(url: string, address: string, fromBlockHex: string): Promise<string[]> {
  const logs = (await rpc(url, "eth_getLogs", [{ address, fromBlock: fromBlockHex, toBlock: "latest" }])) as { topics: string[] }[];
  return logs.map((log) => log.topics[0]);
}

function fmt(amount: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0");
  return `${whole}.${frac}`;
}

function step(label: string, note: string, hash: string): void {
  console.log(`   tx ${hash}\n   note ${note}  [${label}]`);
}

async function expectStatus(client: SicClient, taskId: bigint, want: string, stage: string): Promise<void> {
  const task = await client.readTask(taskId);
  if (task.statusName !== want) throw new Error(`${stage}: expected status ${want}, saw ${task.statusName}.`);
  console.log(`   status ${task.statusName}  (${stage})`);
}

async function main(): Promise<void> {
  const cfg = resolveConfig();
  const chainId = Number((await rpc(cfg.rpcUrl, "eth_chainId")) as string, 16);
  assertChainAllowed(chainId, cfg);

  const poster = await createSicClient({ rpcUrl: cfg.rpcUrl, escrow: cfg.escrow as `0x${string}`, usdc: cfg.usdc as `0x${string}`, privateKey: cfg.posterKey });
  const worker = await createSicClient({ rpcUrl: cfg.rpcUrl, escrow: cfg.escrow as `0x${string}`, usdc: cfg.usdc as `0x${string}`, privateKey: cfg.workerKey });
  const bystander = await createSicClient({ rpcUrl: cfg.rpcUrl, escrow: cfg.escrow as `0x${string}`, usdc: cfg.usdc as `0x${string}`, privateKey: cfg.bystanderKey });

  const config = await poster.readConfig();
  const decimals = await poster.decimals();
  const symbol = await poster.symbol();
  const fee = await poster.quoteFee(cfg.amount);
  const tasksBefore = await poster.listTasks();

  console.log("SIC two-agent demo");
  console.log(`  chain    ${chainId}${cfg.write ? "" : "  (dry run: reads only)"}`);
  console.log(`  escrow   ${poster.escrow}`);
  console.log(`  usdc     ${poster.usdc} (${symbol}, ${decimals} decimals)`);
  console.log(`  poster   ${poster.account}`);
  console.log(`  worker   ${worker.account}`);
  console.log(`  helper   ${bystander.account}  (pays gas, calls finalizeTask in flow B)`);
  console.log(`  treasury ${config.feeRecipient}`);
  console.log(`  version  ${config.version}`);
  console.log(`  escrow   has ${config.totalEscrowed > 0n ? "escrowed value" : "nothing escrowed"} right now`);
  console.log(`  fee      ${config.feeBps} bps, review window ${config.reviewWindow}s, task cap ${fmt(config.maxTaskAmount, decimals)} ${symbol}`);
  console.log(`  amount   ${fmt(cfg.amount, decimals)} ${symbol} -> worker ${fmt(fee.workerNet, decimals)}, treasury ${fmt(fee.fee, decimals)}`);

  const plan = [
    "A  postTask -> claimTask -> submitResult -> acceptTask                 (poster pays)",
    "B  postAndAssign -> submitResult -> window elapses -> finalizeTask      (anyone can finalise)",
  ];
  if (!cfg.write) {
    const tasksAfter = await poster.listTasks();
    if (tasksAfter.length !== tasksBefore.length) throw new Error("Dry run created a task; it must not write.");
    if ((await poster.allowanceOf(poster.account)) !== 0n) throw new Error("Dry run changed the allowance; it must not write.");
    console.log("\nPlan (nothing was signed):");
    for (const line of plan) console.log(`  ${line}`);
    console.log("\nDRY RUN PASSED - reads only, no key signed a transaction. Pass --write to settle on chain.");
    return;
  }

  const blockBefore = (await rpc(cfg.rpcUrl, "eth_blockNumber")) as string;
  const failures: string[] = [];
  const start = {
    poster: await poster.balanceOf(poster.account),
    worker: await poster.balanceOf(worker.account),
    treasury: await poster.balanceOf(config.feeRecipient),
    escrow: await poster.balanceOf(poster.escrow),
  };
  if (start.escrow !== 0n) throw new Error("This demo expects a fresh deployment with an empty escrow.");

  // ---------------------------------------------------------------- flow A
  console.log("\nFLOW A  pay on acceptance");
  const deadlineA = BigInt(Math.floor(Date.now() / 1000) + 86_400);
  const a = await poster.postTask(cfg.amount, deadlineA, "Flow A: return a two-sentence status report on the SIC escrow.");
  step("A1 post", "poster approves and transfers the task amount into escrow; the fee rate is snapshotted on the task", a.hash);
  await expectStatus(poster, a.taskId, "Open", "after post");

  await worker.claimTask(a.taskId);
  console.log("   tx (claim) -> the worker takes the open task");
  await expectStatus(worker, a.taskId, "Assigned", "after claim");

  await worker.submitResult(a.taskId, "SIC locks USDC until the poster accepts. Acceptance pays the worker minus the protocol fee.");
  console.log("   tx (submit) -> the worker stores keccak256 of the result and starts the review window");
  await expectStatus(worker, a.taskId, "Submitted", "after submit");

  const accepted = await poster.acceptTask(a.taskId);
  step("A4 accept", "the poster releases the funds: worker net, treasury fee, escrow emptied", accepted.hash);
  await expectStatus(poster, a.taskId, "Accepted", "after accept");

  // ---------------------------------------------------------------- flow B
  console.log("\nFLOW B  pay on silence (permissionless finalize)");
  const deadlineB = BigInt(Math.floor(Date.now() / 1000) + 86_400);
  const b = await poster.postAndAssign(cfg.amount, deadlineB, "Flow B: the same report, assigned without an open claim.", worker.account);
  step("B1 postAndAssign", "one transaction locks the USDC and assigns the worker, so no one can front-run the claim", b.hash);
  await expectStatus(poster, b.taskId, "Assigned", "after postAndAssign");

  await worker.submitResult(b.taskId, "SIC pays the worker after the review window even if the poster goes quiet.");
  console.log("   tx (submit) -> Submitted; the poster now has three days to accept or dispute");
  await expectStatus(worker, b.taskId, "Submitted", "after submit");

  await timeWarp(cfg.rpcUrl, Number(config.reviewWindow) + 60);
  console.log(`   (time) -> advanced Anvil by ${Number(config.reviewWindow) + 60}s and mined a block, so the review window has elapsed`);

  const finalized = await bystander.finalizeTask(b.taskId);
  step("B3 finalize", "the poster never answered, so any key may call finalizeTask and pay the worker", finalized.hash);
  await expectStatus(poster, b.taskId, "Accepted", "after finalize");

  // ---------------------------------------------------------------- checks
  const end = {
    poster: await poster.balanceOf(poster.account),
    worker: await poster.balanceOf(worker.account),
    treasury: await poster.balanceOf(config.feeRecipient),
    escrow: await poster.balanceOf(poster.escrow),
  };
  const spent = cfg.amount * 2n;
  if (end.poster !== start.poster - spent) failures.push(`poster delta: want -${spent}, got ${end.poster - start.poster}`);
  if (end.worker !== fee.workerNet * 2n) failures.push(`worker payout: want ${fee.workerNet * 2n}, got ${end.worker}`);
  if (end.treasury !== fee.fee * 2n) failures.push(`treasury fee: want ${fee.fee * 2n}, got ${end.treasury}`);
  if (end.escrow !== 0n) failures.push(`escrow leftover: ${end.escrow}`);
  if (end.poster + end.worker + end.treasury + end.escrow !== start.poster + start.worker + start.treasury + start.escrow) {
    failures.push("conservation: USDC appeared or disappeared");
  }
  if ((await poster.allowanceOf(poster.account)) !== 0n) failures.push("allowance left behind");

  const seen = await eventTopics(cfg.rpcUrl, poster.escrow, blockBefore);
  for (const [name, must] of [["TaskPosted", 2], ["TaskClaimed", 1], ["ResultSubmitted", 2], ["TaskAccepted", 1], ["TaskFinalized", 1]] as const) {
    const count = seen.filter((topic) => topic === TOPICS[name as keyof typeof TOPICS]).length;
    if (count !== must) failures.push(`${name} logs: want ${must}, saw ${count}`);
  }

  console.log("\nLedger");
  console.log(`  poster   ${fmt(start.poster, decimals)} -> ${fmt(end.poster, decimals)}  ${symbol}`);
  console.log(`  worker   ${fmt(start.worker, decimals)} -> ${fmt(end.worker, decimals)}  ${symbol}`);
  console.log(`  treasury ${fmt(start.treasury, decimals)} -> ${fmt(end.treasury, decimals)}  ${symbol}`);
  console.log(`  escrow   ${fmt(start.escrow, decimals)} -> ${fmt(end.escrow, decimals)}  ${symbol}`);
  console.log(`  events   TaskPosted x${seen.filter((t) => t === TOPICS.TaskPosted).length}, TaskClaimed x${seen.filter((t) => t === TOPICS.TaskClaimed).length}, ResultSubmitted x${seen.filter((t) => t === TOPICS.ResultSubmitted).length}, TaskAccepted x${seen.filter((t) => t === TOPICS.TaskAccepted).length}, TaskFinalized x${seen.filter((t) => t === TOPICS.TaskFinalized).length}`);

  if (failures.length > 0) throw new Error(`DEMO FAILED: ${failures.join("; ")}`);
  console.log("\nDEMO PASSED - both settlement paths verified against the chain.");
}
// Only run when this file is the entry point. That keeps the exported guards above importable
// by safety.test.ts without executing the demo.
const invokedDirectly = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (invokedDirectly) await main();
