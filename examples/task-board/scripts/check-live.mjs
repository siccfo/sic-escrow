// SPDX-License-Identifier: MIT
// Manual/CI check against the live contract on Base mainnet.
// Reads the same calls the page makes, prints the board as text, and fails loudly if
// anything does not decode. Run: node examples/task-board/scripts/check-live.mjs

import { createRpc } from '../assets/rpc.mjs';
import { decodeTask, decodeUint, decodeString, formatUsdc, formatUtc, isOpenStatus } from '../assets/decode.mjs';

const CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472';
const SELECTOR = {
  nextTaskId: '0xfdc3d8d7',
  getTask: '0x1d65e77e',
  version: '0xffa1ad74',
  totalEscrowed: '0xf9168231',
};

const rpc = createRpc({ onNotice: (message) => console.warn(`[notice] ${message}`) });

const meta = await rpc.ethCallMany([
  { to: CONTRACT, data: SELECTOR.version },
  { to: CONTRACT, data: SELECTOR.nextTaskId },
  { to: CONTRACT, data: SELECTOR.totalEscrowed },
]);

const version = decodeString(meta[0].result);
const nextId = decodeUint(meta[1].result);
const escrowed = decodeUint(meta[2].result);

console.log(`contract  ${CONTRACT}`);
console.log(`endpoint  ${rpc.endpoint()}`);
console.log(`version   ${version}`);
console.log(`escrowed  ${formatUsdc(escrowed)} USDC`);
console.log(`nextTask  ${nextId}`);

const ids = [];
for (let id = 1n; id < nextId; id += 1n) ids.push(id);

const results = await rpc.ethCallMany(
  ids.map((id) => ({
    to: CONTRACT,
    data: `${SELECTOR.getTask}${id.toString(16).padStart(64, '0')}`,
  })),
);

let failures = 0;
console.log('\n  id  status     amount        deadline (UTC)        open?');
console.log('  --- -------- -------------- --------------------- -----');

results.forEach((entry, index) => {
  if (entry.error) {
    failures += 1;
    console.log(`  ${ids[index]}  REVERT   ${entry.error.message}`);
    return;
  }
  try {
    const task = decodeTask(entry.result);
    if (!task.statusKnown) failures += 1;
    console.log(
      `  ${String(ids[index]).padStart(3)}  ${task.statusName.padEnd(8)} ${formatUsdc(task.amount).padStart(12)}  ${formatUtc(
        task.deadline,
      ).padEnd(20)}  ${isOpenStatus(task.statusName) ? 'yes' : '—'}`,
    );
  } catch (error) {
    failures += 1;
    console.log(`  ${ids[index]}  DECODE   ${error.message}`);
  }
});

if (!results.length) {
  console.log('\nNo tasks have been posted yet.');
}

if (failures) {
  console.error(`\nFAILED: ${failures} task(s) could not be read or decoded.`);
  process.exit(1);
}

console.log(`\nOK: ${results.length} task(s) decoded with a known status.`);
