// MIT License — Browser UI controller for SIC Escrow Read-Only Task Board

import {
  BASESCAN_BASE_URL,
  DEFAULT_CONTRACT_ADDRESS,
  DEFAULT_RPC_ENDPOINTS,
  IN_PROGRESS_STATUSES,
  TERMINAL_STATUSES,
  ZERO_ADDRESS,
  fetchBoardState,
  formatUsdcExact,
  keccak256Utf8,
} from "./sic-rpc.js";

const els = {
  version: document.getElementById("contract-version"),
  contractBasescan: document.getElementById("contract-basescan"),
  footerContractLink: document.getElementById("footer-contract-link"),
  footerUsdcLink: document.getElementById("footer-usdc-link"),
  footerReviewWindow: document.getElementById("footer-review-window"),
  rpcSelect: document.getElementById("rpc-select"),
  customRpcWrap: document.getElementById("custom-rpc-wrap"),
  customRpcInput: document.getElementById("custom-rpc-input"),
  refreshBtn: document.getElementById("refresh-btn"),
  statusBanner: document.getElementById("status-banner"),
  kpiOpen: document.getElementById("kpi-open"),
  kpiOpenUsdc: document.getElementById("kpi-open-usdc"),
  kpiActive: document.getElementById("kpi-active"),
  kpiClosed: document.getElementById("kpi-closed"),
  kpiTvl: document.getElementById("kpi-tvl"),
  kpiCaps: document.getElementById("kpi-caps"),
  filterPills: document.getElementById("filter-pills"),
  sortSelect: document.getElementById("sort-select"),
  tbody: document.getElementById("tasks-tbody"),
  specInput: document.getElementById("spec-input"),
  specHashOut: document.getElementById("spec-hash-out"),
  specMatchOut: document.getElementById("spec-match-out"),
};

let state = {
  filter: "all",
  sort: "open-first",
  board: null,
};

