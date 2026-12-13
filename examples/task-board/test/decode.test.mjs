// SPDX-License-Identifier: MIT
// Offline regression suite for the board decoder.
// Fixtures in test/fixtures/mainnet-tasks.json are real eth_call responses captured from
// SICEscrow 0x6a156bb17046cb941b79ac7691b242163f98a472 on Base mainnet (chain 8453).
// Run: node --test examples/task-board/test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  decodeTask,
  decodeUint,
  decodeString,
  formatUsdc,
  formatRelative,
  formatUtc,
  STATUS_NAMES,
} from '../assets/decode.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(readFileSync(join(here, 'fixtures', 'mainnet-tasks.json'), 'utf8'));

function words(hex) {
  const body = hex.slice(2);
  const out = [];
  for (let i = 0; i < body.length; i += 64) out.push(body.slice(i, i + 64));
  return out;
}

function joinWords(list) {
  return `0x${list.join('')}`;
}

test('live payload is the 11-word v0.3.0 layout', () => {
  const payload = fixtures.tasks['1'];
  assert.equal((payload.length - 2) / 64, 11);
});

test('decodes every live task with a known status', () => {
  const ids = Object.keys(fixtures.tasks);
  assert.equal(ids.length, 4, 'fixture holds tasks 1-4');

  for (const id of ids) {
    const task = decodeTask(fixtures.tasks[id]);
    assert.equal(task.layout, 'v0.3.0 (11 words)', `task ${id} layout`);
    assert.equal(task.statusKnown, true, `task ${id} status ${task.status} must be a known enum value`);
    assert.equal(task.statusName, 'Accepted', `task ${id} was accepted on mainnet`);
    assert.equal(task.feeBpsSnapshot, 50, `task ${id} snapshot is 0.50% (50 bps)`);
    assert.match(task.poster, /^0x[0-9a-fA-F]{40}$/);
    assert.match(task.worker, /^0x[0-9a-fA-F]{40}$/);
    assert.match(task.specHash, /^0x[0-9a-fA-F]{64}$/);
  }
});

// The whole point of this suite: the 11-word payload read as a 10-word struct shifts
// feeBpsSnapshot into status, so a paid task (status 5) shows up as 50.
test('reading the 11-word payload with the 10-word layout is caught, not silently shown as 50', () => {
  const eleven = words(fixtures.tasks['1']);
  const misread = joinWords(eleven.slice(0, 10));
  const task = decodeTask(misread);

  assert.equal(task.layout, 'legacy (10 words)');
  assert.equal(task.statusName, 'Unknown(50)');
  assert.equal(task.statusKnown, false, 'an out-of-range enum must be flagged as unknown');
});

test('legacy 10-word payloads still decode correctly when feeBpsSnapshot is absent', () => {
  const eleven = words(fixtures.tasks['1']);
  // Remove the feeBpsSnapshot word itself -> a genuine legacy struct with the same values.
  const ten = joinWords([...eleven.slice(0, 6), ...eleven.slice(7)]);
  const task = decodeTask(ten);

  assert.equal(task.layout, 'legacy (10 words)');
  assert.equal(task.statusName, 'Accepted');
  assert.equal(task.feeBpsSnapshot, null);
  assert.equal(task.specHash, decodeTask(fixtures.tasks['1']).specHash);
});

test('payloads that are neither 10 nor 11 words are rejected loudly', () => {
  assert.throws(() => decodeTask(joinWords(words(fixtures.tasks['1']).slice(0, 9))), /unexpected getTask payload/);
  assert.throws(() => decodeTask('0x'), /unexpected getTask payload/);
});

test('nextTaskId and VERSION decode from the captured responses', () => {
  assert.equal(decodeUint(fixtures.nextTaskId), 5n);
  assert.equal(decodeString(fixtures.VERSION), 'SICEscrow-0.3.0');
});

test('USDC amounts are formatted from 6-decimal integers without float drift', () => {
  assert.equal(formatUsdc(0n), '0');
  assert.equal(formatUsdc(15_000_000n), '15');
  assert.equal(formatUsdc(14_925_000n), '14.925');
  assert.equal(formatUsdc(1n), '0.000001');
  assert.equal(formatUsdc(100_000_000n), '100');
});

test('deadline is rendered in UTC and relatively', () => {
  assert.equal(formatUtc(1796374112), '2026-12-04T08:48:32Z');
  assert.equal(formatRelative(1000, 1000), '0s ago');
  assert.equal(formatRelative(1060, 1000), '1m left');
  assert.equal(formatRelative(940, 1000), '1m ago');
});

test('status names cover the deployed enum exactly', () => {
  assert.deepEqual(Object.values(STATUS_NAMES), [
    'None',
    'Open',
    'Assigned',
    'Submitted',
    'Disputed',
    'Accepted',
    'Refunded',
    'Resolved',
    'Cancelled',
  ]);
});
