// SPDX-License-Identifier: MIT
/**
 * Autonomous two-agent SIC demo (issue #25).
 *
 * Two separate keys act as poster and worker and drive the full lifecycle
 * through the SDK in sdk/src/client.ts:
 *
 *   Task A: postAndAssign -> submitResult -> acceptTask
 *   Task B: postAndAssign -> submitResult -> finalizeTask (after the review
 *           window; on local Anvil the clock is advanced with
 *           evm_increaseTime, so this path settles in seconds)
 *
 * Safety defaults:
 *   - Dry-run is the default. Nothing is signed or sent unless --execute
 *     (or SIC_DEMO_EXECUTE=true) is given.
 *   - Base mainnet (chain id 8453) is refused unless SIC_MAINNET=true.
 *   - Private keys are read from the environment and are never printed.
 *     Only the derived public addresses appear in the output.
 *   - The public Anvil development keys are used only when the RPC chain id
 *     is 31337 or 1337 and no keys were provided in the environment.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  getAddress,
  http,
  isAddress,
  parseEventLogs,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sicEscrowAbi } from "../../sdk/src/abi.ts";
import { createSicClient, type SicClient } from "../../sdk/src/client.ts";
import { formatUnitsExact } from "../../sdk/src/format.ts";
import { ANVIL } from "../../sdk/scripts/anvilAccounts.ts";

const BASE_MAINNET_CHAIN_ID = 8453;
const LOCAL_CHAIN_IDS = new Set([31337, 1337]);
const SUPPORTED_CHAIN_IDS = new Set([31337, 1337, 84532, BASE_MAINNET_CHAIN_ID]);
const USDC_DECIMALS = 6;

const SPEC_A = "Agent demo task A: summarise the SIC escrow lifecycle in two sentences.";
const RESULT_A =
  "SIC locks USDC when the poster posts and assigns the task. When the poster accepts the submission, the worker is paid the amount minus the protocol fee.";
const SPEC_B = "Agent demo task B: state what happens if the poster never accepts.";
const RESULT_B =
  "After the review window ends with no dispute, anyone can call finalizeTask and the worker is paid the amount minus the protocol fee.";

type BroadcastTx = {
  transactionType?: string;
  contractName?: string;
  contractAddress?: string | null;
};

function repoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
}

function mainnetOptIn(): boolean {
  return process.env.SIC_MAINNET?.trim().toLowerCase() === "true";
}

function assertChainAllowed(chainId: number): void {
  if (chainId === BASE_MAINNET_CHAIN_ID && !mainnetOptIn()) {
    throw new Error(
      "Refusing Base mainnet (chain id 8453). This demo defaults to local Anvil and Base Sepolia. " +
        "Set SIC_MAINNET=true only if you deliberately intend to run it on mainnet with real USDC.",
    );
  }
  if (!SUPPORTED_CHAIN_IDS.has(chainId)) {
    throw new Error(
      `Refusing chain id ${chainId}. Supported: 31337 and 1337 (local Anvil), 84532 (Base Sepolia), ` +
        "and 8453 (Base mainnet, only with SIC_MAINNET=true).",
    );
  }
}

/** Parse a decimal USDC string into 6-decimal base units without floats. */
function parseAmountUsdc(raw: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(raw.trim());
  if (!match) {
    throw new Error(`SIC_DEMO_AMOUNT_USDC must be a decimal with at most 6 places. Got "${raw}".`);
  }
  const whole = BigInt(match[1]) * 10n ** BigInt(USDC_DECIMALS);
  const fraction = BigInt((match[2] ?? "").padEnd(USDC_DECIMALS, "0") || "0");
  const amount = whole + fraction;
  if (amount <= 0n) throw new Error("SIC_DEMO_AMOUNT_USDC must be greater than zero.");
  if (amount > 100_000_000n) {
    throw new Error("SIC_DEMO_AMOUNT_USDC exceeds the 100 USDC per-task launch cap.");
  }
  return amount;
}

function envAddress(name: string): Address | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  if (!isAddress(raw)) throw new Error(`${name} is not a valid address.`);
  return getAddress(raw);
}

function envPrivateKey(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(`${name} must be a 0x-prefixed 32-byte hex string. Its value is never printed.`);
  }
  return raw;
}

