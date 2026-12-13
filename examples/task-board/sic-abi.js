// Zero-dependency ABI encoder/decoder & Multicall3 helpers for SICEscrow v0.3.0 (MIT)

export const DEFAULT_CONTRACT = "0x6a156bb17046cb941b79ac7691b242163f98a472";
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
export const DEFAULT_RPCS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://1rpc.io/base",
];

export const SELECTORS = {
  VERSION: "0xffa1ad74",
  nextTaskId: "0xfdc3d8d7",
  totalEscrowed: "0xf9168231",
  feeBps: "0x24a9d853",
  maxTaskAmount: "0xb77a9548",
  maxTotalEscrowed: "0xc0456d65",
  newTasksPaused: "0xb9ab1187",
  getTask: "0x1d65e77e",
  aggregate3: "0x82ad56cb",
};

export const TOPICS = {
  TaskPosted: "0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96",
  TaskAccepted: "0x47d03e85dde0d36e332c724240e4535e12d93354a8b9d5dd8086d790405bcaeb",
};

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

export const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

export function strip0x(hex) {
  return hex && hex.startsWith("0x") ? hex.slice(2) : hex || "";
}

export function pad32(hexNo0x) {
  return hexNo0x.padStart(64, "0");
}

export function encodeUint256(n) {
  return pad32(BigInt(n).toString(16));
}

export function encodeGetTask(taskId) {
  return SELECTORS.getTask + encodeUint256(taskId);
}

export function decodeUint256(hex, wordIndex = 0) {
  const clean = strip0x(hex);
  const slice = clean.slice(wordIndex * 64, (wordIndex + 1) * 64);
  return slice ? BigInt("0x" + slice) : 0n;
}

export function decodeAddress(hex, wordIndex = 0) {
  const clean = strip0x(hex);
  const slice = clean.slice(wordIndex * 64 + 24, (wordIndex + 1) * 64);
  return "0x" + (slice || "0".repeat(40)).toLowerCase();
}

export function decodeBytes32(hex, wordIndex = 0) {
  const clean = strip0x(hex);
  const slice = clean.slice(wordIndex * 64, (wordIndex + 1) * 64);
  return "0x" + (slice || "0".repeat(64)).toLowerCase();
}

export function decodeString(hex) {
  const clean = strip0x(hex);
  if (clean.length < 128) return "";
  const offsetBytes = Number(BigInt("0x" + clean.slice(0, 64)));
  const lenPos = offsetBytes * 2;
  const strLen = Number(BigInt("0x" + clean.slice(lenPos, lenPos + 64)));
  const dataHex = clean.slice(lenPos + 64, lenPos + 64 + strLen * 2);
  const bytes = new Uint8Array(strLen);
  for (let i = 0; i < strLen; i++) {
    bytes[i] = parseInt(dataHex.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Decode SICEscrow v0.3.0 Task struct (11 static 32-byte words):
 * 0: poster (address)
 * 1: worker (address)
 * 2: amount (uint256)
 * 3: deadline (uint64)
 * 4: postedAt (uint64)
 * 5: submittedAt (uint64)
 * 6: feeBpsSnapshot (uint16)
 * 7: status (uint8)
 * 8: specHash (bytes32)
 * 9: resultHash (bytes32)
 * 10: disputeReasonHash (bytes32)
 */
export function decodeTask(taskId, hex) {
  const clean = strip0x(hex);
  if (clean.length < 11 * 64) {
    throw new Error(`Invalid getTask(${taskId}) return data length: ${clean.length}`);
  }
  const statusId = Number(decodeUint256(clean, 7));
  return {
    id: Number(taskId),
    poster: decodeAddress(clean, 0),
    worker: decodeAddress(clean, 1),
    amountRaw: decodeUint256(clean, 2),
    deadline: Number(decodeUint256(clean, 3)),
    postedAt: Number(decodeUint256(clean, 4)),
    submittedAt: Number(decodeUint256(clean, 5)),
    feeBpsSnapshot: Number(decodeUint256(clean, 6)),
    statusId,
    status: STATUS_NAMES[statusId] || `Unknown(${statusId})`,
    specHash: decodeBytes32(clean, 8),
    resultHash: decodeBytes32(clean, 9),
    disputeReasonHash: decodeBytes32(clean, 10),
  };
}

/**
 * Encode Multicall3.aggregate3((address target, bool allowFailure, bytes callData)[])
 */
export function encodeAggregate3(calls) {
  const n = calls.length;
  const encodedElems = calls.map((c) => {
    const dataNo0x = strip0x(c.callData);
    const byteLen = dataNo0x.length / 2;
    const paddedData = dataNo0x.padEnd(Math.ceil(dataNo0x.length / 64) * 64, "0");
    return (
      pad32(strip0x(c.target).toLowerCase()) +
      encodeUint256(c.allowFailure ? 1 : 0) +
      encodeUint256(96) + // offset to bytes within tuple
      encodeUint256(byteLen) +
      paddedData
    );
  });

  // Top-level: offset to array (32), array length (n), n offsets, then elements
  let head = encodeUint256(32) + encodeUint256(n);
  let curOffset = n * 32;
  for (const el of encodedElems) {
    head += encodeUint256(curOffset);
    curOffset += el.length / 2;
  }
  return SELECTORS.aggregate3 + head + encodedElems.join("");
}

/**
 * Decode Multicall3.aggregate3 return: (bool success, bytes returnData)[]
 */
export function decodeAggregate3(hex) {
  const clean = strip0x(hex);
  const arrOffset = Number(BigInt("0x" + clean.slice(0, 64))) * 2;
  const count = Number(BigInt("0x" + clean.slice(arrOffset, arrOffset + 64)));
  const itemsStart = arrOffset + 64;
  const results = [];
  for (let i = 0; i < count; i++) {
    const relOff = Number(BigInt("0x" + clean.slice(itemsStart + i * 64, itemsStart + (i + 1) * 64))) * 2;
    const elemPos = itemsStart + relOff;
    const success = BigInt("0x" + clean.slice(elemPos, elemPos + 64)) !== 0n;
    const dataRelOff = Number(BigInt("0x" + clean.slice(elemPos + 64, elemPos + 128))) * 2;
    const dataPos = elemPos + dataRelOff;
    const byteLen = Number(BigInt("0x" + clean.slice(dataPos, dataPos + 64)));
    const dataHex = "0x" + clean.slice(dataPos + 64, dataPos + 64 + byteLen * 2);
    results.push({ success, returnData: dataHex });
  }
  return results;
}

export function formatUsdc(rawBigInt) {
  const negative = rawBigInt < 0n;
  const abs = negative ? -rawBigInt : rawBigInt;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  const fracDisplay = frac.length < 2 ? frac.padEnd(2, "0") : frac;
  return `${negative ? "-" : ""}${whole.toLocaleString("en-US")}.${fracDisplay}`;
}

export function formatUtc(unixSec) {
  if (!unixSec) return "—";
  return new Date(unixSec * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");
}

export function formatRelative(unixSec, nowSec = Math.floor(Date.now() / 1000)) {
  if (!unixSec) return "—";
  const diff = unixSec - nowSec;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "left" : "ago";
  if (abs < 60) return `${abs}s ${suffix}`;
  if (abs < 3600) return `${Math.floor(abs / 60)}m ${suffix}`;
  if (abs < 86400) {
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    return `${h}h ${m}m ${suffix}`;
  }
  const d = Math.floor(abs / 86400);
  const h = Math.floor((abs % 86400) / 3600);
  return `${d}d ${h}h ${suffix}`;
}
