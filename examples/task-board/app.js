import {
  DEFAULT_CONTRACT,
  DEFAULT_RPCS,
  MULTICALL3,
  SELECTORS,
  STATUS_NAMES,
  TOPICS,
  ZERO_ADDR,
  decodeAggregate3,
  decodeString,
  decodeTask,
  decodeUint256,
  encodeAggregate3,
  encodeGetTask,
  formatRelative,
  formatUsdc,
  formatUtc,
} from "./sic-abi.js";

const BASESCAN = "https://basescan.org";
const STATE = {
  tasks: [],
  filter: "ALL",
  query: "",
  meta: null,
  activeRpc: null,
  blockNumber: null,
};

const els = {
  contractLink: document.getElementById("contractLink"),
  contractVersion: document.getElementById("contractVersion"),
  taskCounts: document.getElementById("taskCounts"),
  escrowBlock: document.getElementById("escrowBlock"),
  rpcInput: document.getElementById("rpcInput"),
  refreshBtn: document.getElementById("refreshBtn"),
  resetRpcBtn: document.getElementById("resetRpcBtn"),
  searchInput: document.getElementById("searchInput"),
  statusChips: document.getElementById("statusChips"),
  statusBanner: document.getElementById("statusBanner"),
  taskList: document.getElementById("taskList"),
  rpcUsed: document.getElementById("rpcUsed"),
};

function setBanner(kind, text) {
  els.statusBanner.className = kind ? `banner ${kind}` : "banner";
  els.statusBanner.textContent = text || "";
}

function shortHex(h, head = 6, tail = 4) {
  if (!h) return "—";
  if (h.length <= head + tail + 2) return h;
  return `${h.slice(0, head + 2)}…${h.slice(-tail)}`;
}

async function rpcRequest(url, payload, attempt = 0) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      return rpcRequest(url, payload, attempt + 1);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (Array.isArray(json)) return json;
    if (json.error) throw new Error(json.error.message || "RPC error");
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

async function callWithFallback(rpcCandidates, fn) {
  const errors = [];
  for (const rpc of rpcCandidates) {
    try {
      const result = await fn(rpc);
      return { rpc, result };
    } catch (err) {
      errors.push(`${rpc}: ${err.message}`);
    }
  }
  throw new Error(`All RPC endpoints failed — ${errors.join(" | ")}`);
}

async function multicallAtBlock(rpc, calls, blockTag) {
  const callData = encodeAggregate3(calls);
  try {
    const raw = await rpcRequest(rpc, {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: MULTICALL3, data: callData }, blockTag],
    });
    return decodeAggregate3(raw);
  } catch {
    // Graceful fallback: single JSON-RPC batch request if Multicall3 is unavailable
    const batch = calls.map((c, idx) => ({
      jsonrpc: "2.0",
      id: idx + 1,
      method: "eth_call",
      params: [{ to: c.target, data: c.callData }, blockTag],
    }));
    const resp = await rpcRequest(rpc, batch);
    const byId = new Map(resp.map((r) => [r.id, r]));
    return calls.map((_, idx) => {
      const item = byId.get(idx + 1);
      return item && item.result
        ? { success: true, returnData: item.result }
        : { success: false, returnData: "0x" };
    });
  }
}