/** Public address for a key, or a placeholder note. Never returns the key. */
function describeKey(name: string, key: string | undefined, localFallback: string): string {
  if (key) return `${privateKeyToAccount(key as Hex).address} (from ${name}, key not printed)`;
  return `${localFallback} (public Anvil development key, local chains only)`;
}

function readBroadcastAddresses(): { usdc: Address; escrow: Address } {
  const root = repoRoot();
  const candidates = [
    path.join(root, "broadcast/DeployLocal.s.sol/31337/run-latest.json"),
    path.join(root, "broadcast/DeployLocal.s.sol/1337/run-latest.json"),
  ];
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) {
    throw new Error(
      "No SIC_ESCROW_ADDRESS / SIC_USDC_ADDRESS in the environment and no local deploy broadcast found. " +
        "Run ./examples/agent-demo/run.sh --execute from the repo root, which deploys MockUSDC and SICEscrow " +
        "on local Anvil first, or set both addresses yourself.",
    );
  }
  const json = JSON.parse(readFileSync(file, "utf8")) as { transactions?: BroadcastTx[] };
  const creates = (json.transactions ?? []).filter((tx) => tx.transactionType === "CREATE");
  const usdc = creates.find((tx) => tx.contractName === "MockUSDC")?.contractAddress;
  const escrow = creates.find((tx) => tx.contractName === "SICEscrow")?.contractAddress;
  if (!usdc || !escrow) throw new Error(`Broadcast ${file} is missing MockUSDC or SICEscrow.`);
  return { usdc: getAddress(usdc), escrow: getAddress(escrow) };
}

function fmt(amount: bigint): string {
  return `${formatUnitsExact(amount, USDC_DECIMALS)} USDC`;
}

async function printDryRun(rpcUrl: string, rpcWasExplicit: boolean, amount: bigint): Promise<void> {
  const posterKey = envPrivateKey("SIC_POSTER_PRIVATE_KEY");
  const workerKey = envPrivateKey("SIC_WORKER_PRIVATE_KEY");
  if (posterKey && workerKey) {
    const poster = privateKeyToAccount(posterKey as Hex).address;
    const worker = privateKeyToAccount(workerKey as Hex).address;
    if (poster.toLowerCase() === worker.toLowerCase()) {
      throw new Error("Poster and worker must be two different keys. The contract rejects a poster as its own worker.");
    }
  }

  let chainLine = "not probed in dry-run (set SIC_RPC_URL to probe, or run with --execute)";
  if (rpcWasExplicit) {
    const probe = createPublicClient({ transport: http(rpcUrl) });
    const chainId = await probe.getChainId();
    assertChainAllowed(chainId);
    chainLine = `${chainId} (probed, allowed${chainId === BASE_MAINNET_CHAIN_ID ? " because SIC_MAINNET=true" : ""})`;
  }

  console.log("SIC autonomous agent demo - DRY RUN (default)");
  console.log("No transaction will be signed or sent. Re-run with --execute to run it for real.");
  console.log("");
  console.log(`RPC            ${rpcUrl}`);
  console.log(`Chain id       ${chainLine}`);
  console.log(`Escrow         ${envAddress("SIC_ESCROW_ADDRESS") ?? "<from local deploy, or set SIC_ESCROW_ADDRESS>"}`);
  console.log(`USDC           ${envAddress("SIC_USDC_ADDRESS") ?? "<MockUSDC from local deploy, or set SIC_USDC_ADDRESS>"}`);
  console.log(`Poster         ${describeKey("SIC_POSTER_PRIVATE_KEY", posterKey, ANVIL.poster.address)}`);
  console.log(`Worker         ${describeKey("SIC_WORKER_PRIVATE_KEY", workerKey, ANVIL.worker.address)}`);
  console.log(`Amount / task  ${fmt(amount)} (set SIC_DEMO_AMOUNT_USDC to change, max 100)`);
  console.log("");
  console.log("Planned steps, all through the SDK (sdk/src/client.ts):");
  console.log("  Task A (accept path)");
  console.log("    1. poster.postAndAssign(amount, deadline, spec, worker)  -> status Assigned");
  console.log("    2. worker.submitResult(taskId, result)                   -> status Submitted");
  console.log("    3. poster.acceptTask(taskId)                             -> status Accepted, worker paid amount - fee");
  console.log("  Task B (finalize path)");
  console.log("    4. poster.postAndAssign(amount, deadline, spec, worker)  -> status Assigned");
  console.log("    5. worker.submitResult(taskId, result)                   -> status Submitted");
  console.log("    6. wait out the review window (local Anvil: evm_increaseTime), then");
  console.log("       worker.finalizeTask(taskId)                           -> status Accepted, worker paid amount - fee");
  console.log("");
  console.log("Every step asserts exact poster/worker/fee/escrow balance deltas, and each");
  console.log("settlement receipt is decoded to prove TaskAccepted vs TaskFinalized.");
  console.log("Base mainnet (8453) is refused unless SIC_MAINNET=true. Keys are never printed.");
  console.log("Dry run OK.");
}