function shortHex(hex, head = 6, tail = 4) {
  if (!hex || hex.length <= head + tail + 3) return hex || "—";
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatUtcTimestamp(unixSec) {
  if (!unixSec) return "—";
  const d = new Date(unixSec * 1000);
  return d.toISOString().replace("T", " ").replace(".000Z", " UTC");
}

function formatDurationHuman(secondsAbs) {
  const sec = Math.max(0, Math.round(secondsAbs));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);

  // Use native Intl.DurationFormat (Modern Web Guidance) when available
  if (typeof Intl !== "undefined" && typeof Intl.DurationFormat === "function") {
    const dur = days > 0 ? { days, hours } : hours > 0 ? { hours, minutes } : { minutes: Math.max(1, minutes) };
    return new Intl.DurationFormat("en", { style: "short" }).format(dur);
  }
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

function formatRelativeDeadline(unixSec, nowSec = Math.floor(Date.now() / 1000)) {
  if (!unixSec) return { label: "—", isSoon: false };
  // Prefer native Temporal.Instant when available
  let diffSec;
  if (typeof globalThis.Temporal !== "undefined" && globalThis.Temporal.Instant) {
    const nowInst = globalThis.Temporal.Instant.fromEpochMilliseconds(nowSec * 1000);
    const targetInst = globalThis.Temporal.Instant.fromEpochMilliseconds(unixSec * 1000);
    diffSec = Number(targetInst.epochMilliseconds - nowInst.epochMilliseconds) / 1000;
  } else {
    diffSec = unixSec - nowSec;
  }

  if (Math.abs(diffSec) < 60) {
    return { label: diffSec >= 0 ? "due now" : "just expired", isSoon: diffSec >= 0 };
  }
  const span = formatDurationHuman(Math.abs(diffSec));
  if (diffSec > 0) {
    return { label: `in ${span}`, isSoon: diffSec <= 48 * 3600 };
  }
  return { label: `${span} ago`, isSoon: false };
}

function badgeClassForStatus(status) {
  if (status === 1) return "badge-open";
  if (status === 2 || status === 3) return "badge-active";
  if (status === 4) return "badge-disputed";
  return "badge-closed";
}

function matchesFilter(task, filter) {
  if (filter === "all") return true;
  if (filter === "open") return task.status === 1;
  if (filter === "in_progress") return IN_PROGRESS_STATUSES.has(task.status);
  if (filter === "accepted") return task.status === 5 || task.status === 7;
  if (filter === "other_closed") return task.status === 6 || task.status === 8;
  return true;
}

function sortTasks(tasks, sortKey) {
  const list = [...tasks];
  list.sort((a, b) => {
    if (sortKey === "open-first") {
      const aOpen = a.status === 1 ? 0 : IN_PROGRESS_STATUSES.has(a.status) ? 1 : 2;
      const bOpen = b.status === 1 ? 0 : IN_PROGRESS_STATUSES.has(b.status) ? 1 : 2;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return b.id - a.id;
    }
    if (sortKey === "id-asc") return a.id - b.id;
    if (sortKey === "id-desc") return b.id - a.id;
    if (sortKey === "amount-desc") {
      if (b.amount !== a.amount) return b.amount > a.amount ? 1 : -1;
      return b.id - a.id;
    }
    if (sortKey === "deadline-asc") return a.deadline - b.deadline;
    return b.id - a.id;
  });
  return list;
}

function renderAddressCell(addr, emptyLabel = "Unassigned") {
  if (!addr || addr === ZERO_ADDRESS) {
    return `<span class="muted">${emptyLabel}</span>`;
  }
  const href = `${BASESCAN_BASE_URL}/address/${addr}`;
  return `
    <div class="hash-row">
      <a class="mono" href="${href}" target="_blank" rel="noopener noreferrer" title="${addr}">${shortHex(addr)}</a>
      <button type="button" class="copy-btn" data-copy="${addr}" aria-label="Copy address ${addr}">Copy</button>
    </div>
  `;
}

function renderAmountCell(task) {
  const liveStr = `${formatUsdcExact(task.amount)} USDC`;
  const isTerminal = TERMINAL_STATUSES.has(task.status);
  if (isTerminal && task.amount === 0n) {
    if (task.knownSpec?.publishedAmountUsdc) {
      return `
        <div class="amount-main">${escapeHtml(task.knownSpec.publishedAmountUsdc)} USDC</div>
        <span class="subline">Published bounty · on-chain escrow 0.00 (settled)</span>
      `;
    }
    return `
      <div class="amount-main">${liveStr}</div>
      <span class="subline">Escrow cleared on settlement (${escapeHtml(task.statusName)})</span>
    `;
  }
  const netStr = formatUsdcExact(task.workerNet, 6, 3);
  const feePct = (task.feeBpsSnapshot / 100).toFixed(2);
  return `
    <div class="amount-main">${liveStr}</div>
    <span class="subline">Worker net: ${netStr} USDC (${feePct}% fee)</span>
  `;
}

function renderSpecCell(task) {
  const baseScanContract = `${BASESCAN_BASE_URL}/address/${DEFAULT_CONTRACT_ADDRESS}#readContract`;
  const postTxLink = task.knownSpec?.postTx
    ? ` · <a href="${BASESCAN_BASE_URL}/tx/${task.knownSpec.postTx}" target="_blank" rel="noopener noreferrer">Post tx ↗</a>`
    : "";
  const knownTitle = task.knownSpec
    ? `<div class="spec-title">${escapeHtml(task.knownSpec.label)}</div><span class="spec-badge">BOUNTY.md verified${postTxLink}</span>`
    : `<span class="subline"><a href="${baseScanContract}" target="_blank" rel="noopener noreferrer">Verify on BaseScan ↗</a></span>`;

  return `
    <div class="hash-row">
      <code title="${task.specHash}">${shortHex(task.specHash, 10, 6)}</code>
      <button type="button" class="copy-btn" data-copy="${task.specHash}" aria-label="Copy specHash for task ${task.id}">Copy</button>
    </div>
    ${knownTitle}
  `;
}

function renderBoard() {
  if (!state.board) return;
  const { meta, tasks } = state.board;

  // Contract metadata header & footer
  els.version.textContent = meta.newTasksPaused ? `${meta.version} · Paused` : meta.version;
  const contractUrl = `${BASESCAN_BASE_URL}/address/${meta.contractAddress}`;
  els.contractBasescan.href = contractUrl;
  els.contractBasescan.textContent = `${shortHex(meta.contractAddress)} ↗`;
  els.footerContractLink.href = contractUrl;
  els.footerContractLink.innerHTML = `<code>${meta.contractAddress}</code>`;
  els.footerUsdcLink.href = `${BASESCAN_BASE_URL}/address/${meta.usdc}`;
  els.footerUsdcLink.innerHTML = `<code>${shortHex(meta.usdc)}</code>`;
  els.footerReviewWindow.textContent = `Review window: ${formatDurationHuman(meta.reviewWindow)}`;

  // KPI & Filter counts
  const openTasks = tasks.filter((t) => t.status === 1);
  const activeTasks = tasks.filter((t) => IN_PROGRESS_STATUSES.has(t.status));
  const acceptedTasks = tasks.filter((t) => t.status === 5 || t.status === 7);
  const otherClosedTasks = tasks.filter((t) => t.status === 6 || t.status === 8);
  const closedCount = acceptedTasks.length + otherClosedTasks.length;

  const openUsdc = openTasks.reduce((sum, t) => sum + t.amount, 0n);
  els.kpiOpen.textContent = String(openTasks.length);
  els.kpiOpenUsdc.textContent = openTasks.length > 0 ? `${formatUsdcExact(openUsdc)} USDC available` : "No open tasks right now";
  els.kpiActive.textContent = String(activeTasks.length);
  els.kpiClosed.textContent = String(closedCount);
  els.kpiTvl.textContent = `${formatUsdcExact(meta.totalEscrowed)} USDC`;
  els.kpiCaps.textContent = `Fee ${(meta.feeBps / 100).toFixed(2)}% · Cap ${formatUsdcExact(meta.maxTaskAmount, 6, 0)} / ${formatUsdcExact(meta.maxTotalEscrowed, 6, 0)} USDC`;

  const counts = {
    all: tasks.length,
    open: openTasks.length,
    in_progress: activeTasks.length,
    accepted: acceptedTasks.length,
    other_closed: otherClosedTasks.length,
  };
  for (const [key, val] of Object.entries(counts)) {
    const span = els.filterPills.querySelector(`[data-count="${key}"]`);
    if (span) span.textContent = String(val);
  }

  // Filter & sort table rows
  const filtered = sortTasks(tasks.filter((t) => matchesFilter(t, state.filter)), state.sort);
  if (filtered.length === 0) {
    els.tbody.innerHTML = `<tr class="empty-row"><td colspan="7">No tasks match the selected status filter.</td></tr>`;
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  els.tbody.innerHTML = filtered
    .map((task) => {
      const rel = formatRelativeDeadline(task.deadline, nowSec);
      const isOpen = task.status === 1;
      const rowClass = isOpen ? "row-open" : "";
      const relClass = isOpen && rel.isSoon ? "deadline-rel is-soon" : "deadline-rel";
      const taskLink = `${BASESCAN_BASE_URL}/address/${meta.contractAddress}#readContract`;
      return `
        <tr class="${rowClass}">
          <th scope="row">
            <a href="${taskLink}" target="_blank" rel="noopener noreferrer">#${task.id}</a>
            <span class="subline">Posted ${escapeHtml(formatUtcTimestamp(task.postedAt).slice(0, 10))}</span>
          </th>
          <td>
            <span class="badge ${badgeClassForStatus(task.status)}">${escapeHtml(task.statusName)}</span>
          </td>
          <td>${renderAmountCell(task)}</td>
          <td>
            <span class="deadline-utc">${escapeHtml(formatUtcTimestamp(task.deadline))}</span>
            <span class="${relClass}">${escapeHtml(rel.label)}</span>
          </td>
          <td>${renderAddressCell(task.poster)}</td>
          <td>${renderAddressCell(task.worker, isOpen ? "Open to claim" : "None")}</td>
          <td>${renderSpecCell(task)}</td>
        </tr>
      `;
    })
    .join("");

  updateSpecVerifier();
}

function getOrderedRpcs() {
  const selected = els.rpcSelect.value;
  if (selected === "__custom__") {
    const custom = els.customRpcInput.value.trim();
    return custom ? [custom, ...DEFAULT_RPC_ENDPOINTS] : [...DEFAULT_RPC_ENDPOINTS];
  }
  return [selected, ...DEFAULT_RPC_ENDPOINTS.filter((u) => u !== selected)];
}

function setBanner(kind, text) {
  els.statusBanner.className = `status-banner ${kind ? `is-${kind}` : ""}`.trim();
  els.statusBanner.textContent = text;
}

async function loadLiveBoard() {
  els.refreshBtn.disabled = true;
  setBanner("", "Fetching live Base mainnet state via batched Multicall3…");
  try {
    const board = await fetchBoardState({ rpcs: getOrderedRpcs() });
    state.board = board;
    renderBoard();

    const fallbackNote =
      board.failedRpcs.length > 0
        ? ` (fell back after ${board.failedRpcs.length} endpoint error${board.failedRpcs.length > 1 ? "s" : ""})`
        : "";
    setBanner(
      board.failedRpcs.length > 0 ? "warn" : "ok",
      `Synced ${board.tasks.length} task(s) from ${new URL(board.rpcUrl).host} in ${board.httpCalls} RPC call(s) [${board.batchMode}] at ${board.fetchedAt.replace("T", " ").slice(0, 19)} UTC${fallbackNote}.`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setBanner("error", `RPC load failed (rate limit or network error): ${msg}. Select another RPC or click Refresh.`);
    els.tbody.innerHTML = `<tr class="empty-row"><td colspan="7">Unable to read Base mainnet right now. Try switching the RPC selector above and clicking Refresh.</td></tr>`;
  } finally {
    els.refreshBtn.disabled = false;
  }
}

function updateSpecVerifier() {
  const raw = els.specInput.value;
  if (!raw) {
    els.specHashOut.textContent = "—";
    els.specMatchOut.className = "spec-match";
    els.specMatchOut.textContent = "Enter text to check against loaded on-chain tasks.";
    return;
  }
  const hash = keccak256Utf8(raw);
  els.specHashOut.textContent = hash;
  const tasks = state.board?.tasks ?? [];
  const match = tasks.find((t) => t.specHash === hash);
  if (match) {
    els.specMatchOut.className = "spec-match is-match";
    els.specMatchOut.textContent = `Matched live on-chain Task #${match.id} (${match.statusName}).`;
  } else {
    els.specMatchOut.className = "spec-match";
    els.specMatchOut.textContent = "No loaded task has this exact specHash.";
  }
}

// -------------------- Event Wiring & Query Params --------------------

const params = new URLSearchParams(window.location.search);
const queryRpc = params.get("rpc");
if (queryRpc && /^https?:\/\//i.test(queryRpc)) {
  if (DEFAULT_RPC_ENDPOINTS.includes(queryRpc)) {
    els.rpcSelect.value = queryRpc;
  } else {
    els.rpcSelect.value = "__custom__";
    els.customRpcWrap.hidden = false;
    els.customRpcInput.value = queryRpc;
  }
}

const queryStatus = params.get("status");
if (queryStatus && ["all", "open", "in_progress", "accepted", "other_closed"].includes(queryStatus)) {
  state.filter = queryStatus;
  for (const btn of els.filterPills.querySelectorAll(".pill")) {
    const active = btn.dataset.filter === queryStatus;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

els.rpcSelect.addEventListener("change", () => {
  const isCustom = els.rpcSelect.value === "__custom__";
  els.customRpcWrap.hidden = !isCustom;
  if (!isCustom) loadLiveBoard();
});

els.customRpcInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadLiveBoard();
});

els.refreshBtn.addEventListener("click", () => loadLiveBoard());

els.filterPills.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-filter]");
  if (!btn) return;
  state.filter = btn.dataset.filter;
  for (const p of els.filterPills.querySelectorAll(".pill")) {
    const active = p === btn;
    p.classList.toggle("is-active", active);
    p.setAttribute("aria-pressed", String(active));
  }
  renderBoard();
});

els.sortSelect.addEventListener("change", () => {
  state.sort = els.sortSelect.value;
  renderBoard();
});

els.tbody.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-copy]");
  if (!btn) return;
  const val = btn.dataset.copy;
  try {
    await navigator.clipboard.writeText(val);
    const prev = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => {
      btn.textContent = prev;
    }, 1200);
  } catch {
    btn.textContent = "Failed";
  }
});

els.specInput.addEventListener("input", updateSpecVerifier);

loadLiveBoard();