async function fetchBoardData(rpcCandidates) {
  return callWithFallback(rpcCandidates, async (rpc) => {
    // Pin a single block so all contract reads are consistent
    const blockHex = await rpcRequest(rpc, {
      jsonrpc: "2.0",
      id: 1,
      method: "eth_blockNumber",
      params: [],
    });
    const blockNumber = Number(BigInt(blockHex));

    // Batch 1: Contract metadata (1 single RPC call via Multicall3)
    const metaCalls = [
      { target: DEFAULT_CONTRACT, allowFailure: true, callData: SELECTORS.VERSION },
      { target: DEFAULT_CONTRACT, allowFailure: false, callData: SELECTORS.nextTaskId },
      { target: DEFAULT_CONTRACT, allowFailure: true, callData: SELECTORS.totalEscrowed },
      { target: DEFAULT_CONTRACT, allowFailure: true, callData: SELECTORS.feeBps },
      { target: DEFAULT_CONTRACT, allowFailure: true, callData: SELECTORS.newTasksPaused },
    ];
    const metaRes = await multicallAtBlock(rpc, metaCalls, blockHex);
    const version = metaRes[0].success ? decodeString(metaRes[0].returnData) : "SICEscrow";
    const nextTaskId = Number(decodeUint256(metaRes[1].returnData));
    const totalEscrowed = metaRes[2].success ? decodeUint256(metaRes[2].returnData) : 0n;
    const feeBps = metaRes[3].success ? Number(decodeUint256(metaRes[3].returnData)) : 0;
    const paused = metaRes[4].success ? decodeUint256(metaRes[4].returnData) !== 0n : false;

    const totalTasks = Math.max(0, nextTaskId - 1);
    const tasks = [];
    // Batch 2: Fetch all tasks in chunks of 50 via Multicall3 (minimal RPC calls)
    for (let start = 1; start <= totalTasks; start += 50) {
      const end = Math.min(totalTasks, start + 49);
      const calls = [];
      for (let id = start; id <= end; id++) {
        calls.push({ target: DEFAULT_CONTRACT, allowFailure: true, callData: encodeGetTask(id) });
      }
      const res = await multicallAtBlock(rpc, calls, blockHex);
      res.forEach((r, idx) => {
        if (r.success && r.returnData && r.returnData.length > 2) {
          tasks.push(decodeTask(start + idx, r.returnData));
        }
      });
    }

    // Best-effort log enrichment for original posted amount / tx hash (never blocks rendering)
    try {
      const fromBlock = "0x" + Math.max(0, blockNumber - 200_000).toString(16);
      const logs = await rpcRequest(rpc, {
        jsonrpc: "2.0",
        id: 2,
        method: "eth_getLogs",
        params: [{ address: DEFAULT_CONTRACT, fromBlock, toBlock: blockHex, topics: [[TOPICS.TaskPosted, TOPICS.TaskAccepted]] }],
      });
      const byId = new Map(tasks.map((t) => [t.id, t]));
      for (const log of logs || []) {
        const tid = Number(BigInt(log.topics[1]));
        const t = byId.get(tid);
        if (!t) continue;
        if (log.topics[0] === TOPICS.TaskPosted) {
          t.postedTx = log.transactionHash;
          t.originalAmountRaw = decodeUint256(log.data, 0);
        } else if (log.topics[0] === TOPICS.TaskAccepted) {
          t.settledTx = log.transactionHash;
          t.workerNetRaw = decodeUint256(log.data, 0);
        }
      }
    } catch {
      // Public RPCs often cap eth_getLogs block range; core task view remains complete
    }

    return {
      blockNumber,
      meta: { version, nextTaskId, totalEscrowed, feeBps, paused },
      tasks: tasks.sort((a, b) => {
        // Open tasks first, then newest taskId first
        if (a.status === "Open" && b.status !== "Open") return -1;
        if (b.status === "Open" && a.status !== "Open") return 1;
        return b.id - a.id;
      }),
    };
  });
}

