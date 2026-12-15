import { readConfig } from './lib/config.js';
import { RpcClient } from './lib/rpc.js';
import { ABI, decodeTask, decodeString, STATUS } from './lib/task.js';
import { relTime, utc, shortAddr, shortHash, escapeHtml } from './lib/format.js';

const cfg = readConfig();
const client = new RpcClient(cfg);
const els = {
  banner: document.getElementById('banner'),
  meta: document.getElementById('meta'),
  summary: document.getElementById('summary'),
  board: document.getElementById('board'),
  updated: document.getElementById('updated'),
  refresh: document.getElementById('refresh'),
  pause: document.getElementById('pause')
};

let state = { tasks: [], filter: 'all', specs: {}, loading: false, error: null, head: null };

async function loadSpecMap() {
  try {
    const res = await fetch('./specs.json', { cache: 'no-store' });
    if (!res.ok) return {};
    return await res.json();
  } catch { return {}; }
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  els.refresh.disabled = true;
  try {
    const head = await client.call(cfg.contract, ABI.nextTaskId);
    const nextTaskId = Number(BigInt(head));
    const count = Math.max(0, Math.min(nextTaskId - 1, cfg.maxTasks));
    const ids = [];
    for (let i = 1; i <= count; i++) ids.push(i);

    const [extras, tasksRaw] = await Promise.all([
      client.callBatch([
        { to: cfg.contract, data: ABI.version },
        { to: cfg.contract, data: ABI.feeBps },
        { to: cfg.contract, data: ABI.totalEscrowed },
        { to: cfg.contract, data: ABI.reviewWindow },
        { to: cfg.contract, data: ABI.maxTaskAmount },
        { to: cfg.contract, data: ABI.newTasksPaused },
        { to: cfg.contract, data: ABI.usdc }
      ]),
      ids.length ? client.callBatch(ids.map((id) => ({ to: cfg.contract, data: ABI.getTask + id.toString(16).padStart(64, '0') }))) : Promise.resolve([])
    ]);

    const [v, fee, escrowed, window_, maxAmt, paused, usdcAddr] = extras.map((e) => (e.error ? null : e.result));
    state.head = {
      nextTaskId,
      version: v ? decodeString(v) : 'unknown',
      feeBps: fee ? Number(BigInt(fee)) : null,
      totalEscrowed: escrowed ? BigInt(escrowed) : null,
      reviewWindow: window_ ? Number(BigInt(window_)) : null,
      maxTaskAmount: maxAmt ? BigInt(maxAmt) : null,
      newTasksPaused: paused ? BigInt(paused) !== 0n : null,
      usdc: usdcAddr ? '0x' + usdcAddr.slice(-40) : null
    };

    const tasks = [];
    tasksRaw.forEach((item, i) => {
      if (item.error) { state.error = 'Could not decode task ' + ids[i] + ': ' + item.error.message; return; }
      try { tasks.push(decodeTask(ids[i], item.result)); }
      catch (err) { state.error = 'Decode problem for task ' + ids[i] + ': ' + err.message; }
    });
    tasks.sort((a, b) => b.id - a.id);
    state.tasks = tasks;
    state.error = null;
    render();
  } catch (err) {
    state.error = err.name === 'AbortError' ? 'RPC request timed out. Trying again will use another endpoint.' : String(err.message || err);
    render();
  } finally {
    state.loading = false;
    els.refresh.disabled = false;
    state.updatedAt = new Date();
    renderUpdated();
  }
}

function renderUpdated() {
  els.updated.textContent = state.updatedAt ? 'updated ' + state.updatedAt.toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'never updated';
}

