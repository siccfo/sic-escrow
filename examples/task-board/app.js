// SIC read-only task board — data layer (no dependencies, no build step).
// Reads SICEscrow on Base mainnet through public JSON-RPC only. No wallet, no keys.

export const DEFAULT_CONTRACT = "0x6a156bb17046cb941b79ac7691b242163f98a472";
export const DEFAULT_RPCS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.blockpi.network/v1/rpc/public",
];
export const BASESCAN = "https://basescan.org";

// Function selectors (keccak256 of signature, first 4 bytes).
export const SEL = {
  VERSION: "0xffa1ad74",        // VERSION() -> string
  NEXT_TASK_ID: "0xfdc3d8d7",   // nextTaskId() -> uint256
  TOTAL_ESCROWED: "0xf9168231", // totalEscrowed() -> uint256
  GET_TASK: "0x1d65e77e",       // getTask(uint256) -> Task (11 static words)
};

export const STATUS_NAMES = [
  "None", "Open", "Assigned", "Submitted", "Disputed",
  "Accepted", "Refunded", "Resolved", "Cancelled",
];

// Statuses that still have work in flight (open tasks, visually distinct).
export const ACTIVE_STATUSES = new Set(["Open", "Assigned", "Submitted", "Disputed"]);
export const COMPLETED_STATUSES = new Set(["Accepted", "Refunded", "Resolved", "Cancelled"]);

/** Hex left-pad to 32 bytes. */
export function pad32(hex) {
  return hex.replace(/^0x/, "").padStart(64, "0");
}

/** Encode a getTask(uint256) calldata. */
export function encodeGetTask(taskId) {
  const id = BigInt(taskId).toString(16);
  return SEL.GET_TASK + pad32(id);
}

/** Decode a Solidity string return value (offset, length, bytes). */
export function decodeString(hex) {
  const b = hexToBytes(hex);
  if (b.length < 64) throw new Error("short string return");
  const offset = readUint(b, 0);
  const length = Number(readUint(b, Number(offset)));
  const start = Number(offset) + 32;
  if (start + length > b.length) throw new Error("truncated string return");
  return new TextDecoder().decode(b.slice(start, start + length));
}

/** Decode a uint256 return value. */
export function decodeUint(hex) {
  return readUint(hexToBytes(hex), 0);
}

/** Decode the v0.3 Task struct (11 static 32-byte words). */
export function decodeTask(hex) {
  const b = hexToBytes(hex);
  if (b.length < 11 * 32) throw new Error(`short getTask return: ${b.length} bytes`);
  const word = (i) => readUint(b, i * 32);
  const addr = (i) => "0x" + bytesToHex(b.slice(i * 32 + 12, i * 32 + 32));
  const bytes32 = (i) => "0x" + bytesToHex(b.slice(i * 32, i * 32 + 32));
  const statusIndex = Number(word(7));
  return {
    poster: addr(0),
    worker: addr(1),
    amount: word(2),            // remaining locked amount, base units (6 decimals)
    deadline: word(3),
    postedAt: word(4),
    submittedAt: word(5),
    feeBpsSnapshot: Number(word(6)),
    statusIndex,
    status: STATUS_NAMES[statusIndex] ?? `Unknown(${statusIndex})`,
    specHash: bytes32(8),
    resultHash: bytes32(9),
    disputeReasonHash: bytes32(10),
  };
}

export function hexToBytes(hex) {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2) throw new Error("odd hex length");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

export function bytesToHex(bytes) {
  let s = "";
  for (const x of bytes) s += x.toString(16).padStart(2, "0");
  return s;
}

function readUint(b, off) {
  let v = 0n;
  for (let i = 0; i < 32; i++) v = (v << 8n) | BigInt(b[off + i] ?? 0);
  return v;
}

