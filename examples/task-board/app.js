// MIT License — Read-only SIC Escrow Task Board (Base Mainnet)
// Zero external dependencies, no wallet connect, no keys, no backend.

export const CONTRACT_ADDRESS = "0x6a156bb17046cb941b79ac7691b242163f98a472";
export const BASESCAN_BASE_URL = "https://basescan.org";
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const ZERO_BYTES32 =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

export const DEFAULT_RPCS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.llamarpc.com",
];

// Exact 4-byte Keccak-256 selectors from SICEscrow.sol (v0.3.0)
export const SELECTORS = {
  VERSION: "0xffa1ad74",
  nextTaskId: "0xfdc3d8d7",
  getTask: "0x1d65e77e",
  totalEscrowed: "0xf9168231",
  feeBps: "0x24a9d853",
};

export const STATUS_NAMES = [
  "None",
  "Open",
  "Assigned",
  "Submitted",
  "Disputed",
  "Accepted",
  "Refunded",
  "Resolved",
  "Cancelled",
];

const BATCH_SIZE = 20;

export function encodeUint256(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

export function decodeAbiString(hex) {
  if (!hex || hex === "0x") return "";
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length < 128) return "";
  const offsetBytes = parseInt(clean.slice(0, 64), 16);
  const lenPos = offsetBytes * 2;
  const byteLen = parseInt(clean.slice(lenPos, lenPos + 64), 16);
  const strHex = clean.slice(lenPos + 64, lenPos + 64 + byteLen * 2);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    bytes[i] = parseInt(strHex.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

export function decodeTaskStruct(taskId, hex) {
  if (!hex || !hex.startsWith("0x")) {
    throw new Error(`Invalid getTask(${taskId}) hex payload`);
  }
  const clean = hex.slice(2);
  if (clean.length < 11 * 64) {
    throw new Error(
      `Truncated getTask(${taskId}) payload: got ${clean.length} hex chars`,
    );
  }
  const word = (idx) => clean.slice(idx * 64, (idx + 1) * 64);
  const statusCode = Number(BigInt("0x" + word(7)));

  return {
    id: Number(taskId),
    poster: "0x" + word(0).slice(24),
    worker: "0x" + word(1).slice(24),
    amountRaw: BigInt("0x" + word(2)),
    deadline: Number(BigInt("0x" + word(3))),
    postedAt: Number(BigInt("0x" + word(4))),
    submittedAt: Number(BigInt("0x" + word(5))),
    feeBpsSnapshot: Number(BigInt("0x" + word(6))),
    statusCode,
    status: STATUS_NAMES[statusCode] || `Unknown(${statusCode})`,
    specHash: "0x" + word(8),
    resultHash: "0x" + word(9),
    disputeReasonHash: "0x" + word(10),
  };
}

export function formatUsdc(rawAmount) {
  const n = BigInt(rawAmount);
  const whole = n / 1_000_000n;
  const frac = (n % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac.padEnd(2, "0")} USDC` : `${whole}.00 USDC`;
}

export function formatUtc(unixSeconds) {
  if (!unixSeconds) return "—";
  const d = new Date(unixSeconds * 1000);
  return d.toISOString().replace("T", " ").replace(".000Z", " UTC");
}

export function formatRelativeTime(unixSeconds, nowMs = Date.now()) {
  if (!unixSeconds) return "";
  const diffSec = Math.round(unixSeconds - nowMs / 1000);
  const abs = Math.abs(diffSec);
  const future = diffSec >= 0;

  let unit;
  if (abs < 60) {
    unit = `${abs}s`;
  } else if (abs < 3600) {
    unit = `${Math.floor(abs / 60)}m`;
  } else if (abs < 86400) {
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    unit = m > 0 ? `${h}h ${m}m` : `${h}h`;
  } else {
    const d = Math.floor(abs / 86400);
    const h = Math.floor((abs % 86400) / 3600);
    unit = h > 0 ? `${d}d ${h}h` : `${d}d`;
  }

  return future ? `in ${unit}` : `${unit} ago`;
}

function shortHex(hex, head = 6, tail = 4) {
  if (!hex || hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head + 2)}…${hex.slice(-tail)}`;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function rpcBatchCall(rpcUrl, calls, maxRetries = 3) {
  let lastError;
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(calls),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status === 429 || res.status >= 500) {
        lastError = new Error(`RPC HTTP ${res.status} (${res.statusText || "rate-limited"})`);
        if (attempt < maxRetries) {
          await sleep(600 * 2 ** (attempt - 1));
          continue;
        }
        throw lastError;
      }

      if (!res.ok) {
        throw new Error(`RPC HTTP ${res.status}`);
      }

      const json = await res.json();
      if (!Array.isArray(json)) {
        throw new Error(json?.error?.message || "Unexpected non-batch JSON-RPC response");
      }

      const map = new Map();
      for (const item of json) {
        if (item.error) {
          throw new Error(`RPC error: ${item.error.message || JSON.stringify(item.error)}`);
        }
        map.set(item.id, item.result);
      }
      return map;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(500 * attempt);
      }
    }
  }
  throw lastError;
}

