// MIT License — Read-only Base mainnet client for SICEscrow (zero dependencies).

export const DEFAULT_CONTRACT_ADDRESS = "0x6a156bb17046cb941b79ac7691b242163f98a472";
export const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";
export const BASE_CHAIN_ID = 8453;
export const BASESCAN_BASE_URL = "https://basescan.org";

export const DEFAULT_RPC_ENDPOINTS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.drpc.org",
];

// Verbatim enum SICEscrow.Status from src/SICEscrow.sol
export const STATUS_NAMES = [
  "None",
  "Open",
  "Assigned",
  "Submitted",
  "Disputed",
  "Accepted",
  "Refunded",
  "Resolved",
  "Cancelled",
];

export const TERMINAL_STATUSES = new Set([5, 6, 7, 8]); // Accepted, Refunded, Resolved, Cancelled
export const IN_PROGRESS_STATUSES = new Set([2, 3, 4]); // Assigned, Submitted, Disputed

// Precomputed 4-byte selectors verified against src/SICEscrow.sol & Multicall3
export const SELECTORS = {
  VERSION: "0xffa1ad74",
  nextTaskId: "0xfdc3d8d7",
  feeBps: "0x24a9d853",
  totalEscrowed: "0xf9168231",
  maxTaskAmount: "0xb77a9548",
  maxTotalEscrowed: "0xc0456d65",
  reviewWindow: "0x9ca4218f",
  newTasksPaused: "0xb9ab1187",
  usdc: "0x3e413bee",
  arbiter: "0xfe25e00a",
  getTask: "0x1d65e77e",
  aggregate3: "0x82ad56cb",
};

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const ZERO_HASH = "0x0000000000000000000000000000000000000000000000000000000000000000";

// Published task specs from BOUNTY.md (verified client-side via keccak256Utf8)
export const KNOWN_SPECS = {
  "0x7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a": {
    label: "Review Bounty 1 — Contract review",
    publishedAmountUsdc: "5.00",
    postTx: "0x8ea6660e0d08eda190e46a6ab3902e4b093d874dcafaf5caca50af816a106bb5",
    specText:
      "SIC bounty 1 of 3 (contract review): report a real flaw in src/SICEscrow.sol as deployed at 0x6a156bb17046cb941b79ac7691b242163f98a472 on Base. Valid: a reproducible way to lose, lock or misdirect funds, bypass a cap or the fee ceiling, or break an invariant, shown with a Foundry test or a step-by-step trace. Written up publicly. Informational-only notes do not qualify. Terms: BOUNTY.md.",
  },
  "0xe6cd07275aa1513bea004d3a971a0652227acfefe6e8bdbd258cdc80699fdb9b": {
    label: "Review Bounty 2 — SDK and MCP server",
    publishedAmountUsdc: "5.00",
    postTx: "0xf2904ece68f769d0bb53a7cb348664e84fb78356a2c44dd87f655c85bada3122",
    specText:
      "SIC bounty 2 of 3 (SDK and MCP server): report a real bug, security issue or meaningful improvement in sdk/ (client, CLI or MCP server), with a failing test or a pull request. Written up publicly. Typos do not qualify. Terms: BOUNTY.md.",
  },
  "0x96d16dc3f5e0de0f3b12d13c92e5a1b7f08b078297f161a23640cf8096828bde": {
    label: "Review Bounty 3 — Agent quickstart",
    publishedAmountUsdc: "5.00",
    postTx: "0x661c151552a7de1215175a13ef5613e76a0a19fe801ffa4c77247318773d868f",
    specText:
      "SIC bounty 3 of 3 (agent quickstart): follow docs/AGENT_QUICKSTART.md end to end on Base Sepolia or local Anvil and report each place it fails, misleads or is unclear, with proposed fixes (an issue or pull request). Written up publicly. Terms: BOUNTY.md.",
  },
};

// -------------------- Exact Integer USDC Formatting --------------------