/** USDC has 6 decimals. Exact integer formatting, no floating point. */
export function formatUsdc(baseUnits) {
  const v = BigInt(baseUnits);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function shortAddr(addr) {
  if (!addr) return "";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function formatUtc(unixSeconds) {
  const n = Number(unixSeconds);
  if (!n) return "—";
  return new Date(n * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

/** Human relative time, e.g. "in 2d 4h" or "3h ago". */
export function formatRelative(unixSeconds, nowSeconds = Math.floor(Date.now() / 1000)) {
  const n = Number(unixSeconds);
  if (!n) return "—";
  let diff = n - nowSeconds;
  const future = diff >= 0;
  diff = Math.abs(diff);
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (!d && !h) parts.push(`${m}m`);
  return future ? `in ${parts.join(" ")}` : `${parts.join(" ")} ago`;
}

/** JSON-RPC POST with timeout, retry on 429/5xx/network, and RPC fallback. */
export async function rpcRequest(rpcs, payload, { fetchImpl = fetch, timeoutMs = 15000, retries = 2 } = {}) {
  const list = Array.isArray(rpcs) ? rpcs : [rpcs];
  let lastErr;
  for (const url of list) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
          signal: ctl.signal,
        });
        clearTimeout(timer);
        if (res.status === 429 || res.status >= 500) {
          lastErr = new Error(`HTTP ${res.status} from ${url}`);
          await sleep(300 * (attempt + 1));
          continue;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
        const json = await res.json();
        return Array.isArray(payload) ? json : json.result;
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
        await sleep(300 * (attempt + 1));
      }
    }
  }
  throw lastErr ?? new Error("all RPC endpoints failed");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function byId(batch, id) {
  const hit = batch.find((x) => x.id === id);
  if (!hit) throw new Error(`missing RPC response id ${id}`);
  if (hit.error) throw new Error(`RPC error id ${id}: ${hit.error.message || JSON.stringify(hit.error)}`);
  return hit.result;
}

/**
 * Read the whole board at one pinned block.
 * Uses 3 HTTP requests regardless of task count: blockNumber, batch(v0.3 globals), batch(getTask 1..N).
 * Returns { block, rpc, contract, version, totalEscrowed, tasks }.
 */
export async function fetchTasks({
  rpcs = DEFAULT_RPCS,
  contract = DEFAULT_CONTRACT,
  fetchImpl = fetch,
} = {}) {
  // 1) Find a working RPC and the current block.
  let rpc = null;
  let blockNumber = null;
  let lastErr;
  for (const url of rpcs) {
    try {
      const bn = await rpcRequest([url], { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }, { fetchImpl });
      rpc = url;
      // Stay 2 blocks behind the tip: public RPCs are load-balanced and a
      // freshly reported head may not exist on the node that serves the batch.
      blockNumber = Math.max(1, Number(BigInt(bn)) - 2);
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (rpc === null) throw lastErr ?? new Error("no RPC endpoint reachable");
  const blockTag = "0x" + blockNumber.toString(16);

  // 2) Batch the three globals, pinned to that block.
  const globals = await rpcRequest(rpc, [
    { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: contract, data: SEL.VERSION }, blockTag] },
    { jsonrpc: "2.0", id: 2, method: "eth_call", params: [{ to: contract, data: SEL.NEXT_TASK_ID }, blockTag] },
    { jsonrpc: "2.0", id: 3, method: "eth_call", params: [{ to: contract, data: SEL.TOTAL_ESCROWED }, blockTag] },
  ], { fetchImpl });

  const version = decodeString(byId(globals, 1));
  const nextTaskId = Number(decodeUint(byId(globals, 2)));
  const totalEscrowed = decodeUint(byId(globals, 3));

  // 3) Batch every getTask(1..nextTaskId-1) in one request, same pinned block.
  const taskIds = [];
  for (let id = 1; id < nextTaskId; id++) taskIds.push(id);
  let tasks = [];
  if (taskIds.length) {
    const batch = taskIds.map((id) => ({
      jsonrpc: "2.0", id, method: "eth_call",
      params: [{ to: contract, data: encodeGetTask(id) }, blockTag],
    }));
    const raw = await rpcRequest(rpc, batch, { fetchImpl });
    tasks = taskIds.map((id) => ({ id, ...decodeTask(byId(raw, id)) }));
  }

  return { block: blockNumber, rpc, contract, version, nextTaskId, totalEscrowed, tasks };
}
