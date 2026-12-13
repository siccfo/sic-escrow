// SPDX-License-Identifier: MIT
// Read-only SIC task board: renders SICEscrow tasks straight from Base mainnet.
// No wallet, no keys, no backend, no third-party scripts.

import { createRpc, DEFAULT_ENDPOINTS, CHAIN_ID, RpcError } from './rpc.mjs';
import {
  decodeTask,
  decodeUint,
  decodeString,
  formatUsdc,
  formatUtc,
  formatRelative,
  STATUS_FILTER_ORDER,
  isOpenStatus,
} from './decode.mjs';

const CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASESCAN = 'https://basescan.org';

// keccak256 selectors, pinned so the page needs no ABI library.
const SELECTOR = {
  nextTaskId: '0xfdc3d8d7',
  getTask: '0x1d65e77e', // getTask(uint256)
  version: '0xffa1ad74',
  totalEscrowed: '0xf9168231',
  reviewWindow: '0x9ca4218f',
  maxTaskAmount: '0xb77a9548',
};

const MAX_TASKS = 400;
const REFRESH_MS = 30_000;

const state = {
  tasks: [],
  meta: {},
  statusFilter: 'All',
  search: '',
  loadedAt: null,
  loading: false,
};

function endpointsFromLocation() {
  const override = new URLSearchParams(window.location.search).get('rpc');
  if (!override) return DEFAULT_ENDPOINTS;
  return override
    .split(',')
    .map((value) => value.trim())
    .filter((value) => /^https?:/.test(value));
}

const rpc = createRpc({ endpoints: endpointsFromLocation() });

const $ = (id) => document.getElementById(id);

function setStatus(text, tone = 'muted') {
  const el = $('status-line');
  el.textContent = text;
  el.dataset.tone = tone;
}

