// SPDX-License-Identifier: MIT
// Pure decoding helpers for SICEscrow.getTask(). No dependencies, no DOM.
// Works in the browser and in Node (used by the offline test suite).

export const STATUS_NAMES = {
  0: 'None',
  1: 'Open',
  2: 'Assigned',
  3: 'Submitted',
  4: 'Disputed',
  5: 'Accepted',
  6: 'Refunded',
  7: 'Resolved',
  8: 'Cancelled',
};

export const STATUS_FILTER_ORDER = [
  'Open',
  'Assigned',
  'Submitted',
  'Disputed',
  'Accepted',
  'Refunded',
  'Resolved',
  'Cancelled',
  'None',
];

const WORD_HEX = 64;

export function stripHex(value) {
  if (typeof value !== 'string' || !value.startsWith('0x')) {
    throw new Error('expected a 0x-prefixed hex string');
  }
  const body = value.slice(2);
  if (body.length % WORD_HEX !== 0) {
    throw new Error(`hex payload is not word-aligned (${body.length} chars)`);
  }
  return body;
}

export function wordCount(value) {
  return stripHex(value).length / WORD_HEX;
}

function wordAt(body, index) {
  return body.slice(index * WORD_HEX, (index + 1) * WORD_HEX);
}

export function decodeUint(hex) {
  const body = stripHex(hex);
  if (body.length !== WORD_HEX) throw new Error('expected a single word');
  return BigInt(`0x${body}`);
}

export function decodeString(hex) {
  const body = stripHex(hex);
  const offsetWords = Number(BigInt(`0x${wordAt(body, 0)}`)) / 32;
  const length = Number(BigInt(`0x${wordAt(body, offsetWords)}`));
  const dataStart = (offsetWords + 1) * WORD_HEX;
  const raw = body.slice(dataStart, dataStart + length * 2);
  if (raw.length !== length * 2) throw new Error('string data is shorter than its declared length');
  // UTF-8 decode without depending on Buffer
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) bytes[i] = parseInt(raw.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(bytes);
}

function addressFromWord(word) {
  return `0x${word.slice(24)}`;
}

function bytes32FromWord(word) {
  return `0x${word}`;
}

// Two layouts exist on Base mainnet:
//   v0.3.0 (deployed at 0x6a15...a472) -> 11 words, with uint16 feeBpsSnapshot before status
//   the struct in the main-branch Solidity source -> 10 words, no feeBpsSnapshot
// Reading the 11-word payload with the 10-word layout silently shifts every field after
// feeBpsSnapshot, which is exactly how a status of 5 (Accepted) turns into a bogus 50.
export function decodeTask(hex) {
  const body = stripHex(hex);
  const count = body.length / WORD_HEX;

  if (count !== 10 && count !== 11) {
    throw new Error(`unexpected getTask payload: ${count} words (expected 10 or 11)`);
  }

  const hasFeeSnapshot = count === 11;
  const i = (n) => (hasFeeSnapshot ? n + 1 : n);

  const statusValue = Number(BigInt(`0x${wordAt(body, i(6))}`));
  const feeBpsSnapshot = hasFeeSnapshot ? Number(BigInt(`0x${wordAt(body, 6)}`)) : null;

  return {
    layout: hasFeeSnapshot ? 'v0.3.0 (11 words)' : 'legacy (10 words)',
    poster: addressFromWord(wordAt(body, 0)),
    worker: addressFromWord(wordAt(body, 1)),
    amount: BigInt(`0x${wordAt(body, 2)}`),
    deadline: Number(BigInt(`0x${wordAt(body, 3)}`)),
    postedAt: Number(BigInt(`0x${wordAt(body, 4)}`)),
    submittedAt: Number(BigInt(`0x${wordAt(body, 5)}`)),
    feeBpsSnapshot,
    status: statusValue,
    statusName: STATUS_NAMES[statusValue] ?? `Unknown(${statusValue})`,
    statusKnown: Object.prototype.hasOwnProperty.call(STATUS_NAMES, statusValue),
    specHash: bytes32FromWord(wordAt(body, i(7))),
    resultHash: bytes32FromWord(wordAt(body, i(8))),
    disputeReasonHash: bytes32FromWord(wordAt(body, i(9))),
  };
}

export function formatUsdc(amount, decimals = 6) {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const fracText = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  const text = fracText ? `${whole}.${fracText}` : `${whole}`;
  return `${negative ? '-' : ''}${text}`;
}

export function formatUtc(timestampSeconds) {
  if (!timestampSeconds) return '—';
  return `${new Date(timestampSeconds * 1000).toISOString().replace('.000Z', 'Z')}`;
}

export function formatRelative(timestampSeconds, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!timestampSeconds) return '—';
  let delta = timestampSeconds - nowSeconds;
  const future = delta > 0;
  delta = Math.abs(delta);

  const units = [
    [31536000, 'y'],
    [2592000, 'd'],
    [86400, 'd'],
    [3600, 'h'],
    [60, 'm'],
  ];

  let text = `${delta}s`;
  for (const [size, label] of units) {
    if (delta >= size) {
      const value = Math.floor(delta / size);
      const rest = Math.floor((delta % size) / (size === 2592000 ? 86400 : size === 86400 ? 3600 : size === 3600 ? 60 : 1));
      text = rest > 0 && size !== 31536000 ? `${value}${label} ${rest}${size === 2592000 || size === 86400 ? 'h' : size === 3600 ? 'm' : 's'}` : `${value}${label}`;
      break;
    }
  }

  return future ? `${text} left` : `${text} ago`;
}

export function isOpenStatus(statusName) {
  return statusName === 'Open' || statusName === 'Assigned';
}
