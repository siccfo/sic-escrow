#!/usr/bin/env node
// One command for the two-agent SIC lifecycle demo (Bounty W1-2, issue #25).
//
//   node examples/agent-demo/run.mjs              dry run: starts Anvil, deploys, reads the chain, signs nothing
//   node examples/agent-demo/run.mjs --write      settles two tasks and reconciles every USDC unit
//
// It starts its own Anvil, stops it on the way out, needs no wallet, no funds and no shell
// script, so the same command works on Linux, macOS and Windows.
//
// Set SIC_RPC_URL to use a node you already run (local Anvil or Base Sepolia); then this
// script launches nothing and deploys nothing, it only runs the demo against that URL.
// Base mainnet (8453) still needs SIC_MAINNET=true, and it refuses the public dev keys.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
const write = argv.includes("--write");
const keep = argv.includes("--keep");
const portArg = argv.find((a) => a.startsWith("--port="));
const port = portArg ? Number(portArg.slice(7)) : 18545;

// Anvil account #0 from the Foundry book: public, worth nothing, used only to deploy.
const DEPLOYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const FORGE = process.env.FORGE_BIN ?? "forge";
const ANVIL = process.env.ANVIL_BIN ?? "anvil";
const TSX = path.join(ROOT, "sdk", "node_modules", "tsx", "dist", "cli.mjs");

function die(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

function have(bin, args) {
  const probe = spawnSync(bin, args, { encoding: "utf8" });
  return probe.status === 0 ? probe.stdout.trim().split("\n")[0] : null;
}

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function waitForNode(url, seconds = 20) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    try {
      return Number((await rpc(url, "eth_chainId")), 16);
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`RPC ${url} did not answer within ${seconds}s.`);
}

function run(command, commandArgs, options) {
  const child = spawnSync(command, commandArgs, { cwd: ROOT, stdio: "inherit", ...options });
  if (child.error) throw child.error;
  return child.status ?? 1;
}

const external = process.env.SIC_RPC_URL ?? "";
let anvil = null;
let status = 1;

try {
  let rpcUrl = external;
  if (!rpcUrl) {
    if (!have(FORGE, ["--version"])) die(`forge not found. Install Foundry or set FORGE_BIN.`);
    if (!have(ANVIL, ["--version"])) die(`anvil not found. Install Foundry or set ANVIL_BIN.`);
    rpcUrl = `http://127.0.0.1:${port}`;
    console.log(`Starting Anvil on ${rpcUrl}`);
    anvil = spawn(ANVIL, ["--host", "127.0.0.1", "--port", String(port), "--chain-id", "31337", "--silent"], { stdio: "ignore" });
    anvil.on("exit", (code) => {
      if (code !== 0 && code !== null) console.error(`anvil exited early with code ${code}`);
    });
    const chainId = await waitForNode(rpcUrl);
    if (chainId !== 31337) die(`Expected a local Anvil (31337) at ${rpcUrl}, got chain ${chainId}.`);

    console.log("Deploying MockUSDC and SICEscrow with the repo's script/DeployLocal.s.sol");
    const deployed = run(FORGE, ["script", "script/DeployLocal.s.sol:DeployLocal", "--rpc-url", rpcUrl, "--broadcast", "--non-interactive"], {
      env: { ...process.env, PRIVATE_KEY: DEPLOYER_KEY },
    });
    if (deployed !== 0) die("DeployLocal failed.");
  } else {
    console.log(`Using the RPC you provided: ${rpcUrl}`);
    await waitForNode(rpcUrl, 10);
  }

  if (!existsSync(TSX)) die(`tsx is not installed. Run: npm install --prefix sdk --no-fund --no-audit`);

  console.log(`\nRunning the two-agent demo (${write ? "writes enabled" : "dry run, no key signs"})\n`);
  status = run(process.execPath, [TSX, "examples/agent-demo/demo.ts", ...(write ? ["--write"] : [])], {
    env: { ...process.env, SIC_RPC_URL: rpcUrl },
  });
} finally {
  if (anvil && !keep) {
    anvil.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
  }
}

process.exit(status === 0 ? 0 : 1);