function render() {
  els.banner.innerHTML = state.error
    ? '<div class="banner error"><strong>RPC problem.</strong> ' + escapeHtml(state.error) + ' <button id="retry" type="button">Retry now</button></div>'
    : (state.tasks.length === 0 && !state.loading ? '<div class="banner info">No tasks on-chain yet.</div>' : '');
  if (state.error) document.getElementById('retry').addEventListener('click', load);

  if (state.head) {
    els.meta.innerHTML = [
      ['contract', shortAddr(cfg.contract) + ' (<a href="' + cfg.blockExplorer + '/address/' + cfg.contract + '#eventlogs" rel="noopener" target="_blank">BaseScan</a>)'],
      ['version', escapeHtml(state.head.version)],
      ['chain', cfg.chainName + ' (' + cfg.chainId + ')'],
      ['protocol fee', state.head.feeBps === null ? 'n/a' : (state.head.feeBps / 100).toFixed(2) + '%'],
      ['escrowed now', state.head.totalEscrowed === null ? 'n/a' : (Number(state.head.totalEscrowed) / 1e6).toFixed(3) + ' USDC'],
      ['review window', state.head.reviewWindow === null ? 'n/a' : Math.round(state.head.reviewWindow / 3600) + ' h'],
      ['per-task cap', state.head.maxTaskAmount === null ? 'n/a' : (Number(state.head.maxTaskAmount) / 1e6).toFixed(0) + ' USDC'],
      ['new tasks', state.head.newTasksPaused === null ? 'n/a' : (state.head.newTasksPaused ? 'paused' : 'open')],
      ['rpc in use', escapeHtml(client.stats.activeRpc) + ' (' + client.stats.requests + ' calls, ' + client.stats.retries + ' retries)']
    ].map(([k, v]) => '<li><span>' + k + '</span><span>' + v + '</span></li>').join('');
  }

  const counts = { all: state.tasks.length };
  for (const s of STATUS) counts[s] = state.tasks.filter((t) => t.status === s).length;
  els.summary.innerHTML = Object.entries(counts)
    .filter(([k]) => k === 'all' || counts[k] > 0)
    .map(([k, n]) => '<li class="chip ' + k.toLowerCase() + '"><button type="button" data-filter="' + k + '"' + (state.filter === k ? ' class="on"' : '') + '>' + k + '<b>' + n + '</b></button></li>')
    .join('');
  els.summary.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.filter = b.dataset.filter; render(); }));

  const rows = state.tasks.filter((t) => state.filter === 'all' || t.status === state.filter);
  els.board.innerHTML = rows.map(card).join('') || '<p class="empty">Nothing matches this filter.</p>';
  els.board.querySelectorAll('[data-copy]').forEach((el) => el.addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText(el.dataset.copy)));
}

function card(t) {
  const open = t.status === 'Open' || t.status === 'Assigned' || t.status === 'Submitted';
  const spec = state.specs[t.id];
  const deadlineCell = t.status === 'Open' || t.status === 'Assigned'
    ? relTime(t.deadline) + (t.deadline * 1000 < Date.now() ? ' · <em>overdue</em>' : '')
    : 'n/a';
  return '<article class="task ' + t.status.toLowerCase() + (open ? ' is-open' : ' is-closed') + '">' +
    '<header><h2>Task #' + t.id + '</h2><span class="badge ' + t.status.toLowerCase() + '">' + t.status + '</span></header>' +
    '<dl>' +
    row('amount', t.amountText + ' USDC <small>(net ' + t.payout.net + ' after ' + (t.feeBpsSnapshot / 100).toFixed(2) + '% fee)</small>') +
    row('deadline (UTC)', utc(t.deadline) + '<br>' + deadlineCell) +
    row('posted', utc(t.postedAt)) +
    row('submitted', t.submittedAt ? utc(t.submittedAt) : '—') +
    row('poster', link(t.poster) + ' <button class="copy" data-copy="' + t.poster + '" title="copy">copy</button>') +
    row('worker', t.worker === '0x' + '0'.repeat(40) ? 'unassigned' : link(t.worker) + ' <button class="copy" data-copy="' + t.worker + '" title="copy">copy</button>') +
    row('specHash', '<code data-copy="' + t.specHash + '" class="hash">' + shortHash(t.specHash) + '</code>' + (spec ? ' <a href="' + spec + '" rel="noopener" target="_blank">spec</a>' : '')) +
    row('resultHash', t.resultHash === '0x' + '0'.repeat(64) ? '—' : '<code class="hash">' + shortHash(t.resultHash) + '</code>') +
    '</dl>' +
    '<footer><a href="' + cfg.blockExplorer + '/address/' + cfg.contract + '#eventlogs' + '" rel="noopener" target="_blank">Events on BaseScan</a></footer>' +
    '</article>';
}
const row = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
const link = (a) => '<a href="' + cfg.blockExplorer + '/address/' + a + '" rel="noopener" target="_blank">' + shortAddr(a) + '</a>';

let timer = null;
function startAutoRefresh() {
  stopAutoRefresh();
  timer = setInterval(load, cfg.refreshMs);
  if (timer && typeof timer.unref === 'function') timer.unref();
}
function stopAutoRefresh() {
  if (timer !== null) { clearInterval(timer); timer = null; }
}

async function boot() {
  state.specs = await loadSpecMap();
  render();
  renderUpdated();
  await load();
  startAutoRefresh();
}

els.refresh.addEventListener('click', load);
els.pause.addEventListener('click', (e) => {
  const paused = document.body.classList.toggle('paused');
  if (paused) stopAutoRefresh(); else startAutoRefresh();
  e.target.textContent = paused ? 'paused \u2014 click to resume' : 'auto-refresh every ' + Math.round(cfg.refreshMs / 1000) + 's';
});

boot();

export { load, state, client, cfg, startAutoRefresh, stopAutoRefresh };