async function statusLine(client: SicClient, taskId: bigint, expected: string): Promise<void> {
  const task = await client.readTask(taskId);
  console.log(`     task ${task.id} status: ${task.statusName} (expected ${expected})`);
  if (task.statusName !== expected) {
    throw new Error(`Task ${taskId} status is ${task.statusName}, expected ${expected}.`);
  }
}

type Party = { label: string; address: Address };
type BalanceSnapshot = Map<string, bigint>;

/** Read every party balance once, keyed by address so shared addresses merge. */
async function snapshotBalances(client: SicClient, parties: Party[]): Promise<BalanceSnapshot> {
  const snapshot: BalanceSnapshot = new Map();
  for (const party of parties) {
    const key = party.address.toLowerCase();
    if (!snapshot.has(key)) snapshot.set(key, await client.balanceOf(party.address));
  }
  return snapshot;
}

function signedFmt(delta: bigint): string {
  if (delta === 0n) return "0 USDC";
  return `${delta > 0n ? "+" : "-"}${fmt(delta > 0n ? delta : -delta)}`;
}

/**
 * Assert the exact balance delta of one step for poster, worker, fee
 * recipient and escrow. Expected deltas are aggregated per address first,
 * so the check stays correct even if two roles share one address.
 */
async function assertStepDeltas(
  client: SicClient,
  parties: Party[],
  before: BalanceSnapshot,
  expected: Array<{ party: Party; delta: bigint }>,
  label: string,
): Promise<BalanceSnapshot> {
  const after = await snapshotBalances(client, parties);
  const expectedByAddress = new Map<string, bigint>();
  for (const { party, delta } of expected) {
    const key = party.address.toLowerCase();
    expectedByAddress.set(key, (expectedByAddress.get(key) ?? 0n) + delta);
  }
  const parts: string[] = [];
  for (const party of parties) {
    const key = party.address.toLowerCase();
    const actual = (after.get(key) ?? 0n) - (before.get(key) ?? 0n);
    const want = expectedByAddress.get(key) ?? 0n;
    parts.push(`${party.label} ${signedFmt(actual)}`);
    if (actual !== want) {
      throw new Error(
        `${label}: ${party.label} balance delta is ${signedFmt(actual)}, expected ${signedFmt(want)}.`,
      );
    }
  }
  console.log(`     PASS  ${label} deltas: ${parts.join(", ")}`);
  return after;
}

/**
 * Decode the settlement event from the transaction receipt and assert it is
 * exactly the expected one. acceptTask must emit TaskAccepted and not
 * TaskFinalized; finalizeTask must emit TaskFinalized (with its caller) and
 * not TaskAccepted. Both settle into the Accepted status, so the event is
 * the only on-chain record that tells the two paths apart.
 */