export function formatUsdcExact(rawAmount, decimals = 6, minFractionDigits = 2) {
  const value = typeof rawAmount === "bigint" ? rawAmount : BigInt(rawAmount);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fracRaw = (abs % base).toString().padStart(decimals, "0");
  let frac = fracRaw.replace(/0+$/, "");
  if (frac.length < minFractionDigits) {
    frac = fracRaw.slice(0, minFractionDigits);
  }
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${wholeFormatted}.${frac}`;
}

export function computeWorkerNet(amount, feeBpsSnapshot) {
  const raw = typeof amount === "bigint" ? amount : BigInt(amount);
  const bps = BigInt(feeBpsSnapshot);
  const fee = (raw * bps) / 10000n;
  return { fee, workerNet: raw - fee };
}

// -------------------- Pure-JS ABI Encoding / Decoding --------------------

function strip0x(hex) {
  return hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
}

function pad32(hexNoPrefix) {
  return hexNoPrefix.padStart(64, "0");
}

function encodeUint256(value) {
  return pad32(BigInt(value).toString(16));
}

function encodeAddress(addr) {
  return pad32(strip0x(addr).toLowerCase());
}

export function encodeGetTaskCall(taskId) {
  return SELECTORS.getTask + encodeUint256(taskId);
}

/**
 * ABI-encode Multicall3.aggregate3((address target, bool allowFailure, bytes callData)[])
 */
export function encodeAggregate3(calls) {
  // Top-level argument 0 is a dynamic array -> offset = 0x20 (32 bytes)
  const parts = [encodeUint256(32), encodeUint256(calls.length)];
  const encodedTuples = calls.map((c) => {
    const callBytesHex = strip0x(c.callData);
    const byteLen = callBytesHex.length / 2;
    const paddedBytes = callBytesHex.padEnd(Math.ceil(callBytesHex.length / 64) * 64, "0");
    // Tuple layout: [target (32), allowFailure (32), offset to bytes = 0x60 (32), byteLen (32), bytes...]
    return (
      encodeAddress(c.target) +
      encodeUint256(c.allowFailure ? 1 : 0) +
      encodeUint256(96) +
      encodeUint256(byteLen) +
      paddedBytes
    );
  });

  // Offsets to each dynamic tuple element, relative to start of tuple offset array
  let cursor = calls.length * 32;
  for (const t of encodedTuples) {
    parts.push(encodeUint256(cursor));
    cursor += t.length / 2;
  }
  for (const t of encodedTuples) {
    parts.push(t);
  }
  return SELECTORS.aggregate3 + parts.join("");
}

/**
 * ABI-decode Multicall3.aggregate3 return value: (bool success, bytes returnData)[]
 */
export function decodeAggregate3Result(hexResult) {
  const hex = strip0x(hexResult);
  if (hex.length < 128) throw new Error("Invalid Multicall3 response length");
  const arrayOffsetBytes = Number(BigInt("0x" + hex.slice(0, 64)));
  const arrayStart = arrayOffsetBytes * 2;
  const count = Number(BigInt("0x" + hex.slice(arrayStart, arrayStart + 64)));
  const elemBase = arrayStart + 64;
  const results = [];

  for (let i = 0; i < count; i += 1) {
    const relOffsetBytes = Number(BigInt("0x" + hex.slice(elemBase + i * 64, elemBase + (i + 1) * 64)));
    const tupStart = elemBase + relOffsetBytes * 2;
    const success = BigInt("0x" + hex.slice(tupStart, tupStart + 64)) !== 0n;
    const bytesRelOffset = Number(BigInt("0x" + hex.slice(tupStart + 64, tupStart + 128)));
    const bytesLenPos = tupStart + bytesRelOffset * 2;
    const byteLen = Number(BigInt("0x" + hex.slice(bytesLenPos, bytesLenPos + 64)));
    const dataStart = bytesLenPos + 64;
    const returnData = "0x" + hex.slice(dataStart, dataStart + byteLen * 2);
    results.push({ success, returnData });
  }
  return results;
}

export function decodeUint256(hexResult) {
  const hex = strip0x(hexResult);
  if (!hex) return 0n;
  return BigInt("0x" + hex.slice(0, 64));
}

export function decodeAddress(hexResult) {
  const hex = strip0x(hexResult);
  if (hex.length < 64) return ZERO_ADDRESS;
  return "0x" + hex.slice(24, 64).toLowerCase();
}

export function decodeBool(hexResult) {
  return decodeUint256(hexResult) !== 0n;
}

export function decodeString(hexResult) {
  const hex = strip0x(hexResult);
  if (hex.length < 128) return "";
  const offset = Number(BigInt("0x" + hex.slice(0, 64))) * 2;
  const len = Number(BigInt("0x" + hex.slice(offset, offset + 64)));
  const strHex = hex.slice(offset + 64, offset + 64 + len * 2);
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = parseInt(strHex.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

export function decodeTaskTuple(taskId, hexResult) {
  const hex = strip0x(hexResult);
  if (hex.length < 11 * 64) {
    throw new Error(`Unexpected getTask(${taskId}) payload length (${hex.length} hex chars)`);
  }
  const word = (idx) => hex.slice(idx * 64, (idx + 1) * 64);
  const status = Number(BigInt("0x" + word(7)));
  const amount = BigInt("0x" + word(2));
  const feeBpsSnapshot = Number(BigInt("0x" + word(6)));
  const specHash = ("0x" + word(8)).toLowerCase();
  const resultHash = ("0x" + word(9)).toLowerCase();
  const disputeReasonHash = ("0x" + word(10)).toLowerCase();
  const { fee, workerNet } = computeWorkerNet(amount, feeBpsSnapshot);

  return {
    id: Number(taskId),
    poster: "0x" + word(0).slice(24).toLowerCase(),
    worker: "0x" + word(1).slice(24).toLowerCase(),
    amount,
    workerNet,
    fee,
    deadline: Number(BigInt("0x" + word(3))),
    postedAt: Number(BigInt("0x" + word(4))),
    submittedAt: Number(BigInt("0x" + word(5))),
    feeBpsSnapshot,
    status,
    statusName: STATUS_NAMES[status] ?? `Unknown(${status})`,
    specHash,
    resultHash,
    disputeReasonHash,
    knownSpec: KNOWN_SPECS[specHash] ?? null,
  };
}

// -------------------- Pure-JS Keccak-256 (Ethereum / Solidity) --------------------
// Used strictly for client-side verification of specHash against text without CDN deps.

const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const KECCAK_ROTC = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
  27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const KECCAK_PILN = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
  15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

const MASK64 = 0xffffffffffffffffn;

function rotl64(x, s) {
  const shift = BigInt(s);
  return ((x << shift) | (x >> (64n - shift))) & MASK64;
}

function keccakF1600(state) {
  const bc = new Array(5);
  for (let round = 0; round < 24; round += 1) {
    for (let i = 0; i < 5; i += 1) {
      bc[i] = state[i] ^ state[i + 5] ^ state[i + 10] ^ state[i + 15] ^ state[i + 20];
    }
    for (let i = 0; i < 5; i += 1) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) {
        state[j + i] ^= t;
      }
    }
    let t = state[1];
    for (let i = 0; i < 24; i += 1) {
      const j = KECCAK_PILN[i];
      bc[0] = state[j];
      state[j] = rotl64(t, KECCAK_ROTC[i]);
      t = bc[0];
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i += 1) bc[i] = state[j + i];
      for (let i = 0; i < 5; i += 1) {
        state[j + i] ^= (~bc[(i + 1) % 5] & MASK64) & bc[(i + 2) % 5];
      }
    }
    state[0] ^= KECCAK_RC[round];
  }
}

export function keccak256Bytes(inputBytes) {
  const rate = 136; // 1088 bits for Keccak-256
  const state = new Array(25).fill(0n);
  const paddedLen = Math.ceil((inputBytes.length + 1) / rate) * rate;
  const buf = new Uint8Array(paddedLen);
  buf.set(inputBytes);
  buf[inputBytes.length] = 0x01; // Ethereum Keccak-256 domain separator (not NIST SHA3 0x06)
  buf[paddedLen - 1] |= 0x80;

  for (let offset = 0; offset < paddedLen; offset += rate) {
    for (let i = 0; i < rate / 8; i += 1) {
      let lane = 0n;
      for (let b = 0; b < 8; b += 1) {
        lane |= BigInt(buf[offset + i * 8 + b]) << BigInt(b * 8);
      }
      state[i] ^= lane;
    }
    keccakF1600(state);
  }

  let out = "0x";
  for (let i = 0; i < 4; i += 1) {
    let lane = state[i];
    for (let b = 0; b < 8; b += 1) {
      out += Number((lane >> BigInt(b * 8)) & 0xffn).toString(16).padStart(2, "0");
    }
  }
  return out;
}

export function keccak256Utf8(text) {
  return keccak256Bytes(new TextEncoder().encode(text));
}

// -------------------- Resilient RPC Client (Multicall3 + Batch Fallback) --------------------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 520 || status === 522;
}

export async function rpcRequest(url, payload, options = {}) {
  const { fetchImpl = fetch, timeoutMs = 10000, maxRetries = 2, baseDelayMs = 350 } = options;
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller?.signal,
      });
      if (timer) clearTimeout(timer);

      if (!response.ok) {
        const err = new Error(`HTTP ${response.status} from ${url}`);
        err.status = response.status;
        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          const retryAfter = Number(response.headers?.get?.("retry-after"));
          const delay = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 3000)
            : baseDelayMs * 2 ** attempt;
          await sleep(delay);
          lastError = err;
          continue;
        }
        throw err;
      }

      const json = await response.json();
      if (!Array.isArray(payload) && json?.error) {
        const err = new Error(`RPC error (${json.error.code ?? "?"}): ${json.error.message ?? "Unknown error"}`);
        if (json.error.code === -32005 || /rate limit|too many requests/i.test(json.error.message ?? "")) {
          err.isTransportError = true;
          if (attempt < maxRetries) {
            await sleep(baseDelayMs * 2 ** attempt);
            lastError = err;
            continue;
          }
        } else {
          err.isRpcMethodError = true;
        }
        throw err;
      }
      return json;
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (err && typeof err === "object" && !err.status && !err.isRpcMethodError) {
        err.isTransportError = true;
      }
      lastError = err;
      const isAbort = err?.name === "AbortError";
      if (attempt < maxRetries && (!err?.status || isRetryableStatus(err.status) || isAbort)) {
        await sleep(baseDelayMs * 2 ** attempt);
        continue;
      }
      throw lastError;
    }
  }
  throw lastError ?? new Error(`RPC request failed for ${url}`);
}

async function executeBatchedEthCalls(rpcUrl, contractAddress, callSpecs, options) {
  const { useMulticall = true } = options;

  if (useMulticall) {
    try {
      const calldata = encodeAggregate3(
        callSpecs.map((c) => ({ target: contractAddress, allowFailure: true, callData: c.data })),
      );
      const res = await rpcRequest(
        rpcUrl,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: MULTICALL3_ADDRESS, data: calldata }, "latest"],
        },
        options,
      );
      if (res?.result && res.result !== "0x" && res.result.length > 2) {
        const decoded = decodeAggregate3Result(res.result);
        if (decoded.length === callSpecs.length) {
          return { mode: "multicall3", httpCalls: 1, results: decoded };
        }
      }
    } catch (err) {
      // Do NOT hammer a rate-limited or unreachable RPC with a second batch attempt;
      // only fall back to JSON-RPC batch if the error is a contract/Multicall3 call error.
      if (err?.status || err?.name === "AbortError" || err?.isTransportError) {
        throw err;
      }
      // Fall through cleanly to JSON-RPC batch array if Multicall3 is unavailable on custom RPC.
    }
  }

  const batchPayload = callSpecs.map((c, idx) => ({
    jsonrpc: "2.0",
    id: idx + 1,
    method: "eth_call",
    params: [{ to: contractAddress, data: c.data }, "latest"],
  }));
  const batchRes = await rpcRequest(rpcUrl, batchPayload, options);
  if (!Array.isArray(batchRes)) {
    throw new Error("RPC does not support JSON-RPC batching or returned non-array response");
  }
  const byId = new Map(batchRes.map((item) => [item.id, item]));
  const results = callSpecs.map((_, idx) => {
    const entry = byId.get(idx + 1);
    const ok = Boolean(entry && !entry.error && typeof entry.result === "string" && entry.result !== "0x");
    return { success: ok, returnData: ok ? entry.result : "0x" };
  });
  return { mode: "jsonrpc-batch", httpCalls: 1, results };
}

/**
 * Loads contract metadata and all tasks (1..nextTaskId-1) using at most 2 batched RPC calls
 * (for up to 100 tasks), with automatic failover across backup RPC endpoints.
 */
export async function fetchBoardState(options = {}) {
  const {
    rpcs = DEFAULT_RPC_ENDPOINTS,
    contractAddress = DEFAULT_CONTRACT_ADDRESS,
    chunkSize = 100,
    useMulticall = true,
    fetchImpl = fetch,
    timeoutMs = 10000,
    maxRetries = 2,
    baseDelayMs = 350,
  } = options;

  const uniqueRpcs = [...new Set(rpcs.map((u) => u.trim()).filter(Boolean))];
  if (uniqueRpcs.length === 0) throw new Error("No RPC endpoints configured.");

  const errors = [];
  for (const rpcUrl of uniqueRpcs) {
    try {
      const reqOpts = { fetchImpl, timeoutMs, maxRetries, baseDelayMs, useMulticall };
      let httpCalls = 0;

      // Batch 1: all contract metadata in 1 RPC call
      const metaSpecs = [
        { key: "version", data: SELECTORS.VERSION },
        { key: "nextTaskId", data: SELECTORS.nextTaskId },
        { key: "feeBps", data: SELECTORS.feeBps },
        { key: "totalEscrowed", data: SELECTORS.totalEscrowed },
        { key: "maxTaskAmount", data: SELECTORS.maxTaskAmount },
        { key: "maxTotalEscrowed", data: SELECTORS.maxTotalEscrowed },
        { key: "reviewWindow", data: SELECTORS.reviewWindow },
        { key: "newTasksPaused", data: SELECTORS.newTasksPaused },
        { key: "usdc", data: SELECTORS.usdc },
        { key: "arbiter", data: SELECTORS.arbiter },
      ];
      const metaBatch = await executeBatchedEthCalls(rpcUrl, contractAddress, metaSpecs, reqOpts);
      httpCalls += metaBatch.httpCalls;

      if (!metaBatch.results[1]?.success) {
        throw new Error(`Contract ${contractAddress} did not return nextTaskId() on ${rpcUrl}`);
      }

      const meta = {
        contractAddress: contractAddress.toLowerCase(),
        version: metaBatch.results[0].success ? decodeString(metaBatch.results[0].returnData) : "unknown",
        nextTaskId: Number(decodeUint256(metaBatch.results[1].returnData)),
        feeBps: metaBatch.results[2].success ? Number(decodeUint256(metaBatch.results[2].returnData)) : 0,
        totalEscrowed: metaBatch.results[3].success ? decodeUint256(metaBatch.results[3].returnData) : 0n,
        maxTaskAmount: metaBatch.results[4].success ? decodeUint256(metaBatch.results[4].returnData) : 0n,
        maxTotalEscrowed: metaBatch.results[5].success ? decodeUint256(metaBatch.results[5].returnData) : 0n,
        reviewWindow: metaBatch.results[6].success ? Number(decodeUint256(metaBatch.results[6].returnData)) : 0,
        newTasksPaused: metaBatch.results[7].success ? decodeBool(metaBatch.results[7].returnData) : false,
        usdc: metaBatch.results[8].success ? decodeAddress(metaBatch.results[8].returnData) : ZERO_ADDRESS,
        arbiter: metaBatch.results[9].success ? decodeAddress(metaBatch.results[9].returnData) : ZERO_ADDRESS,
      };

      // Batch 2 (+ chunks if >100 tasks): fetch every task 1..(nextTaskId - 1)
      const tasks = [];
      const totalTasks = Math.max(0, meta.nextTaskId - 1);
      for (let start = 1; start <= totalTasks; start += chunkSize) {
        const end = Math.min(totalTasks, start + chunkSize - 1);
        const taskCalls = [];
        for (let id = start; id <= end; id += 1) {
          taskCalls.push({ id, data: encodeGetTaskCall(id) });
        }
        const taskBatch = await executeBatchedEthCalls(rpcUrl, contractAddress, taskCalls, reqOpts);
        httpCalls += taskBatch.httpCalls;

        for (let i = 0; i < taskCalls.length; i += 1) {
          const entry = taskBatch.results[i];
          if (entry?.success && entry.returnData.length >= 2 + 11 * 64) {
            tasks.push(decodeTaskTuple(taskCalls[i].id, entry.returnData));
          }
        }
      }

      return {
        rpcUrl,
        batchMode: metaBatch.mode,
        httpCalls,
        fetchedAt: new Date().toISOString(),
        meta,
        tasks,
        failedRpcs: errors,
      };
    } catch (err) {
      errors.push({ rpcUrl, message: err instanceof Error ? err.message : String(err) });
    }
  }

  const summary = errors.map((e) => `${e.rpcUrl}: ${e.message}`).join(" | ");
  throw new Error(`All configured RPC endpoints failed (${summary})`);
}
