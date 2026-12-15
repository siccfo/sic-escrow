import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * Read-only / dry-run MCP quickstart smoke walkthrough over stdio.
 * Never loads SIC_PRIVATE_KEY or enables writes.
 */

type BroadcastTx = {
  transactionType?: string;
  contractName?: string;
  contractAddress?: string | null;
};

type ToolResponse = {
  content?: readonly { type: string; text?: string }[];
  isError?: boolean;
};

function sdkRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

function repoRoot(): string {
  return path.resolve(sdkRoot(), "..");
}

function readLocalBroadcast(root: string): { usdc: string; escrow: string } | null {
  const candidates = [
    path.join(root, "broadcast/DeployLocal.s.sol/31337/run-latest.json"),
    path.join(root, "broadcast/DeployLocal.s.sol/1337/run-latest.json"),
  ];
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) return null;

  const parsed = JSON.parse(readFileSync(file, "utf8")) as { transactions?: BroadcastTx[] };
  const creates = (parsed.transactions ?? []).filter((tx) => tx.transactionType === "CREATE");
  const usdc = creates.find((tx) => tx.contractName === "MockUSDC")?.contractAddress ?? undefined;
  const escrow = creates.find((tx) => tx.contractName === "SICEscrow")?.contractAddress ?? undefined;
  if (!usdc || !escrow) return null;
  return { usdc, escrow };
}

function resolveSafeEnv(): Record<string, string> {
  const explicitRpc = process.env.SIC_RPC_URL?.trim();
  const explicitEscrow = process.env.SIC_ESCROW_ADDRESS?.trim();
  const explicitUsdc = process.env.SIC_USDC_ADDRESS?.trim();
  const isLocalRpc =
    !explicitRpc ||
    /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(explicitRpc);
  const local = !explicitEscrow && !explicitUsdc && isLocalRpc ? readLocalBroadcast(repoRoot()) : null;

  const rpcUrl = explicitRpc || (local ? "http://127.0.0.1:8545" : "");
  const escrow = explicitEscrow || local?.escrow || "";
  const usdc = explicitUsdc || local?.usdc || "";

  if (!rpcUrl || !escrow || !usdc) {
    console.error(`Missing SIC_RPC_URL, SIC_ESCROW_ADDRESS, or SIC_USDC_ADDRESS (and no local DeployLocal broadcast found).

Examples (read-only / dry-run):
  Local Anvil (after \`forge script script/DeployLocal.s.sol:DeployLocal --rpc-url http://127.0.0.1:8545 --broadcast\`):
    SIC_RPC_URL=http://127.0.0.1:8545 SIC_ESCROW_ADDRESS=<ESCROW> SIC_USDC_ADDRESS=<USDC> npx tsx scripts/mcp-quickstart.ts

  Base Sepolia:
    SIC_RPC_URL=https://sepolia.base.org SIC_ESCROW_ADDRESS=<ESCROW> SIC_USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e npx tsx scripts/mcp-quickstart.ts

  Base mainnet (read-only opt-in):
    SIC_RPC_URL=https://mainnet.base.org SIC_ESCROW_ADDRESS=0x6a156bb17046cb941b79ac7691b242163f98a472 SIC_USDC_ADDRESS=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 SIC_MAINNET=true npx tsx scripts/mcp-quickstart.ts`);
    process.exit(1);
  }

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key === "SIC_PRIVATE_KEY" || key === "PRIVATE_KEY") continue;
    env[key] = value;
  }

  env.SIC_RPC_URL = rpcUrl;
  env.SIC_ESCROW_ADDRESS = escrow;
  env.SIC_USDC_ADDRESS = usdc;
  env.SIC_MCP_ALLOW_WRITES = "false";
  env.SIC_MCP_MAX_TASK_USDC = process.env.SIC_MCP_MAX_TASK_USDC?.trim() || "5";
  if (process.env.SIC_MAINNET !== undefined) {
    env.SIC_MAINNET = process.env.SIC_MAINNET;
  }

  return env;
}

function parseToolText(result: ToolResponse): unknown {
  const raw = (result.content ?? []).map((item) => item.text ?? "").join("\n");
  if (result.isError) {
    throw new Error(raw || "MCP tool returned an error");
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

async function main(): Promise<void> {
  const env = resolveSafeEnv();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/mcp.ts"],
    cwd: sdkRoot(),
    env,
  });
  const client = new Client({ name: "sic-quickstart-example", version: "0.1.0" });

  try {
    await client.connect(transport);

    const { tools } = await client.listTools();
    console.log(`Connected to sic-escrow MCP (${tools.length} tools): ${tools.map((t) => t.name).join(", ")}`);

    const config = parseToolText(
      (await client.callTool({ name: "sic_config", arguments: {} })) as ToolResponse,
    );
    console.log("\n1. sic_config:");
    console.log(JSON.stringify(config, null, 2));

    const quote = parseToolText(
      (await client.callTool({ name: "sic_quote", arguments: { amountUsdc: "1" } })) as ToolResponse,
    );
    console.log("\n2. sic_quote (1 USDC):");
    console.log(JSON.stringify(quote, null, 2));

    const tasks = parseToolText(
      (await client.callTool({ name: "sic_list_tasks", arguments: {} })) as ToolResponse,
    ) as Array<{ id: string; status: string; amountUsdc: string }>;
    console.log(`\n3. sic_list_tasks (${tasks.length} task(s)):`);
    for (const task of tasks) {
      console.log(`   #${task.id}  status=${task.status}  remaining=${task.amountUsdc} USDC`);
    }

    const dryPost = parseToolText(
      (await client.callTool({
        name: "sic_post_task",
        arguments: {
          amountUsdc: "1",
          inSeconds: "86400",
          spec: "Quickstart dry-run check.",
        },
      })) as ToolResponse,
    ) as { dryRun?: boolean; wouldCall?: string };
    if (dryPost.dryRun !== true) {
      throw new Error("Expected dryRun=true in quickstart example.");
    }
    console.log("\n4. sic_post_task (dry-run preview, no transaction sent):");
    console.log(JSON.stringify(dryPost, null, 2));
  } finally {
    await transport.close();
  }
}

await main();
