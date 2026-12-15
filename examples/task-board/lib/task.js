import { selector } from './keccak.js';

// Function selectors are computed from signatures (see keccak.js self-test), never hardcoded.
export const ABI = {
  nextTaskId: selector('nextTaskId()'),
  getTask: selector('getTask(uint256)'),
  version: selector('VERSION()'),
  feeBps: selector('feeBps()'),
  reviewWindow: selector('reviewWindow()'),
  maxTaskAmount: selector('maxTaskAmount()'),
  maxTotalEscrowed: selector('maxTotalEscrowed()'),
  totalEscrowed: selector('totalEscrowed()'),
  newTasksPaused: selector('newTasksPaused()'),
  usdc: selector('usdc()')
};

export const STATUS = Object.freeze([
  'None', 'Open', 'Assigned', 'Submitted', 'Disputed', 'Accepted', 'Refunded', 'Resolved', 'Cancelled'
]);

// getTask returns a 11-word fixed tuple (verified against the live v0.3.0 deployment):
// poster, worker, amount, deadline, postedAt, submittedAt, feeBpsSnapshot, status,
// specHash, resultHash, disputeReasonHash
export const TASK_FIELDS = 11;
export const MAX_FEE_BPS = 99; // live constant MAX_FEE_BPS

export function words(hexData) {
  const hex = String(hexData).replace(/^0x/i, '');
  if (hex.length % 64 !== 0) throw new Error('malformed ABI word stream: ' + hex.length + ' hex chars');
  const out = [];
  for (let i = 0; i < hex.length; i += 64) out.push(hex.slice(i, i + 64));
  return out;
}

export const wordToAddress = (word) => '0x' + word.slice(24).toLowerCase();
export const wordToUint = (word) => BigInt('0x' + word);

// head/offset + length + body, for `string` return values such as VERSION()
export function decodeString(hexData) {
  const w = words(hexData);
  if (w.length < 2) return '';
  const offsetWords = Number(wordToUint(w[0])) / 32;
  if (!Number.isInteger(offsetWords) || offsetWords < 1 || offsetWords >= w.length) {
    throw new Error('bad string offset ' + w[0]);
  }
  const len = Number(wordToUint(w[offsetWords]));
  const bodyWords = Math.ceil(len / 32);
  const bytes = [];
  for (let i = 0; i < bodyWords; i++) {
    const word = w[offsetWords + 1 + i];
    if (word === undefined) throw new Error('truncated string body');
    for (let k = 0; k < 64; k += 2) bytes.push(parseInt(word.slice(k, k + 2), 16));
  }
  return new TextDecoder().decode(Uint8Array.from(bytes.slice(0, len)));
}

function assertRange(label, value, min, max) {
  if (!(value >= min && value <= max)) throw new Error('decoded ' + label + ' out of range: ' + value);
}

export function decodeTask(taskId, hexData) {
  const w = words(hexData);
  if (w.length !== TASK_FIELDS) {
    throw new Error('task ' + taskId + ': unexpected getTask word count ' + w.length + ' (expected ' + TASK_FIELDS + ')');
  }
  const task = {
    id: taskId,
    poster: wordToAddress(w[0]),
    worker: wordToAddress(w[1]),
    amountRaw: wordToUint(w[2]),
    deadline: Number(wordToUint(w[3])),
    postedAt: Number(wordToUint(w[4])),
    submittedAt: Number(wordToUint(w[5])),
    feeBpsSnapshot: Number(wordToUint(w[6])),
    statusIndex: Number(wordToUint(w[7])),
    specHash: '0x' + w[8],
    resultHash: '0x' + w[9],
    disputeReasonHash: '0x' + w[10]
  };
  assertRange('status', task.statusIndex, 0, STATUS.length - 1);
  assertRange('feeBpsSnapshot', task.feeBpsSnapshot, 0, MAX_FEE_BPS);
  if (task.deadline && task.postedAt && task.deadline < task.postedAt) throw new Error('task ' + taskId + ': deadline precedes postedAt');
  if (task.submittedAt && task.postedAt && task.submittedAt < task.postedAt) throw new Error('task ' + taskId + ': submittedAt precedes postedAt');
  task.status = STATUS[task.statusIndex];
  task.amountText = formatToken(task.amountRaw, 6);
  task.payout = payoutBreakdown(task, 6);
  return task;
}

export function formatToken(rawAmount, decimals = 6) {
  const scale = 10n ** BigInt(decimals);
  const whole = rawAmount / scale;
  const frac = (rawAmount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return whole.toString() + '.' + (frac || '00');
}

// Mirrors the contract's fee maths: net = amount * (10000 - feeBps) / 10000 (integer division).
export function payoutBreakdown(task, decimals = 6) {
  const net = (task.amountRaw * BigInt(10000 - task.feeBpsSnapshot)) / 10000n;
  const fee = task.amountRaw - net;
  return {
    gross: formatToken(task.amountRaw, decimals),
    net: formatToken(net, decimals),
    netRaw: net,
    fee: formatToken(fee, decimals),
    feeBps: task.feeBpsSnapshot
  };
}