function renderChips() {
  const counts = { ALL: STATE.tasks.length };
  for (const s of STATUS_NAMES.slice(1)) counts[s] = 0;
  for (const t of STATE.tasks) counts[t.status] = (counts[t.status] || 0) + 1;

  const filters = ["ALL", "Open", "Assigned", "Submitted", "Disputed", "Accepted", "Refunded", "Resolved", "Cancelled"];
  els.statusChips.innerHTML = "";
  for (const f of filters) {
    if (f !== "ALL" && f !== "Open" && f !== "Accepted" && !counts[f]) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip ${STATE.filter === f ? "active" : ""}`;
    btn.textContent = `${f === "ALL" ? "All" : f} (${counts[f] || 0})`;
    btn.addEventListener("click", () => {
      STATE.filter = f;
      renderChips();
      renderTasks();
    });
    els.statusChips.appendChild(btn);
  }
}

function renderTasks() {
  const q = STATE.query.trim().toLowerCase();
  const filtered = STATE.tasks.filter((t) => {
    if (STATE.filter !== "ALL" && t.status !== STATE.filter) return false;
    if (!q) return true;
    return (
      String(t.id).includes(q) ||
      t.status.toLowerCase().includes(q) ||
      t.poster.includes(q) ||
      t.worker.includes(q) ||
      t.specHash.includes(q)
    );
  });

  if (!filtered.length) {
    els.taskList.innerHTML = `<div class="empty">No tasks match the current filter.</div>`;
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  els.taskList.innerHTML = filtered
    .map((t) => {
      const isOpen = t.status === "Open";
      const workerHtml =
        t.worker === ZERO_ADDR
          ? `<span class="mono" style="color:var(--muted)">Unassigned</span>`
          : `<a class="mono" target="_blank" rel="noopener noreferrer" href="${BASESCAN}/address/${t.worker}">${shortHex(t.worker)}</a>`;
      const txUrl = t.settledTx
        ? `${BASESCAN}/tx/${t.settledTx}`
        : t.postedTx
          ? `${BASESCAN}/tx/${t.postedTx}`
          : `${BASESCAN}/address/${DEFAULT_CONTRACT}#readContract`;
      const txLabel = t.settledTx ? "Settlement Tx" : t.postedTx ? "Post Tx" : "Contract on BaseScan";
      const amountNote =
        t.amountRaw === 0n && t.originalAmountRaw
          ? `0.00 USDC <span style="font-size:0.78rem;color:var(--muted)">(settled; posted ${formatUsdc(t.originalAmountRaw)} USDC)</span>`
          : t.amountRaw === 0n
            ? `0.00 USDC <span style="font-size:0.78rem;color:var(--muted)">(settled)</span>`
            : `${formatUsdc(t.amountRaw)} USDC`;

      return `
        <article class="card ${isOpen ? "is-open" : ""}">
          <div class="card-head">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span class="task-id">Task #${t.id}</span>
              <span class="badge st-${t.status}">${t.status}</span>
              ${isOpen ? `<span class="pill" style="border-color:var(--border-open);color:var(--green)">Available</span>` : ""}
            </div>
            <div class="amount ${t.amountRaw === 0n ? "zero" : ""}">${amountNote}</div>
          </div>
          <div class="kv-grid">
            <div class="kv">
              <span class="k">Deadline (UTC / Relative)</span>
              <span class="v">${formatUtc(t.deadline)} &middot; <strong>${formatRelative(t.deadline, nowSec)}</strong></span>
            </div>
            <div class="kv">
              <span class="k">Poster</span>
              <span class="v"><a class="mono" target="_blank" rel="noopener noreferrer" href="${BASESCAN}/address/${t.poster}">${shortHex(t.poster)}</a></span>
            </div>
            <div class="kv">
              <span class="k">Worker</span>
              <span class="v">${workerHtml}</span>
            </div>
            <div class="kv">
              <span class="k">Spec Hash</span>
              <span class="v mono" title="${t.specHash}">${shortHex(t.specHash, 10, 8)}</span>
            </div>
            <div class="kv">
              <span class="k">Fee Snapshot</span>
              <span class="v">${(t.feeBpsSnapshot / 100).toFixed(2)}% (${t.feeBpsSnapshot} bps)</span>
            </div>
            <div class="kv">
              <span class="k">BaseScan</span>
              <span class="v"><a target="_blank" rel="noopener noreferrer" href="${txUrl}">${txLabel} &nearr;</a></span>
            </div>
          </div>
        </article>`;
    })
    .join("");
}

async function load() {
  const custom = els.rpcInput.value.trim();
  const candidates = custom ? [custom, ...DEFAULT_RPCS.filter((r) => r !== custom)] : DEFAULT_RPCS;
  setBanner("info", "Reading SICEscrow state from Base mainnet via Multicall3…");
  els.refreshBtn.disabled = true;

  try {
    const { rpc, result } = await fetchBoardData(candidates);
    STATE.activeRpc = rpc;
    STATE.meta = result.meta;
    STATE.tasks = result.tasks;
    STATE.blockNumber = result.blockNumber;

    els.contractLink.innerHTML = `<a target="_blank" rel="noopener noreferrer" href="${BASESCAN}/address/${DEFAULT_CONTRACT}">${shortHex(DEFAULT_CONTRACT, 8, 6)} &nearr;</a>`;
    els.contractVersion.textContent = `${result.meta.version} · ${(result.meta.feeBps / 100).toFixed(2)}% fee${result.meta.paused ? " (PAUSED)" : ""}`;
    const openCount = result.tasks.filter((t) => t.status === "Open").length;
    els.taskCounts.textContent = `${result.tasks.length} total / ${openCount} open`;
    els.escrowBlock.textContent = `${formatUsdc(result.meta.totalEscrowed)} USDC · #${result.blockNumber.toLocaleString("en-US")}`;
    els.rpcUsed.textContent = `RPC: ${rpc}`;
    setBanner("", "");
    renderChips();
    renderTasks();
  } catch (err) {
    setBanner("error", `Failed to load tasks: ${err.message}`);
  } finally {
    els.refreshBtn.disabled = false;
  }
}

function init() {
  const params = new URLSearchParams(window.location.search);
  const rpcParam = params.get("rpc") || localStorage.getItem("sic_rpc_url") || "";
  if (rpcParam) els.rpcInput.value = rpcParam;

  els.refreshBtn.addEventListener("click", () => {
    const v = els.rpcInput.value.trim();
    if (v) localStorage.setItem("sic_rpc_url", v);
    else localStorage.removeItem("sic_rpc_url");
    load();
  });
  els.resetRpcBtn.addEventListener("click", () => {
    els.rpcInput.value = "";
    localStorage.removeItem("sic_rpc_url");
    load();
  });
  els.searchInput.addEventListener("input", (e) => {
    STATE.query = e.target.value;
    renderTasks();
  });

  load();
}

init();