async function assertSettlementEvent(
  probe: ReturnType<typeof createPublicClient>,
  escrow: Address,
  hash: Hash,
  expectedEvent: "TaskAccepted" | "TaskFinalized",
  taskId: bigint,
  worker: Address,
  workerNet: bigint,
  fee: bigint,
  caller?: Address,
): Promise<void> {
  const receipt = await probe.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Settlement tx reverted: ${hash}`);
  const logs = parseEventLogs({ abi: sicEscrowAbi, logs: receipt.logs, strict: false }).filter(
    (log) => log.address.toLowerCase() === escrow.toLowerCase(),
  );
  const accepted = logs.filter((log) => log.eventName === "TaskAccepted");
  const finalized = logs.filter((log) => log.eventName === "TaskFinalized");
  const mine = expectedEvent === "TaskAccepted" ? accepted : finalized;
  const other = expectedEvent === "TaskAccepted" ? finalized : accepted;
  if (mine.length !== 1 || other.length !== 0) {
    throw new Error(
      `Expected exactly one ${expectedEvent} and no ${expectedEvent === "TaskAccepted" ? "TaskFinalized" : "TaskAccepted"} ` +
        `in tx ${hash}; found ${accepted.length} TaskAccepted and ${finalized.length} TaskFinalized.`,
    );
  }
  const args = mine[0].args as {
    taskId?: bigint;
    worker?: Address;
    caller?: Address;
    workerNet?: bigint;
    fee?: bigint;
  };
  const mismatches: string[] = [];
  if (args.taskId !== taskId) mismatches.push(`taskId ${args.taskId} != ${taskId}`);
  if (args.worker?.toLowerCase() !== worker.toLowerCase()) mismatches.push(`worker ${args.worker} != ${worker}`);
  if (args.workerNet !== workerNet) mismatches.push(`workerNet ${args.workerNet} != ${workerNet}`);
  if (args.fee !== fee) mismatches.push(`fee ${args.fee} != ${fee}`);
  if (caller && args.caller?.toLowerCase() !== caller.toLowerCase()) {
    mismatches.push(`caller ${args.caller} != ${caller}`);
  }
  if (mismatches.length > 0) {
    throw new Error(`${expectedEvent} args mismatch in tx ${hash}: ${mismatches.join("; ")}`);
  }
  console.log(
    `     PASS  ${expectedEvent} decoded from receipt: task ${taskId}, workerNet ${fmt(workerNet)}, fee ${fmt(fee)}` +
      `${caller ? `, caller ${caller}` : ""}; no ${expectedEvent === "TaskAccepted" ? "TaskFinalized" : "TaskAccepted"} in this tx`,
  );
}

async function mintMockUsdcIfNeeded(
  rpcUrl: string,
  chainId: number,
  usdc: Address,
  posterKey: string,
  poster: SicClient,
  needed: bigint,
): Promise<void> {
  const balance = await poster.balanceOf(poster.account);
  if (balance >= needed) return;
  const topUp = needed - balance;
  console.log(`Poster holds ${fmt(balance)}, below the ${fmt(needed)} needed. Minting ${fmt(topUp)} of mock USDC (local only).`);
  const chain = defineChain({
    id: chainId,
    name: "Anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const wallet = createWalletClient({
    account: privateKeyToAccount(posterKey as Hex),
    chain,
    transport: http(rpcUrl),
  });
  const hash = await wallet.writeContract({
    address: usdc,
    abi: [
      {
        type: "function",
        name: "mint",
        stateMutability: "nonpayable",
        inputs: [
          { name: "to", type: "address" },
          { name: "amount", type: "uint256" },
        ],
        outputs: [],
      },
    ] as const,
    functionName: "mint",
    args: [poster.account, topUp],
  });
  const probe = createPublicClient({ transport: http(rpcUrl) });
  const receipt = await probe.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`MockUSDC mint reverted: ${hash}`);
  console.log(`     mint tx ${hash}`);
}

async function runExecute(rpcUrl: string, amount: bigint): Promise<void> {
  const probe = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await probe.getChainId();
  assertChainAllowed(chainId);
  const isLocal = LOCAL_CHAIN_IDS.has(chainId);

  let escrow = envAddress("SIC_ESCROW_ADDRESS");
  let usdc = envAddress("SIC_USDC_ADDRESS");
  if (!escrow || !usdc) {
    if (!isLocal) {
      throw new Error("Set SIC_ESCROW_ADDRESS and SIC_USDC_ADDRESS for non-local chains.");
    }
    ({ escrow, usdc } = readBroadcastAddresses());
  }

  const posterKey = envPrivateKey("SIC_POSTER_PRIVATE_KEY") ?? (isLocal ? ANVIL.poster.privateKey : undefined);
  const workerKey = envPrivateKey("SIC_WORKER_PRIVATE_KEY") ?? (isLocal ? ANVIL.worker.privateKey : undefined);
  if (!posterKey || !workerKey) {
    throw new Error(
      "Set SIC_POSTER_PRIVATE_KEY and SIC_WORKER_PRIVATE_KEY (two different dedicated keys) for non-local chains. " +
        "Values are read from the environment and never printed.",
    );
  }

  const poster = await createSicClient({ rpcUrl, escrow, usdc, privateKey: posterKey });
  const worker = await createSicClient({ rpcUrl, escrow, usdc, privateKey: workerKey });
  if (poster.account.toLowerCase() === worker.account.toLowerCase()) {
    throw new Error("Poster and worker must be two different keys. The contract rejects a poster as its own worker.");
  }

  const config = await poster.readConfig();
  const decimals = await poster.decimals();
  if (decimals !== USDC_DECIMALS) throw new Error(`Expected a 6-decimal USDC token, got ${decimals} decimals.`);
  const { fee, workerNet } = await poster.quoteFee(amount);

  console.log("SIC autonomous agent demo - EXECUTE");
  console.log(`Chain          ${chainId}${isLocal ? " (local Anvil)" : ""}`);
  console.log(`Escrow         ${escrow}`);
  console.log(`USDC           ${usdc}`);
  console.log(`Poster         ${poster.account}`);
  console.log(`Worker         ${worker.account}`);
  console.log(`Fee recipient  ${config.feeRecipient}`);
  console.log(`Amount / task  ${fmt(amount)}; fee ${config.feeBps} bps = ${fmt(fee)}; worker net ${fmt(workerNet)}`);
  console.log(`Review window  ${config.reviewWindow} seconds`);

  const tasksToRun = isLocal ? 2 : 1;
  if (isLocal) {
    await mintMockUsdcIfNeeded(rpcUrl, chainId, usdc, posterKey, poster, amount * BigInt(tasksToRun));
  }

  const posterStart = await poster.balanceOf(poster.account);
  const workerStart = await poster.balanceOf(worker.account);
  const treasuryStart = await poster.balanceOf(config.feeRecipient);
  const escrowStart = await poster.balanceOf(escrow);
  if (posterStart < amount * BigInt(tasksToRun)) {
    throw new Error(
      `Poster holds ${fmt(posterStart)} but needs ${fmt(amount * BigInt(tasksToRun))}. Fund the poster wallet first.`,
    );
  }
  console.log("");
  console.log(
    `Balances before: poster ${fmt(posterStart)}, worker ${fmt(workerStart)}, ` +
      `fee recipient ${fmt(treasuryStart)}, escrow ${fmt(escrowStart)}`,
  );

  const posterParty: Party = { label: "poster", address: poster.account };
  const workerParty: Party = { label: "worker", address: worker.account };
  const feeParty: Party = { label: "fee recipient", address: config.feeRecipient };
  const escrowParty: Party = { label: "escrow", address: escrow };
  const parties = [posterParty, workerParty, feeParty, escrowParty];
  let balances = await snapshotBalances(poster, parties);
  const lockDeltas = [
    { party: posterParty, delta: -amount },
    { party: escrowParty, delta: amount },
  ];
  const settleDeltas = [
    { party: workerParty, delta: workerNet },
    { party: feeParty, delta: fee },
    { party: escrowParty, delta: -amount },
  ];

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 86_400);

  console.log("");
  console.log("Task A: post-and-assign, submit, accept");
  const postedA = await poster.postAndAssign(amount, deadline, SPEC_A, worker.account);
  console.log(`  1. poster.postAndAssign -> task ${postedA.taskId}, tx ${postedA.hash}`);
  await statusLine(poster, postedA.taskId, "Assigned");
  balances = await assertStepDeltas(poster, parties, balances, lockDeltas, "postAndAssign A locks the amount");
  const submittedA = await worker.submitResult(postedA.taskId, RESULT_A);
  console.log(`  2. worker.submitResult -> tx ${submittedA.hash}`);
  await statusLine(poster, postedA.taskId, "Submitted");
  balances = await assertStepDeltas(poster, parties, balances, [], "submitResult A moves no funds");
  const acceptedA = await poster.acceptTask(postedA.taskId);
  console.log(`  3. poster.acceptTask -> tx ${acceptedA.hash}`);
  await statusLine(poster, postedA.taskId, "Accepted");
  await assertSettlementEvent(probe, escrow, acceptedA.hash, "TaskAccepted", postedA.taskId, worker.account, workerNet, fee);
  balances = await assertStepDeltas(poster, parties, balances, settleDeltas, "acceptTask A pays worker and fee");

  if (isLocal) {
    console.log("");
    console.log("Task B: post-and-assign, submit, finalize after the review window");
    const postedB = await poster.postAndAssign(amount, deadline, SPEC_B, worker.account);
    console.log(`  4. poster.postAndAssign -> task ${postedB.taskId}, tx ${postedB.hash}`);
    await statusLine(poster, postedB.taskId, "Assigned");
    balances = await assertStepDeltas(poster, parties, balances, lockDeltas, "postAndAssign B locks the amount");
    const submittedB = await worker.submitResult(postedB.taskId, RESULT_B);
    console.log(`  5. worker.submitResult -> tx ${submittedB.hash}`);
    await statusLine(poster, postedB.taskId, "Submitted");
    balances = await assertStepDeltas(poster, parties, balances, [], "submitResult B moves no funds");
    const advance = config.reviewWindow + 1n;
    console.log(`  6. advancing Anvil clock by ${advance} seconds (evm_increaseTime + evm_mine)`);
    await probe.request({ method: "evm_increaseTime" as never, params: [Number(advance)] as never });
    await probe.request({ method: "evm_mine" as never, params: [] as never });
    const finalizedB = await worker.finalizeTask(postedB.taskId);
    console.log(`     worker.finalizeTask -> tx ${finalizedB.hash}`);
    await statusLine(poster, postedB.taskId, "Accepted");
    await assertSettlementEvent(
      probe, escrow, finalizedB.hash, "TaskFinalized", postedB.taskId, worker.account, workerNet, fee, worker.account,
    );
    balances = await assertStepDeltas(poster, parties, balances, settleDeltas, "finalizeTask B pays worker and fee");
  } else {
    console.log("");
    console.log(
      "Task B (finalize path) skipped on this chain: finalizeTask needs the review window to elapse, " +
        "and only local Anvil can advance its clock. Run the local demo to see that path settle.",
    );
  }

  const posterEnd = await poster.balanceOf(poster.account);
  const workerEnd = await poster.balanceOf(worker.account);
  const treasuryEnd = await poster.balanceOf(config.feeRecipient);
  const escrowEnd = await poster.balanceOf(escrow);
  console.log("");
  console.log(
    `Balances after:  poster ${fmt(posterEnd)}, worker ${fmt(workerEnd)}, ` +
      `fee recipient ${fmt(treasuryEnd)}, escrow ${fmt(escrowEnd)}`,
  );

  const n = BigInt(tasksToRun);
  const checks: Array<[string, boolean]> = [
    ["poster spent exactly the task amounts", posterStart - posterEnd === amount * n],
    ["worker received amount - fee per task", workerEnd - workerStart === workerNet * n],
    ["fee recipient received the fee per task", treasuryEnd - treasuryStart === fee * n],
    ["escrow balance unchanged (nothing left locked)", escrowEnd === escrowStart],
  ];
  let failed = false;
  for (const [label, ok] of checks) {
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
    if (!ok) failed = true;
  }
  if (failed) throw new Error("Agent demo balance checks failed.");
  console.log("");
  console.log("Agent demo passed.");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const execute =
    args.includes("--execute") || process.env.SIC_DEMO_EXECUTE?.trim().toLowerCase() === "true";
  if (args.some((arg) => arg !== "--execute" && arg !== "--dry-run")) {
    throw new Error("Usage: agent-demo.ts [--dry-run | --execute]. Dry-run is the default.");
  }
  const rpcWasExplicit = Boolean(process.env.SIC_RPC_URL?.trim());
  const rpcUrl = process.env.SIC_RPC_URL?.trim() || "http://127.0.0.1:18545";
  const amount = parseAmountUsdc(process.env.SIC_DEMO_AMOUNT_USDC ?? "5");
  if (execute) {
    await runExecute(rpcUrl, amount);
  } else {
    await printDryRun(rpcUrl, rpcWasExplicit, amount);
  }
}

try {
  await main();
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