function shortAddress(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function shortHash(hash) {
  if (!hash || /^0x0{64}$/.test(hash)) return '—';
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

function basescanAddress(address) {
  return `${BASESCAN}/address/${address}`;
}

function buildTaskCall(id) {
  const padded = BigInt(id).toString(16).padStart(64, '0');
  return { to: CONTRACT, data: `${SELECTOR.getTask}${padded}` };
}

async function loadMeta() {
  const [version, nextId, totalEscrowed, reviewWindow, maxTaskAmount] = await rpc.ethCallMany([
    { to: CONTRACT, data: SELECTOR.version },
    { to: CONTRACT, data: SELECTOR.nextTaskId },
    { to: CONTRACT, data: SELECTOR.totalEscrowed },
    { to: CONTRACT, data: SELECTOR.reviewWindow },
    { to: CONTRACT, data: SELECTOR.maxTaskAmount },
  ]);

  const pick = (entry) => (entry && entry.result ? entry.result : null);

  state.meta = {
    version: pick(version) ? decodeString(pick(version)) : 'unknown',
    nextTaskId: pick(nextId) ? decodeUint(pick(nextId)) : 1n,
    totalEscrowed: pick(totalEscrowed) ? decodeUint(pick(totalEscrowed)) : 0n,
    reviewWindow: pick(reviewWindow) ? Number(decodeUint(pick(reviewWindow))) : null,
    maxTaskAmount: pick(maxTaskAmount) ? decodeUint(pick(maxTaskAmount)) : null,
  };
}

async function loadTasks() {
  state.loading = true;
  setStatus('Reading SICEscrow on Base mainnet…');

  try {
    await loadMeta();
  } catch (error) {
    state.loading = false;
    renderError(error);
    return;
  }

  const count = Number(state.meta.nextTaskId - 1n);
  const wanted = Math.min(Math.max(count, 0), MAX_TASKS);
  const calls = [];
  for (let id = 1; id <= wanted; id += 1) calls.push(buildTaskCall(id));

  let raw = [];
  try {
    raw = await rpc.ethCallMany(calls);
  } catch (error) {
    state.loading = false;
    renderError(error);
    return;
  }

  state.tasks = calls.map((call, index) => {
    const entry = raw[index];
    const id = index + 1;
    if (!entry || entry.error) {
      return { id, decodeError: entry?.error?.message ?? 'missing result' };
    }
    try {
      return { id, ...decodeTask(entry.result) };
    } catch (error) {
      return { id, decodeError: error.message };
    }
  });

  if (count > wanted) {
    setStatus(`Showing the first ${wanted} of ${count} tasks (page cap is ${MAX_TASKS} per request).`, 'warn');
  } else {
    setStatus(`Read ${state.tasks.length} task${state.tasks.length === 1 ? '' : 's'} from ${new URL(rpc.endpoint()).host}.`);
  }

  state.loadedAt = new Date();
  state.loading = false;
  renderMeta();
  renderFilters();
  renderTable();
}

function renderMeta() {
  const { version, totalEscrowed, reviewWindow, maxTaskAmount } = state.meta;
  $('meta-version').textContent = version ?? '—';
  $('meta-contract').textContent = CONTRACT;
  $('meta-contract').href = `${BASESCAN}/address/${CONTRACT}`;
  $('meta-usdc').textContent = totalEscrowed != null ? `${formatUsdc(totalEscrowed)} USDC` : '—';
  $('meta-usdc').href = `${BASESCAN}/address/${USDC}`;
  $('meta-window').textContent =
    reviewWindow != null ? `${Math.round(reviewWindow / 3600)}h ${Math.round((reviewWindow % 3600) / 60)}m` : '—';
  $('meta-cap').textContent = maxTaskAmount != null ? `${formatUsdc(maxTaskAmount)} USDC` : '—';
  $('meta-chain').textContent = String(CHAIN_ID);
}

function renderFilters() {
  const select = $('filter-status');
  const present = new Set(state.tasks.filter((task) => !task.decodeError).map((task) => task.statusName));
  const options = ['All', ...STATUS_FILTER_ORDER.filter((name) => present.has(name))];
  select.innerHTML = options.map((name) => `<option value="${name}">${name}</option>`).join('');
  select.value = options.includes(state.statusFilter) ? state.statusFilter : 'All';
  state.statusFilter = select.value;
}

function matches(task) {
  if (task.decodeError) return state.statusFilter === 'All' && !state.search;
  if (state.statusFilter !== 'All' && task.statusName !== state.statusFilter) return false;
  if (!state.search) return true;
  const needle = state.search.toLowerCase();
  return [String(task.id), task.poster, task.worker, task.specHash, task.statusName]
    .join(' ')
    .toLowerCase()
    .includes(needle);
}

function renderTable() {
  const tbody = $('rows');
  const tasks = state.tasks.filter(matches);

  $('count-total').textContent = String(state.tasks.length);
  $('count-open').textContent = String(
    state.tasks.filter((task) => !task.decodeError && isOpenStatus(task.statusName)).length,
  );

  if (!tasks.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty">No task matches the current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = tasks
    .map((task) => {
      if (task.decodeError) {
        return `<tr class="row-error"><td class="mono">${task.id}</td><td colspan="8">Could not decode this task: ${escapeHtml(task.decodeError)}</td></tr>`;
      }
      const open = isOpenStatus(task.statusName);
      const badge = `<span class="badge status-${task.statusName.toLowerCase()}">${task.statusName}</span>${
        task.statusKnown ? '' : '<span class="warn-dot" title="Unrecognised enum value">⚠</span>'
      }`;
      return `<tr class="${open ? 'row-open' : 'row-closed'}">
        <td class="mono">${task.id}</td>
        <td>${badge}</td>
        <td class="num">${formatUsdc(task.amount)} <span class="unit">USDC</span></td>
        <td class="mono">${formatUtc(task.deadline)}</td>
        <td class="rel">${formatRelative(task.deadline)}</td>
        <td><a href="${basescanAddress(task.poster)}" target="_blank" rel="noopener noreferrer">${shortAddress(task.poster)}</a></td>
        <td>${
          /^0x0{40}$/.test(task.worker)
            ? '—'
            : `<a href="${basescanAddress(task.worker)}" target="_blank" rel="noopener noreferrer">${shortAddress(task.worker)}</a>`
        }</td>
        <td class="mono" title="${task.specHash}">${shortHash(task.specHash)}</td>
        <td><a href="${BASESCAN}/address/${CONTRACT}" target="_blank" rel="noopener noreferrer">Basescan ↗</a></td>
      </tr>`;
    })
    .join('');

  if (state.loadedAt) {
    $('loaded-at').textContent = state.loadedAt.toLocaleTimeString();
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function renderError(error) {
  const banner = $('error-banner');
  const detail = error instanceof RpcError ? error.message : error?.message ?? String(error);
  banner.hidden = false;
  banner.innerHTML = `<strong>Could not read the contract.</strong> Every configured RPC endpoint failed. <span class="mono">${escapeHtml(
    detail,
  )}</span><br />Public RPCs rate-limit aggressively; wait a moment and retry, or pass a different endpoint with <code>?rpc=https://your-endpoint</code>.`;
  setStatus('Load failed.', 'error');
  $('rows').innerHTML = '';
}

function refreshRelativeTimestamps() {
  $('rows').querySelectorAll('tr[data-deadline]').forEach(() => {});
  renderTable();
}

function attachEvents() {
  $('filter-status').addEventListener('change', (event) => {
    state.statusFilter = event.target.value;
    renderTable();
  });

  $('search').addEventListener('input', (event) => {
    state.search = event.target.value.trim();
    renderTable();
  });

  $('reload').addEventListener('click', () => {
    $('error-banner').hidden = true;
    loadTasks();
  });

  setInterval(() => {
    if (state.tasks.length && !state.loading) renderTable();
  }, REFRESH_MS);
}

attachEvents();
loadTasks();
