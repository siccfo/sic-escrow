/*
 * Minimal, dependency-free ABI helpers for the read-only SIC task board.
 * Only what the board needs: keccak-256 selectors for nextTaskId()/getTask(uint256)
 * and the static decoder for SICEscrow.Task (a tuple of 11 static fields).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SIC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472';
  var CHAIN_ID = 8453;
  var USDC_DECIMALS = 6;

  // Sane default (Base's public RPC) plus fallbacks. The board fails over in order.
  var DEFAULT_RPCS = [
    'https://mainnet.base.org',
    'https://base-rpc.publicnode.com',
    'https://1rpc.io/base',
    'https://base.blockpi.network/v1/rpc/public'
  ];

  // SICEscrow.Status enum, in declaration order.
  var STATUS = [
    { name: 'None', group: 'other' },
    { name: 'Open', group: 'open' },
    { name: 'Assigned', group: 'active' },
    { name: 'Submitted', group: 'active' },
    { name: 'Disputed', group: 'active' },
    { name: 'Accepted', group: 'final' },
    { name: 'Refunded', group: 'final' },
    { name: 'Resolved', group: 'final' },
    { name: 'Cancelled', group: 'final' }
  ];

  /* ---------------------------- keccak-256 ---------------------------- */

  var MASK = (1n << 64n) - 1n;
  var RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
  ];
  // Rotation offsets r[x][y].
  var ROT = [
    [0n, 36n, 3n, 41n, 18n],
    [1n, 44n, 10n, 45n, 2n],
    [62n, 6n, 43n, 15n, 61n],
    [28n, 55n, 25n, 21n, 56n],
    [27n, 20n, 39n, 8n, 14n]
  ];

  function rotl(x, n) {
    n = Number(n);
    if (n === 0) return x;
    return ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK;
  }

  function keccakF(state) {
    var B = new Array(25);
    for (var round = 0; round < 24; round++) {
      var C = new Array(5), D = new Array(5);
      for (var x = 0; x < 5; x++) {
        C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
      }
      for (x = 0; x < 5; x++) {
        D[x] = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
      }
      for (var i = 0; i < 25; i++) state[i] ^= D[i % 5];
      for (x = 0; x < 5; x++) {
        for (var y = 0; y < 5; y++) {
          B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(state[x + 5 * y], ROT[x][y]);
        }
      }
      for (y = 0; y < 5; y++) {
        for (x = 0; x < 5; x++) {
          var idx = x + 5 * y;
          state[idx] = B[idx] ^ ((~B[(x + 1) % 5 + 5 * y] & MASK) & B[(x + 2) % 5 + 5 * y]);
        }
      }
      state[0] ^= RC[round];
    }
  }

  function keccak256Bytes(input) {
    var bytes = input instanceof Uint8Array
      ? input
      : new TextEncoder().encode(String(input));
    var rate = 136;
    var state = new Array(25);
    for (var i = 0; i < 25; i++) state[i] = 0n;
    var blocks = Math.floor(bytes.length / rate) + 1;
    var padded = new Uint8Array(blocks * rate);
    padded.set(bytes);
    padded[bytes.length] ^= 0x01; // Keccak padding (domain byte 0x01, not SHA3's 0x06)
    padded[padded.length - 1] ^= 0x80;
    for (var off = 0; off < padded.length; off += rate) {
      for (i = 0; i < rate / 8; i++) {
        var lane = 0n;
        for (var j = 0; j < 8; j++) {
          lane |= BigInt(padded[off + i * 8 + j]) << BigInt(8 * j);
        }
        state[i] ^= lane;
      }
      keccakF(state);
    }
    var out = new Uint8Array(32);
    for (i = 0; i < 4; i++) {
      var laneOut = state[i];
      for (j = 0; j < 8; j++) {
        out[i * 8 + j] = Number(laneOut & 0xffn);
        laneOut >>= 8n;
      }
    }
    return out;
  }

  function bytesToHex(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
    return s;
  }

  function keccak256Hex(input) {
    return '0x' + bytesToHex(keccak256Bytes(input));
  }

  function selector(signature) {
    return keccak256Hex(signature).slice(0, 10);
  }

  var NEXT_TASK_ID_SELECTOR = selector('nextTaskId()');
  var GET_TASK_SELECTOR = selector('getTask(uint256)');

  function toWord(value) {
    return BigInt(value).toString(16).padStart(64, '0');
  }

  function encodeNextTaskId() {
    return NEXT_TASK_ID_SELECTOR;
  }

  function encodeGetTask(id) {
    return GET_TASK_SELECTOR + toWord(id);
  }

  /* ------------------------------ decoding ------------------------------ */

  function hexToBytes(hex) {
    if (typeof hex !== 'string' || hex.slice(0, 2) !== '0x') return null;
    var body = hex.slice(2);
    if (body.length % 2 !== 0) return null;
    var out = new Uint8Array(body.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(body.substr(i * 2, 2), 16);
    return out;
  }

  function wordBig(bytes, i) {
    var s = '0x' + bytesToHex(bytes.subarray(i * 32, i * 32 + 32));
    return BigInt(s);
  }

  function wordAddress(bytes, i) {
    return '0x' + bytesToHex(bytes.subarray(i * 32 + 12, i * 32 + 32));
  }

  function wordBytes32(bytes, i) {
    return '0x' + bytesToHex(bytes.subarray(i * 32, i * 32 + 32));
  }

  /**
   * Decode the 11-field SICEscrow.Task tuple returned by getTask(uint256).
   * All fields are static, so the return data is 11 ABI words in declaration order:
   *   poster, worker, amount, deadline, postedAt, submittedAt,
   *   feeBpsSnapshot, status, specHash, resultHash, disputeReasonHash
   */
  function decodeTask(hex) {
    var bytes = hexToBytes(hex);
    if (!bytes || bytes.length < 11 * 32) return null;
    return {
      poster: wordAddress(bytes, 0),
      worker: wordAddress(bytes, 1),
      amount: wordBig(bytes, 2),
      deadline: Number(wordBig(bytes, 3)),
      postedAt: Number(wordBig(bytes, 4)),
      submittedAt: Number(wordBig(bytes, 5)),
      feeBpsSnapshot: Number(wordBig(bytes, 6)),
      status: Number(wordBig(bytes, 7)),
      specHash: wordBytes32(bytes, 8),
      resultHash: wordBytes32(bytes, 9),
      disputeReasonHash: wordBytes32(bytes, 10)
    };
  }

  /* ------------------------------ formatting ------------------------------ */

  function formatUnitsExact(value, decimals) {
    var negative = value < 0n;
    var v = negative ? -value : value;
    var base = 10n ** BigInt(decimals);
    var whole = v / base;
    var frac = (v % base).toString().padStart(decimals, '0');
    return (negative ? '-' : '') + whole.toString() + (decimals > 0 ? '.' + frac : '');
  }

  function formatUsdc(value) {
    var s = formatUnitsExact(value, USDC_DECIMALS);
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }

  function shortHex(hex, head, tail) {
    if (typeof hex !== 'string') return '';
    head = head || 6; tail = tail || 4;
    if (hex.length <= head + tail + 1) return hex;
    return hex.slice(0, head) + '\u2026' + hex.slice(-tail);
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  /** "2026-12-16 15:33 UTC" from a unix timestamp in seconds. */
  function formatUtc(unixSeconds) {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '\u2014';
    var d = new Date(unixSeconds * 1000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ' UTC';
  }

  /** Relative time to/from now in seconds: "in 2d 4h", "3h ago", "just now". */
  function relativeTime(unixSeconds, nowMs) {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '\u2014';
    var now = (nowMs === undefined ? Date.now() : nowMs) / 1000;
    var diff = unixSeconds - now;
    var future = diff > 0;
    var abs = Math.abs(diff);
    if (abs < 45) return future ? 'in a moment' : 'just now';
    if (abs < 60) return future ? 'in ' + Math.round(abs) + 's' : Math.round(abs) + 's ago';
    var units = [['d', 86400], ['h', 3600], ['m', 60]];
    var parts = [];
    for (var i = 0; i < units.length && parts.length < 2; i++) {
      var n = Math.floor(abs / units[i][1]);
      if (n > 0) {
        parts.push(n + units[i][0]);
        abs -= n * units[i][1];
      }
    }
    if (parts.length === 0) parts.push('0m');
    var text = parts.join(' ');
    return future ? 'in ' + text : text + ' ago';
  }

  return {
    CONTRACT: CONTRACT,
    CHAIN_ID: CHAIN_ID,
    USDC_DECIMALS: USDC_DECIMALS,
    DEFAULT_RPCS: DEFAULT_RPCS,
    STATUS: STATUS,
    NEXT_TASK_ID_SELECTOR: NEXT_TASK_ID_SELECTOR,
    GET_TASK_SELECTOR: GET_TASK_SELECTOR,
    keccak256Bytes: keccak256Bytes,
    keccak256Hex: keccak256Hex,
    selector: selector,
    encodeNextTaskId: encodeNextTaskId,
    encodeGetTask: encodeGetTask,
    decodeTask: decodeTask,
    formatUnitsExact: formatUnitsExact,
    formatUsdc: formatUsdc,
    shortHex: shortHex,
    formatUtc: formatUtc,
    relativeTime: relativeTime
  };
});
