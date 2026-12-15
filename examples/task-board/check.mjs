#!/usr/bin/env node
/* Live check for the task board: reads the real contract on Base mainnet and prints exactly what
   the page is expected to show, so the rendering can be verified without a browser and cross-read
   against BaseScan. No dependencies, no wallet, no private key.
     node examples/task-board/check.mjs [--rpc=https://base-rpc.publicnode.com] [--tasks=4]
   Exit code 0 = the values the board would display are all readable. */
import { ABI, decodeTask, decodeString, wordToUint, words, formatToken, STATUS, MAX_FEE_BPS } from './lib/task.js';
import { selector } from './lib/keccak.js';

const DEFAULT_RPCS = [
  'https://mainnet.base.org',
  'https://base-rpc.publicnode.com',
  'https://base.llamarpc.com',
  'https://base.drpc.org',
];
const ARGS = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const CONTRACT = ARGS.contract || '0x6a156bb17046cb941b79ac7691b242163f98a472';
const RPCS = (ARGS.rpc ? [ARGS.rpc] : []).concat(DEFAULT_RPCS);
const BALANCE_OF = selector('balanceOf(address)');

const hexWord = (n) => BigInt(n).toString(16).padStart(64, '0'); // ABI encoding helper (no 0x)
const uint = (hexData) => wordToUint(words(hexData)[0]); // ABI decoding helper
const addrWord = (a) => a.replace(/^0x/, '').toLowerCase().padStart(64, '0');

async function batchCall(rpc, calls) {
  const res = await fetch(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(calls.map((c, id) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to: CONTRACT, data: c.data }, 'latest'] }))),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${rpc}`);
  const out = await res.json();
  if (!Array.isArray(out)) throw new Error(`unexpected reply from ${rpc}`);
  return out.map((r) => {
    if (r.error) throw new Error(`${rpc}: ${r.error.message || r.error.code}`);
    return r.result;
  });
}

let results = null, usedRpc = null, problems = [];
for (const rpc of RPCS) {
  try {
    results = await batchCall(rpc, [
      { name: 'nextTaskId', data: ABI.nextTaskId },
      { name: 'version', data: ABI.version },
      { name: 'feeBps', data: ABI.feeBps },
      { name: 'totalEscrowed', data: ABI.totalEscrowed },
      { name: 'usdc', data: ABI.usdc },
    ]);
    usedRpc = rpc;
    break;
  } catch (e) { problems.push(`${rpc}: ${e.message}`); }
}
if (!usedRpc) { console.error('every RPC endpoint failed:\n  ' + problems.join('\n  ')); process.exit(1); }

const nextTaskId = Number(uint(results[0]));
const version = decodeString(results[1]);
const feeBps = Number(uint(results[2]));
const totalEscrowed = uint(results[3]);
const usdc = '0x' + results[4].slice(-40);

const taskCount = Number(ARGS.tasks ?? Math.max(4, Math.min(nextTaskId - 1, 24)));
const taskCalls = [];
for (let id = 1; id <= taskCount; id++) taskCalls.push({ data: ABI.getTask + hexWord(id) });
let taskWords = [];
try { taskWords = await batchCall(usedRpc, taskCalls); } catch (e) { problems.push(`task batch: ${e.message}`); }
const bal = await batchCall(usedRpc, [{ data: BALANCE_OF + addrWord(CONTRACT) }]).catch(() => null);

console.log(`rpc            ${usedRpc}${problems.length ? '   (tried: ' + problems.length + ' failed first)' : ''}`);
console.log(`contract         ${CONTRACT}`);
console.log(`VERSION          ${version}`);
console.log(`nextTaskId       ${nextTaskId}  -> task ids 1..${nextTaskId - 1} have been created`);
console.log(`feeBps           ${feeBps} (${(feeBps / 100).toFixed(2)}% protocol fee)`);
console.log(`totalEscrowed    ${formatToken(totalEscrowed)} USDC`);
console.log(`USDC token       ${usdc}`);
if (bal) console.log(`contract balance ${formatToken(uint(bal[0]))} USDC held by the escrow`);

console.log('\nid  status      amount        deadline (UTC)        poster              worker              specHash');
let readable = 0;
for (let i = 0; i < taskWords.length; i++) {
  const id = i + 1;
  if (typeof taskWords[i] !== 'string') { console.log(`${String(id).padEnd(3)} (unreadable)`); continue; }
  let t;
  try { t = decodeTask(id, taskWords[i]); } catch (e) { console.log(`${String(id).padEnd(3)} (decode error: ${e.message})`); continue; }
  readable++;
  const deadline = t.deadline ? new Date(Number(t.deadline) * 1000).toISOString().replace('T', ' ').slice(0, 16) : '—';
  console.log(
    `${String(id).padEnd(3)} ${(STATUS[t.status] ?? t.status).padEnd(11)} ${(t.amountText + ' USDC').padEnd(13)} ${deadline.padEnd(21)} ${t.poster.slice(0, 10) + '…' + t.poster.slice(-4)}  ${(t.worker === '0x' + '0'.repeat(40) ? 'unassigned' : t.worker.slice(0, 10) + '…' + t.worker.slice(-4)).padEnd(19)} ${t.specHash.slice(0, 12)}…`
  );
}

const expectations = [
  ['VERSION is readable', version.length > 3],
  ['nextTaskId > 1 (tasks 1..4 exist, as the bounty text says)', nextTaskId > 1],
  ['every getTask call decoded', taskWords.length > 0 && readable === taskWords.length],
  ['every status maps to a known name', readable === 0 || taskWords.every((w, i) => { try { return STATUS.indexOf(decodeTask(i + 1, w).status) > -1; } catch { return false; } })],
  ['fee snapshot within the on-chain MAX_FEE_BPS', readable === 0 || taskWords.every((w, i) => { try { return decodeTask(i + 1, w).feeBpsSnapshot <= MAX_FEE_BPS; } catch { return false; } })],
];
console.log('');
let failed = 0;
for (const [name, ok] of expectations) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
if (problems.length) console.log(`\n  note: ${problems.length} endpoint(s) were skipped before one answered (this is the fallback path working)`);
process.exit(failed ? 1 : 0);