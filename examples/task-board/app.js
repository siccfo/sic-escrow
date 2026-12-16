/*
 * SIC Task Board — read-only UI.
 * Reads SICEscrow.nextTaskId() and batched getTask(id) calls through public Base RPCs.
 * No wallet, no keys, no backend, no third-party libraries.
 */
(function () {
  'use strict';

  var S = window.SIC;
  if (!S) return;

  var REFRESH_MS = 45000;            // auto-refresh cadence; never faster than this
  var REQUEST_TIMEOUT_MS = 15000;    // per-endpoint timeout for one RPC request (single or batch)
  var RPC_CHUNK = 20;                // getTask calls per JSON-RPC batch
  var CACHE_KEY = 'sic-task-board:cache:v1';
  var RPC_KEY = 'sic-task-board:rpc:v1';
  var ZERO_ADDR = '0x0000000000000000000000000000000000000000';
  var ZERO_HASH = /^0x0{64}$/i;

  var filterDefs = [{ key: 'all', name: 'All' }].concat(
    S.STATUS.slice(1).map(function (s) { return { key: s.name.toLowerCase(), name: s.name }; })
  );

  function byId(id) { return document.getElementById(id); }
  var el = {
    netPill: byId('netPill'),
    rpcStatus: byId('rpcStatus'),
    contractLink: byId('contractLink'),
    statOpen: byId('statOpen'),
    statEscrow: byId('statEscrow'),
    statDone: byId('statDone'),
    statSynced: byId('statSynced'),
    filters: byId('filters'),
    refreshNote: byId('refreshNote'),
    refreshBtn: byId('refreshBtn'),
    errorBanner: byId('errorBanner'),
    errorTitle: byId('errorTitle'),
    errorDetail: byId('errorDetail'),
    retryBtn: byId('retryBtn'),
    staleBanner: byId('staleBanner'),
    staleTitle: byId('staleTitle'),
    staleDetail: byId('staleDetail'),
    tasks: byId('tasks'),
    footerContract: byId('footerContract'),
    rpcInput: byId('rpcInput'),
    rpcSave: byId('rpcSave'),
    rpcReset: byId('rpcReset'),
    rpcDefaults: byId('rpcDefaults'),
    toast: byId('toast')
  };

  var state = {
    tasks: [],
    nextTaskId: null,
    filter: 'all',
    loading: false,
    loadedOnce: false,
    lastGoodAt: 0,
    lastAttemptAt: 0,
    error: null,
    retryAt: 0,
    failures: 0,
    rpcIndex: 0,
    endpoint: '',
    customRpc: initialCustomRpc()
  };

  /* ----------------------------- RPC configuration ----------------------------- */

  function isValidRpcUrl(value) {
    if (typeof value !== 'string') return false;
    var v = value.trim();
    if (!v) return false;
    try {
      var u = new URL(v);
      if (u.protocol === 'https:') return true;
      if (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return true;
      return false;
    } catch (e) { return false; }
  }

  function initialCustomRpc() {
    try {
      var q = new URLSearchParams(location.search).get('rpc');
      if (q && isValidRpcUrl(q)) return q.trim();
    } catch (e) {}
    try {
      var saved = localStorage.getItem(RPC_KEY);
      if (saved && isValidRpcUrl(saved)) return saved.trim();
    } catch (e) {}
    return '';
  }

  function currentEndpoints() {
    var list = [];
    if (state.customRpc) list.push(state.customRpc);
    S.DEFAULT_RPCS.forEach(function (u) {
      if (list.indexOf(u) === -1) list.push(u);
    });
    return list;
  }

  function safeHost(url) {
    try { return new URL(url).host; } catch (e) { return String(url); }
  }

  /* ---------------------------------- RPC ---------------------------------- */

  function rpcRequest(payload) {
    var endpoints = currentEndpoints();
    var attempts = [];
    return new Promise(function (resolve, reject) {
      function attempt(k) {
        if (k >= endpoints.length) {
          var error = new Error(attempts.length
            ? 'All ' + endpoints.length + ' RPC endpoint(s) failed (last: ' + attempts[attempts.length - 1].message + ').'
            : 'No RPC endpoints are configured.');
          error.attempts = attempts;
          error.rateLimited = attempts.some(function (a) { return a.rateLimited; });
          var retryAfter = 0;
          attempts.forEach(function (a) { if (a.retryAfter) retryAfter = Math.max(retryAfter, a.retryAfter); });
          error.retryAfter = retryAfter || null;
          reject(error);
          return;
        }
        var idx = (state.rpcIndex + k) % endpoints.length;
        var endpoint = endpoints[idx];
        var host = safeHost(endpoint);
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT_MS);

        fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer'
        }).then(function (res) {
          if (res.status === 429) {
            var retryAfterHeader = Number(res.headers.get('retry-after'));
            var rateErr = new Error('rate limited (HTTP 429)');
            rateErr.rateLimited = true;
            rateErr.retryAfter = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
              ? Math.min(retryAfterHeader, 120) : null;
            throw rateErr;
          }
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        }).then(function (json) {
          clearTimeout(timer);
          state.rpcIndex = idx;
          state.endpoint = endpoint;
          resolve(json);
        }).catch(function (e) {
          clearTimeout(timer);
          attempts.push({
            host: host,
            message: e.name === 'AbortError'
              ? 'timed out after ' + (REQUEST_TIMEOUT_MS / 1000) + 's'
              : (e.message || 'request failed'),
            rateLimited: !!e.rateLimited,
            retryAfter: e.retryAfter || null
          });
          attempt(k + 1);
        });
      }
      attempt(0);
    });
  }

  function fetchTasks() {
    return rpcRequest({ jsonrpc: '2.0', id: 'chain', method: 'eth_chainId', params: [] }).then(function (res) {
      if (!res || typeof res.result !== 'string') {
        throw new Error((res && res.error && res.error.message) || 'eth_chainId failed');
      }
      var chain = parseInt(res.result, 16);
      if (chain !== S.CHAIN_ID) {
        throw new Error('RPC is on chain ' + chain + ', expected Base mainnet (' + S.CHAIN_ID + ').');
      }
      return rpcRequest({
        jsonrpc: '2.0', id: 'next', method: 'eth_call',
        params: [{ to: S.CONTRACT, data: S.encodeNextTaskId() }, 'latest']
      });
    }).then(function (res) {
      if (!res || typeof res.result !== 'string' || res.result === '0x') {
        throw new Error((res && res.error && res.error.message) || 'nextTaskId() returned no data');
      }
      var next = Number(BigInt(res.result));
      if (!Number.isFinite(next) || next < 0 || next > 50000) {
        throw new Error('Unexpected nextTaskId value: ' + res.result);
      }
      return fetchTaskChunks(next).then(function (tasks) {
        return { next: next, tasks: tasks };
      });
    });
  }

  function fetchTaskChunks(next) {
    var tasks = [];
    var start = 0;

    function nextChunk() {
      if (start >= next) return Promise.resolve(tasks);
      var ids = [];
      for (var i = start; i < Math.min(start + RPC_CHUNK, next); i++) ids.push(i);
      start += ids.length;

      var batch = ids.map(function (id, k) {
        return {
          jsonrpc: '2.0', id: k + 1, method: 'eth_call',
          params: [{ to: S.CONTRACT, data: S.encodeGetTask(id) }, 'latest']
        };
      });

      return rpcRequest(batch).then(function (res) {
        if (!Array.isArray(res)) throw new Error('RPC ignored the JSON-RPC batch; expected an array.');
        var byId = {};
        res.forEach(function (r) { if (r && typeof r === 'object' && r.id !== undefined) byId[r.id] = r; });
        ids.forEach(function (id, k) {
          var r = byId[k + 1];
          if (!r) return;
          if (r.error) {
            if (/revert/i.test(r.error.message || '')) return; // TaskNotFound for an unused id
            throw new Error('getTask(' + id + ') failed: ' + (r.error.message || 'RPC error'));
          }
          var task = null;
          try { task = S.decodeTask(r.result); } catch (e) { task = null; }
          if (task) { task.id = id; tasks.push(task); }
        });
        return nextChunk();
      });
    }

    return nextChunk();
  }

  /* ---------------------------------- cache ---------------------------------- */

  function cleanTask(o) {
    if (!o || typeof o !== 'object') return null;
    try {
      return {
        id: Number(o.id), poster: String(o.poster), worker: String(o.worker), amount: BigInt(o.amount),
        deadline: Number(o.deadline), postedAt: Number(o.postedAt), submittedAt: Number(o.submittedAt),
        feeBpsSnapshot: Number(o.feeBpsSnapshot), status: Number(o.status),
        specHash: String(o.specHash), resultHash: String(o.resultHash), disputeReasonHash: String(o.disputeReasonHash)
      };
    } catch (e) { return null; }
  }

  function saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        at: state.lastGoodAt, nextTaskId: state.nextTaskId,
        tasks: state.tasks.map(function (t) {
          return {
            id: t.id, poster: t.poster, worker: t.worker, amount: t.amount.toString(),
            deadline: t.deadline, postedAt: t.postedAt, submittedAt: t.submittedAt,
            feeBpsSnapshot: t.feeBpsSnapshot, status: t.status,
            specHash: t.specHash, resultHash: t.resultHash, disputeReasonHash: t.disputeReasonHash
          };
        })
      }));
    } catch (e) {}
  }

  function restoreCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      var cached = JSON.parse(raw);
      if (!cached || !Array.isArray(cached.tasks) || !cached.at) return;
      state.tasks = cached.tasks.map(cleanTask).filter(Boolean);
      state.nextTaskId = cached.nextTaskId;
      state.lastGoodAt = cached.at;
      state.loadedOnce = true;
    } catch (e) {}
  }

  /* --------------------------------- refresh --------------------------------- */

  function refresh() {
    if (state.loading) return;
    state.loading = true;
    state.lastAttemptAt = Date.now();
    updateRefreshButton();

    fetchTasks().then(function (result) {
      state.loading = false;
      state.tasks = result.tasks;
      state.nextTaskId = result.next;
      state.lastGoodAt = Date.now();
      state.loadedOnce = true;
      state.error = null;
      state.failures = 0;
      state.retryAt = 0;
      saveCache();
      render();
    }).catch(function (err) {
      state.loading = false;
      state.loadedOnce = true;
      state.failures += 1;
      state.error = err;
      var backoff = Math.min(60000, 5000 * Math.pow(2, Math.min(state.failures - 1, 4)));
      var retryAfterMs = err && err.retryAfter ? err.retryAfter * 1000 : 0;
      state.retryAt = Date.now() + Math.max(5000, retryAfterMs || backoff);
      render();
    });
  }

  /* --------------------------------- rendering --------------------------------- */

  function ce(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeLink(href, text, cls) {
    var a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = text;
    if (cls) a.className = cls;
    return a;
  }

  function makeCopyBtn(value) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'copy'; b.dataset.copy = value;
    b.textContent = 'Copy'; b.setAttribute('aria-label', 'Copy ' + value);
    return b;
  }

  function makeRel(ts, extraClass) {
    var span = document.createElement('span');
    span.className = 'rel' + (extraClass ? ' ' + extraClass : '');
    span.dataset.ts = String(ts);
    span.textContent = S.relativeTime(ts, Date.now());
    return span;
  }

  function addressNode(address, emptyLabel) {
    if (!address || address.toLowerCase() === ZERO_ADDR) return ce('span', 'muted', emptyLabel || '\u2014');
    var frag = document.createDocumentFragment();
    var link = makeLink('https://basescan.org/address/' + address, S.shortHex(address, 8, 6), 'addr');
    link.title = address;
    frag.appendChild(link);
    frag.appendChild(makeCopyBtn(address));
    return frag;
  }

  function hashNode(hash) {
    if (!hash || ZERO_HASH.test(hash)) return ce('span', 'muted', '\u2014');
    var frag = document.createDocumentFragment();
    var span = ce('span', 'hash', S.shortHex(hash, 12, 10));
    span.title = hash;
    frag.appendChild(span);
    frag.appendChild(makeCopyBtn(hash));
    return frag;
  }

  function addMeta(dl, label, nodes, wide) {
    var wrap = ce('div', 'meta' + (wide ? ' meta--wide' : ''));
    wrap.appendChild(ce('dt', '', label));
    var dd = ce('dd', '');
    nodes.forEach(function (n) { if (n) dd.appendChild(n); });
    wrap.appendChild(dd);
    dl.appendChild(wrap);
  }

  function priority(task) {
    var st = S.STATUS[task.status];
    if (!st) return 3;
    return st.group === 'open' ? 0 : st.group === 'active' ? 1 : 2;
  }

  function visibleTasks() {
    return state.tasks.filter(function (t) {
      if (state.filter === 'all') return true;
      var st = S.STATUS[t.status];
      return st && st.name.toLowerCase() === state.filter;
    }).sort(function (a, b) {
      var pa = priority(a), pb = priority(b);
      return pa !== pb ? pa - pb : a.id - b.id;
    });
  }

  function buildCard(t) {
    var st = S.STATUS[t.status] || { name: 'Unknown', group: 'other' };
    var key = st.name.toLowerCase();
    var card = ce('article', 'task task--' + st.group + ' task--' + key);
    card.dataset.taskId = String(t.id);
    card.dataset.status = st.name;

    var head = ce('header', 'task-head');
    var left = ce('div', 'task-id-group');
    left.appendChild(ce('span', 'task-id', '#' + t.id));
    left.appendChild(ce('span', 'badge badge--' + key, st.name));
    var age = ce('span', 'task-age', '');
    age.appendChild(document.createTextNode('posted '));
    age.appendChild(makeRel(t.postedAt));
    left.appendChild(age);
    head.appendChild(left);

    var amount = ce('div', 'task-amount');
    var strong = ce('strong', '', S.formatUsdc(t.amount));
    strong.title = S.formatUnitsExact(t.amount, S.USDC_DECIMALS) + ' USDC';
    amount.appendChild(strong);
    amount.appendChild(ce('span', '', 'USDC'));
    head.appendChild(amount);
    card.appendChild(head);

    var dl = ce('dl', 'task-meta');
    var deadlineNodes = document.createDocumentFragment();
    deadlineNodes.appendChild(ce('span', 'mono', S.formatUtc(t.deadline)));
    deadlineNodes.appendChild(makeRel(t.deadline, t.deadline * 1000 < Date.now() ? 'rel--expired' : ''));
    addMeta(dl, 'Deadline', [deadlineNodes]);

    addMeta(dl, 'Posted', [ce('span', 'mono', S.formatUtc(t.postedAt))]);
    if (t.submittedAt) addMeta(dl, 'Submitted', [ce('span', 'mono', S.formatUtc(t.submittedAt))]);
    else addMeta(dl, 'Submitted', [ce('span', 'muted', '\u2014')]);

    addMeta(dl, 'Poster', [addressNode(t.poster, '\u2014')]);
    addMeta(dl, 'Worker', [addressNode(t.worker, 'Unassigned')]);

    addMeta(dl, 'Spec hash', [hashNode(t.specHash)], true);
    if (t.resultHash && !ZERO_HASH.test(t.resultHash)) addMeta(dl, 'Result hash', [hashNode(t.resultHash)], true);
    if (t.disputeReasonHash && !ZERO_HASH.test(t.disputeReasonHash)) addMeta(dl, 'Dispute reason hash', [hashNode(t.disputeReasonHash)], true);

    card.appendChild(dl);
    return card;
  }

  function renderSkeleton() {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < 3; i++) frag.appendChild(ce('div', 'skeleton'));
    el.tasks.replaceChildren(frag);
  }

  function renderFilters() {
    var counts = { all: state.tasks.length };
    S.STATUS.forEach(function (s) { counts[s.name.toLowerCase()] = 0; });
    state.tasks.forEach(function (t) {
      var st = S.STATUS[t.status];
      if (st) counts[st.name.toLowerCase()] += 1;
    });

    var frag = document.createDocumentFragment();
    filterDefs.forEach(function (f) {
      var chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'chip'; chip.dataset.filter = f.key;
      chip.setAttribute('aria-pressed', state.filter === f.key ? 'true' : 'false');
      chip.appendChild(document.createTextNode(f.name));
      chip.appendChild(ce('span', 'count', counts[f.key] || 0));
      frag.appendChild(chip);
    });
    el.filters.replaceChildren(frag);
  }

  function renderStats() {
    if (!state.lastGoodAt) {
      el.statOpen.textContent = '\u2014';
      el.statEscrow.textContent = '\u2014';
      el.statDone.textContent = '\u2014';
      el.statSynced.textContent = '\u2014';
      return;
    }
    var open = 0, done = 0, escrow = 0n;
    state.tasks.forEach(function (t) {
      var st = S.STATUS[t.status];
      if (!st) return;
      if (st.name === 'Open') open += 1;
      if (st.group === 'open' || st.group === 'active') escrow += t.amount;
      if (st.group === 'final') done += 1;
    });
    el.statOpen.textContent = String(open);
    el.statEscrow.textContent = S.formatUsdc(escrow);
    el.statDone.textContent = String(done);
    el.statSynced.textContent = syncedText();
  }

  function renderTasks() {
    if (!state.loadedOnce || (!state.lastGoodAt && state.loading)) {
      renderSkeleton();
      return;
    }
    if (!state.lastGoodAt && state.error) {
      var waiting = ce('div', 'empty');
      waiting.appendChild(ce('strong', '', 'Waiting for the chain'));
      waiting.appendChild(ce('p', '', 'The board has not completed a successful read yet. It keeps retrying automatically.'));
      el.tasks.replaceChildren(waiting);
      return;
    }
    var list = visibleTasks();
    if (!list.length) {
      var empty = ce('div', 'empty');
      empty.appendChild(ce('strong', '',
        state.tasks.length === 0 ? 'No tasks on-chain yet' : 'No tasks with this status'));
      empty.appendChild(ce('p', '', state.tasks.length === 0
        ? 'Tasks appear here as soon as the escrow\u2019s nextTaskId grows.'
        : 'Pick \u201cAll\u201d to see every task stored by the escrow.'));
      el.tasks.replaceChildren(empty);
      return;
    }
    var frag = document.createDocumentFragment();
    list.forEach(function (t) { frag.appendChild(buildCard(t)); });
    el.tasks.replaceChildren(frag);
  }

  function syncedText() {
    if (!state.lastGoodAt) return '\u2014';
    var d = new Date(state.lastGoodAt);
    var clock = String(d.getUTCHours()).padStart(2, '0') + ':' +
      String(d.getUTCMinutes()).padStart(2, '0') + ':' +
      String(d.getUTCSeconds()).padStart(2, '0') + ' UTC';
    var secs = Math.max(0, Math.round((Date.now() - state.lastGoodAt) / 1000));
    return clock + ' \u00b7 ' + (secs < 2 ? 'just now' : secs + 's ago');
  }

  function updateRefreshButton() {
    el.refreshBtn.disabled = state.loading;
    el.refreshBtn.textContent = state.loading ? 'Refreshing\u2026' : 'Refresh';
    el.tasks.setAttribute('aria-busy', state.loading ? 'true' : 'false');
  }

  function tickClocks() {
    var now = Date.now();
    var timed = document.querySelectorAll('[data-ts]');
    Array.prototype.forEach.call(timed, function (node) {
      node.textContent = S.relativeTime(Number(node.dataset.ts), now);
    });
    el.statSynced.textContent = state.lastGoodAt ? syncedText() : '\u2014';

    if (state.error) {
      var secs = Math.max(0, Math.ceil((state.retryAt - now) / 1000));
      var head = (state.error.rateLimited ? 'RPC rate limited' : 'RPC error') + ' \u2014 retrying in ' + secs + 's';
      el.errorTitle.textContent = head;
      el.staleTitle.textContent = head;
      el.refreshNote.textContent = 'retry in ' + secs + 's';
    } else if (state.loading) {
      el.refreshNote.textContent = 'refreshing\u2026';
    } else {
      el.refreshNote.textContent = 'auto-refresh ' + (REFRESH_MS / 1000) + 's';
    }
  }

  function renderStatus() {
    var hasData = !!state.lastGoodAt;
    var bad = !!state.error;
    el.netPill.classList.toggle('is-ok', hasData && !bad);
    el.netPill.classList.toggle('is-err', bad);
    el.rpcStatus.textContent = bad ? 'RPC error' : state.endpoint ? 'via ' + safeHost(state.endpoint) : 'connecting\u2026';
    el.rpcStatus.title = state.endpoint || '';

    el.errorBanner.hidden = !(bad && !hasData);
    el.staleBanner.hidden = !(bad && hasData);

    if (bad) {
      var attempts = state.error.attempts || [];
      var parts = attempts.slice(0, 4).map(function (a) { return a.host + ' \u2014 ' + a.message; });
      if (attempts.length > 4) parts.push('\u2026');
      el.errorDetail.textContent = state.error.message + (parts.length ? ' | ' + parts.join(' \u00b7 ') : '');
      el.staleDetail.textContent = hasData ? syncedText() : '';
    }
    updateRefreshButton();
    tickClocks();
  }

  function render() {
    renderFilters();
    renderStats();
    renderTasks();
    renderStatus();
  }

  /* ---------------------------------- events ---------------------------------- */

  function tick() {
    tickClocks();
    if (state.loading) return;
    if (document.visibilityState !== 'visible') return;
    var now = Date.now();
    if (state.error) {
      if (now >= state.retryAt) refresh();
    } else if (now - state.lastAttemptAt >= REFRESH_MS) {
      refresh();
    }
  }

  function copyText(text, btn) {
    function ok() {
      toast('Copied ' + S.shortHex(text, 10, 6));
      if (btn) {
        btn.classList.add('copied');
        btn.textContent = 'Copied';
        setTimeout(function () { btn.classList.remove('copied'); btn.textContent = 'Copy'; }, 1400);
      }
    }
    function fail() { toast('Copy failed \u2014 select the text and copy it manually.'); }
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        var done = document.execCommand('copy');
        ta.remove();
        if (done) ok(); else fail();
      } catch (e) { fail(); }
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(ok, fallback);
    else fallback();
  }

  var toastTimer = null;
  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 1900);
  }

  function bindEvents() {
    el.refreshBtn.addEventListener('click', function () { refresh(); });
    el.retryBtn.addEventListener('click', function () { state.retryAt = 0; refresh(); });

    el.filters.addEventListener('click', function (event) {
      var chip = event.target.closest ? event.target.closest('.chip') : null;
      if (!chip || !el.filters.contains(chip)) return;
      state.filter = chip.dataset.filter || 'all';
      renderFilters();
      renderTasks();
    });

    el.tasks.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.copy') : null;
      if (!btn || !el.tasks.contains(btn)) return;
      copyText(btn.dataset.copy || '', btn);
    });

    el.rpcSave.addEventListener('click', function () {
      var value = (el.rpcInput.value || '').trim();
      if (!value) { resetRpc(); return; }
      if (!isValidRpcUrl(value)) {
        toast('Enter an https:// RPC URL (http:// is allowed only for localhost).');
        return;
      }
      state.customRpc = value;
      try { localStorage.setItem(RPC_KEY, value); } catch (e) {}
      state.rpcIndex = 0; state.failures = 0; state.retryAt = 0; state.lastAttemptAt = 0;
      state.error = null;
      toast('RPC saved \u2014 refreshing\u2026');
      refresh();
    });

    el.rpcReset.addEventListener('click', resetRpc);

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !state.loading && Date.now() - state.lastAttemptAt > 5000) {
        refresh();
      }
    });
  }

  function resetRpc() {
    state.customRpc = '';
    try { localStorage.removeItem(RPC_KEY); } catch (e) {}
    el.rpcInput.value = '';
    try {
      var url = new URL(location.href);
      if (url.searchParams.has('rpc')) { url.searchParams.delete('rpc'); history.replaceState(null, '', url.toString()); }
    } catch (e) {}
    state.rpcIndex = 0; state.failures = 0; state.retryAt = 0; state.lastAttemptAt = 0;
    state.error = null;
    toast('RPC reset to defaults');
    refresh();
  }

  /* ----------------------------------- boot ----------------------------------- */

  function boot() {
    el.contractLink.href = 'https://basescan.org/address/' + S.CONTRACT;
    el.contractLink.textContent = S.shortHex(S.CONTRACT, 10, 8);
    el.contractLink.title = S.CONTRACT;
    el.footerContract.textContent = S.CONTRACT;
    el.rpcDefaults.textContent = S.DEFAULT_RPCS.join(' \u00b7 ');
    el.rpcInput.value = state.customRpc;

    restoreCache();
    renderFilters();
    renderStats();
    renderTasks();
    renderStatus();
    bindEvents();
    refresh();
    setInterval(tick, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