export async function fetchBoardState(preferredRpc) {
  const candidates = [];
  if (preferredRpc && preferredRpc.trim()) {
    candidates.push(preferredRpc.trim());
  }
  for (const url of DEFAULT_RPCS) {
    if (!candidates.includes(url)) candidates.push(url);
  }

  let activeRpc = null;
  let metaMap = null;
  const errors = [];

  for (const url of candidates) {
    try {
      metaMap = await rpcBatchCall(url, [
        { jsonrpc: "2.0", id: "version", method: "eth_call", params: [{ to: CONTRACT_ADDRESS, data: SELECTORS.VERSION }, "latest"] },
        { jsonrpc: "2.0", id: "nextTaskId", method: "eth_call", params: [{ to: CONTRACT_ADDRESS, data: SELECTORS.nextTaskId }, "latest"] },
        { jsonrpc: "2.0", id: "totalEscrowed", method: "eth_call", params: [{ to: CONTRACT_ADDRESS, data: SELECTORS.totalEscrowed }, "latest"] },
        { jsonrpc: "2.0", id: "feeBps", method: "eth_call", params: [{ to: CONTRACT_ADDRESS, data: SELECTORS.feeBps }, "latest"] },
      ]);
      activeRpc = url;
      break;
    } catch (err) {
      errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!activeRpc || !metaMap) {
    throw new Error(`All Base RPC endpoints failed.\n${errors.join("\n")}`);
  }

  const version = decodeAbiString(metaMap.get("version")) || "SICEscrow";
  const nextTaskId = Number(BigInt(metaMap.get("nextTaskId") || "0x1"));
  const totalEscrowedRaw = BigInt(metaMap.get("totalEscrowed") || "0x0");
  const feeBps = Number(BigInt(metaMap.get("feeBps") || "0x0"));

  const totalCount = Math.max(0, nextTaskId - 1);
  const tasks = [];

  for (let start = 1; start <= totalCount; start += BATCH_SIZE) {
    const end = Math.min(totalCount, start + BATCH_SIZE - 1);
    const batch = [];
    for (let id = start; id <= end; id += 1) {
      batch.push({
        jsonrpc: "2.0",
        id,
        method: "eth_call",
        params: [
          { to: CONTRACT_ADDRESS, data: SELECTORS.getTask + encodeUint256(id) },
          "latest",
        ],
      });
    }
    const taskMap = await rpcBatchCall(activeRpc, batch);
    for (let id = start; id <= end; id += 1) {
      const hex = taskMap.get(id);
      if (hex) {
        tasks.push(decodeTaskStruct(id, hex));
      }
    }
  }

  return {
    rpcUrl: activeRpc,
    version,
    nextTaskId,
    totalEscrowedRaw,
    feeBps,
    tasks,
    fetchedAtIso: new Date().toISOString(),
  };
}

// Browser UI wiring (skipped when imported in Node verification script)
if (typeof document !== "undefined") {
  const STORAGE_KEY = "sic_task_board_rpc";
  const rpcInput = document.getElementById("rpcInput");
  const reloadBtn = document.getElementById("reloadBtn");
  const resetRpcBtn = document.getElementById("resetRpcBtn");
  const rpcStatus = document.getElementById("rpcStatus");
  const versionPill = document.getElementById("versionPill");
  const feePill = document.getElementById("feePill");
  const tvlPill = document.getElementById("tvlPill");
  const statTotal = document.getElementById("statTotal");
  const statOpen = document.getElementById("statOpen");
  const statProgress = document.getElementById("statProgress");
  const statPaid = document.getElementById("statPaid");
  const filtersEl = document.getElementById("statusFilters");
  const sortSelect = document.getElementById("sortSelect");
  const errorBanner = document.getElementById("errorBanner");
  const taskListEl = document.getElementById("taskList");

  let boardState = null;
  let activeFilter = "All";

  const params = new URLSearchParams(window.location.search);
  const initialRpc =
    params.get("rpc") || localStorage.getItem(STORAGE_KEY) || DEFAULT_RPCS[0];
  rpcInput.value = initialRpc;

  function escapeHtml(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function addressLink(addr) {
    if (!addr || addr.toLowerCase() === ZERO_ADDRESS) {
      return `<span class="muted">Unassigned</span>`;
    }
    return `<a href="${BASESCAN_BASE_URL}/address/${addr}" target="_blank" rel="noreferrer" title="${addr}"><code>${shortHex(addr, 6, 4)}</code></a>`;
  }

  function renderFilters(tasks) {
    const counts = { All: tasks.length };
    for (const s of STATUS_NAMES.slice(1)) counts[s] = 0;
    for (const t of tasks) counts[t.status] = (counts[t.status] || 0) + 1;

    const visibleKeys = ["All", "Open", "Assigned", "Submitted", "Disputed", "Accepted", "Resolved", "Refunded", "Cancelled"];
    filtersEl.innerHTML = visibleKeys
      .filter((k) => k === "All" || k === "Open" || counts[k] > 0)
      .map(
        (k) =>
          `<button type="button" class="filter-chip ${activeFilter === k ? "active" : ""}" data-status="${k}">${k} (${counts[k] || 0})</button>`,
      )
      .join("");

    for (const btn of filtersEl.querySelectorAll(".filter-chip")) {
      btn.addEventListener("click", () => {
        activeFilter = btn.dataset.status || "All";
        renderAll();
      });
    }
  }

  function sortTasks(list) {
    const mode = sortSelect.value;
    const copy = [...list];
    if (mode === "open-first") {
      copy.sort((a, b) => {
        const ao = a.status === "Open" ? 0 : 1;
        const bo = b.status === "Open" ? 0 : 1;
        return ao !== bo ? ao - bo : b.id - a.id;
      });
    } else if (mode === "id-desc") {
      copy.sort((a, b) => b.id - a.id);
    } else if (mode === "id-asc") {
      copy.sort((a, b) => a.id - b.id);
    } else if (mode === "amount-desc") {
      copy.sort((a, b) => (b.amountRaw > a.amountRaw ? 1 : b.amountRaw < a.amountRaw ? -1 : b.id - a.id));
    }
    return copy;
  }

  function renderAll() {
    if (!boardState) return;
    const tasks = boardState.tasks;
    renderFilters(tasks);

    const openCount = tasks.filter((t) => t.status === "Open").length;
    const progressCount = tasks.filter((t) =>
      ["Assigned", "Submitted", "Disputed"].includes(t.status),
    ).length;
    const paidCount = tasks.filter((t) =>
      ["Accepted", "Resolved"].includes(t.status),
    ).length;

    statTotal.textContent = String(tasks.length);
    statOpen.textContent = String(openCount);
    statProgress.textContent = String(progressCount);
    statPaid.textContent = String(paidCount);

    const filtered = sortTasks(
      activeFilter === "All"
        ? tasks
        : tasks.filter((t) => t.status === activeFilter),
    );

    if (filtered.length === 0) {
      taskListEl.innerHTML = `<div class="empty-state">No tasks match filter <strong>${escapeHtml(activeFilter)}</strong>.</div>`;
      return;
    }

    taskListEl.innerHTML = filtered
      .map((t) => {
        const isOpen = t.status === "Open";
        const isSettledZero =
          t.amountRaw === 0n &&
          ["Accepted", "Refunded", "Resolved", "Cancelled"].includes(t.status);
        const amountNote = isSettledZero
          ? "Escrow released on settlement"
          : `Protocol fee snapshot: ${(t.feeBpsSnapshot / 100).toFixed(2)}%`;

        const statusClass = `badge-${t.status.toLowerCase()}`;
        const readTaskUrl = `${BASESCAN_BASE_URL}/address/${CONTRACT_ADDRESS}#readContract`;
        const txsUrl = `${BASESCAN_BASE_URL}/address/${CONTRACT_ADDRESS}`;

        return `<article class="task-card ${isOpen ? "is-open" : ""}">
          <div class="task-top">
            <div class="task-id-group">
              <span class="task-id">Task #${t.id}</span>
              <span class="badge ${statusClass}">${escapeHtml(t.status)}</span>
            </div>
            <div class="amount-box">
              <div class="amount-val">${escapeHtml(formatUsdc(t.amountRaw))}</div>
              <div class="amount-note">${escapeHtml(amountNote)}</div>
            </div>
          </div>

          <div class="task-fields">
            <div>
              <div class="field-label">Deadline</div>
              <div>${escapeHtml(formatUtc(t.deadline))} <span class="muted">(${escapeHtml(formatRelativeTime(t.deadline))})</span></div>
            </div>
            <div>
              <div class="field-label">Poster</div>
              <div>${addressLink(t.poster)}</div>
            </div>
            <div>
              <div class="field-label">Worker</div>
              <div>${addressLink(t.worker)}</div>
            </div>
            <div>
              <div class="field-label">Spec Hash</div>
              <div><code title="${escapeHtml(t.specHash)}">${escapeHtml(shortHex(t.specHash, 10, 8))}</code></div>
            </div>
          </div>

          <div class="task-footer">
            <span>Posted: ${escapeHtml(formatUtc(t.postedAt))}${t.submittedAt ? ` · Submitted: ${escapeHtml(formatUtc(t.submittedAt))}` : ""}</span>
            <span>
              <a href="${readTaskUrl}" target="_blank" rel="noreferrer">Inspect getTask(${t.id}) on BaseScan</a>
              ·
              <a href="${txsUrl}" target="_blank" rel="noreferrer">Contract Txs</a>
            </span>
          </div>
        </article>`;
      })
      .join("\n");
  }

  async function load() {
    errorBanner.classList.add("hidden");
    const chosen = rpcInput.value.trim() || DEFAULT_RPCS[0];
    localStorage.setItem(STORAGE_KEY, chosen);
    rpcStatus.textContent = `Fetching tasks via ${chosen} (batched JSON-RPC)…`;
    taskListEl.innerHTML = `<div class="empty-state">Loading on-chain tasks from Base mainnet…</div>`;

    try {
      boardState = await fetchBoardState(chosen);
      rpcInput.value = boardState.rpcUrl;
      versionPill.textContent = `Version: ${boardState.version}`;
      feePill.textContent = `Fee: ${(boardState.feeBps / 100).toFixed(2)}%`;
      tvlPill.textContent = `Escrowed: ${formatUsdc(boardState.totalEscrowedRaw)}`;
      rpcStatus.textContent = `Connected to ${boardState.rpcUrl} · nextTaskId=${boardState.nextTaskId} · Updated ${boardState.fetchedAtIso}`;
      renderAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errorBanner.textContent = `Failed to load Base mainnet tasks: ${msg}. Try another public Base RPC URL above and click Refresh.`;
      errorBanner.classList.remove("hidden");
      rpcStatus.textContent = "RPC connection error";
      taskListEl.innerHTML = "";
    }
  }

  reloadBtn.addEventListener("click", load);
  resetRpcBtn.addEventListener("click", () => {
    rpcInput.value = DEFAULT_RPCS[0];
    localStorage.removeItem(STORAGE_KEY);
    load();
  });
  sortSelect.addEventListener("change", renderAll);

  load();
}
