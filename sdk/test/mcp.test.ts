import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
} from "viem";
import { ANVIL } from "../scripts/anvilAccounts.ts";
import { createSicMcpServer } from "../src/mcp.ts";

const RPC_PORT = 18561;
const MAINNET_PORT = 18562;
const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
const MAINNET_URL = `http://127.0.0.1:${MAINNET_PORT}`;
const DEPLOYER: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const TREASURY: Address = ANVIL.treasury.address;
const ARBITER: Address = ANVIL.arbiter.address;

const savedEnv = { ...process.env };
let anvil: ChildProcess | undefined;
let mainnetAnvil: ChildProcess | undefined;
let usdc: Address;
let escrow: Address;

function startAnvil(port: number, chainId: number): ChildProcess {
  const bin = process.env.ANVIL_BIN ?? "anvil";
  return spawn(bin, ["--host", "127.0.0.1", "--port", String(port), "--chain-id", String(chainId), "--silent"], {
    stdio: "ignore",
  });
}

async function waitForChain(url: string): Promise<void> {
  const publicClient = createPublicClient({ transport: http(url) });
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await publicClient.getChainId();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Anvil did not answer at ${url}`);
}

function artifact(name: string): { abi: readonly unknown[]; bytecode: Hex } {
  const file = new URL(`../../out/${name}`, import.meta.url);
  const json = JSON.parse(readFileSync(file, "utf8")) as { abi: readonly unknown[]; bytecode: { object: Hex } };
  return { abi: json.abi, bytecode: json.bytecode.object };
}

async function deploy(): Promise<void> {
  const chain = {
    id: 31337,
    name: "Anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [RPC_URL] } },
  };
  const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
  const wallet = createWalletClient({ account: DEPLOYER, chain, transport: http(RPC_URL) });
  const mock = artifact("MockUSDC.sol/MockUSDC.json");
  const escrowArtifact = artifact("SICEscrow.sol/SICEscrow.json");

  const usdcHash = await wallet.deployContract({
    abi: mock.abi,
    bytecode: mock.bytecode,
    args: [],
    chain,
    account: DEPLOYER,
  });
  const usdcReceipt = await publicClient.waitForTransactionReceipt({ hash: usdcHash });
  if (!usdcReceipt.contractAddress) throw new Error("MockUSDC deploy returned no address");
  usdc = usdcReceipt.contractAddress;

  const escrowHash = await wallet.deployContract({
    abi: escrowArtifact.abi,
    bytecode: escrowArtifact.bytecode,
    args: [usdc, TREASURY, ARBITER, 50, 3 * 24 * 60 * 60, false],
    chain,
    account: DEPLOYER,
  });
  const escrowReceipt = await publicClient.waitForTransactionReceipt({ hash: escrowHash });
  if (!escrowReceipt.contractAddress) throw new Error("SICEscrow deploy returned no address");
  escrow = escrowReceipt.contractAddress;

  const mintHash = await wallet.writeContract({
    address: usdc,
    abi: mock.abi,
    functionName: "mint",
    args: [ANVIL.poster.address, 20_000_000n],
    chain,
    account: DEPLOYER,
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });
}

async function connectServer() {
  const server = createSicMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "sic-mcp-test", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

function textOf(result: unknown): {
  isError: boolean;
  body: Record<string, unknown> | unknown;
  raw: string;
} {
  const record = result as { content?: readonly { type: string; text?: string }[]; isError?: boolean };
  const raw = (record.content ?? []).map((item) => item.text ?? "").join("\n");
  let body: unknown = raw;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    body = raw;
  }
  return { isError: Boolean(record.isError), body, raw };
}

before(async () => {
  delete process.env.SIC_MAINNET;
  delete process.env.SIC_MCP_ALLOW_WRITES;
  delete process.env.SIC_MCP_MAX_TASK_USDC;
  anvil = startAnvil(RPC_PORT, 31337);
  mainnetAnvil = startAnvil(MAINNET_PORT, 8453);
  await Promise.all([waitForChain(RPC_URL), waitForChain(MAINNET_URL)]);
  await deploy();
  process.env.SIC_RPC_URL = RPC_URL;
  process.env.SIC_ESCROW_ADDRESS = escrow;
  process.env.SIC_USDC_ADDRESS = usdc;
  process.env.SIC_PRIVATE_KEY = ANVIL.poster.privateKey;
});

after(() => {
  anvil?.kill();
  mainnetAnvil?.kill();
  process.env = savedEnv;
});

describe("SIC MCP", { concurrency: false }, () => {
test("dry-run is the default and does not create a task", async () => {
  delete process.env.SIC_MCP_ALLOW_WRITES;
  const client = await connectServer();
  const quoted = textOf(
    await client.callTool({ name: "sic_quote", arguments: { amountUsdc: "1" } }),
  );
  assert.equal(quoted.isError, false);
  const quote = quoted.body as { fee: string; workerNet: string; amount: string };
  assert.equal(quote.amount, "1000000");
  assert.equal(quote.fee, "5000");
  assert.equal(quote.workerNet, "995000");

  const posted = textOf(
    await client.callTool({
      name: "sic_post_task",
      arguments: { amount: "1000000", inSeconds: "3600", spec: "Draft a status note." },
    }),
  );
  assert.equal(posted.isError, false);
  const dry = posted.body as { dryRun: boolean; wouldCall: string };
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wouldCall, "postTask");

  const hired = textOf(
    await client.callTool({
      name: "sic_post_task",
      arguments: { amountUsdc: "1", inSeconds: "3600", spec: "Hire this worker.", worker: ANVIL.worker.address },
    }),
  );
  assert.equal(hired.isError, false, hired.raw);
  assert.equal((hired.body as { dryRun: boolean; wouldCall: string }).wouldCall, "postAndAssign");

  const listed = textOf(await client.callTool({ name: "sic_list_tasks", arguments: {} }));
  assert.deepEqual(listed.body, []);
});

test("spend limit refuses a task above SIC_MCP_MAX_TASK_USDC", async () => {
  process.env.SIC_MCP_MAX_TASK_USDC = "5";
  process.env.SIC_MCP_ALLOW_WRITES = "true";
  const client = await connectServer();
  const refused = textOf(
    await client.callTool({
      name: "sic_post_task",
      arguments: { amountUsdc: "6", inSeconds: "3600", spec: "Too expensive." },
    }),
  );
  assert.equal(refused.isError, true);
  assert.match(refused.raw, /SIC_MCP_MAX_TASK_USDC/);
  delete process.env.SIC_MCP_ALLOW_WRITES;
  delete process.env.SIC_MCP_MAX_TASK_USDC;
});

test("post, claim, submit, and accept on local Anvil", async () => {
  process.env.SIC_MCP_ALLOW_WRITES = "true";
  process.env.SIC_PRIVATE_KEY = ANVIL.poster.privateKey;
  process.env.SIC_RPC_URL = RPC_URL;
  const poster = await connectServer();
  const posted = textOf(
    await poster.callTool({
      name: "sic_post_task",
      arguments: {
        amount: "1000000",
        inSeconds: "86400",
        spec: "Write one paragraph.",
      },
    }),
  );
  assert.equal(posted.isError, false, posted.raw);
  const created = posted.body as { dryRun: boolean; taskId: string; wouldCall: string; tx: string };
  assert.equal(created.dryRun, false);
  assert.equal(created.wouldCall, "postTask");
  assert.equal(created.taskId, "1");
  assert.match(created.tx, /^0x[0-9a-fA-F]{64}$/);

  process.env.SIC_PRIVATE_KEY = ANVIL.worker.privateKey;
  const worker = await connectServer();
  const claimed = textOf(await worker.callTool({ name: "sic_claim", arguments: { taskId: "1" } }));
  assert.equal(claimed.isError, false, claimed.raw);
  const submitted = textOf(
    await worker.callTool({
      name: "sic_submit",
      arguments: { taskId: "1", result: "The paragraph is done." },
    }),
  );
  assert.equal(submitted.isError, false, submitted.raw);

  process.env.SIC_PRIVATE_KEY = ANVIL.poster.privateKey;
  const accepter = await connectServer();
  const accepted = textOf(await accepter.callTool({ name: "sic_accept", arguments: { taskId: "1" } }));
  assert.equal(accepted.isError, false, accepted.raw);
  const done = accepted.body as { status: string };
  assert.equal(done.status, "Accepted");

  const read = textOf(await accepter.callTool({ name: "sic_read_task", arguments: { taskId: "1" } }));
  const task = read.body as { statusName: string; amount: string; amountUsdc: string };
  assert.equal(task.statusName, "Accepted");
  assert.equal(task.amount, "0");
  assert.equal(task.amountUsdc, "0.000000");

  const publicClient = createPublicClient({ transport: http(RPC_URL) });
  const workerBalance = await publicClient.readContract({
    address: usdc,
    abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] }] as const,
    functionName: "balanceOf",
    args: [ANVIL.worker.address],
  });
  assert.equal(workerBalance, 995_000n);
  delete process.env.SIC_MCP_ALLOW_WRITES;
});

test("chain 8453 is refused unless SIC_MAINNET=true", async () => {
  const previousRpc = process.env.SIC_RPC_URL;
  delete process.env.SIC_MAINNET;
  process.env.SIC_RPC_URL = MAINNET_URL;
  const client = await connectServer();
  const result = textOf(await client.callTool({ name: "sic_config", arguments: {} }));
  assert.equal(result.isError, true);
  assert.match(result.raw, /SIC_MAINNET/);
  assert.equal(result.raw.includes(ANVIL.poster.privateKey), false);
  process.env.SIC_RPC_URL = previousRpc;
});

test("inSeconds preserves precision above MAX_SAFE_INTEGER", async () => {
  delete process.env.SIC_MCP_ALLOW_WRITES;
  const client = await connectServer();
  const largeSeconds = "9999999999999999";
  const beforeSec = BigInt(Math.floor(Date.now() / 1000));
  const posted = textOf(
    await client.callTool({
      name: "sic_post_task",
      arguments: {
        amount: "1000000",
        inSeconds: largeSeconds,
        spec: "Large deadline precision test.",
      },
    }),
  );
  const afterSec = BigInt(Math.floor(Date.now() / 1000));
  assert.equal(posted.isError, false, posted.raw);
  const body = posted.body as { deadlineUnixSeconds: string };
  const got = BigInt(body.deadlineUnixSeconds);
  assert.ok(got >= beforeSec + BigInt(largeSeconds));
  assert.ok(got <= afterSec + BigInt(largeSeconds));
});
});
