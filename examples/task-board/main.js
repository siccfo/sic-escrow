// DOM glue for the SIC task board. Data logic lives in app.js (testable under Node).
import {
  fetchTasks, formatUsdc, formatUtc, formatRelative, shortAddr,
  ACTIVE_STATUSES, COMPLETED_STATUSES, BASESCAN, DEFAULT_CONTRACT, DEFAULT_RPCS,
} from "./app.js";

const params = new URLSearchParams(location.search);
const cfg = window.SIC_CONFIG || {};
const rpcs = params.get("rpc") ? [params.get("rpc"), ...DEFAULT_RPCS] : (cfg.rpcs || DEFAULT_RPCS);
const contract = cfg.contract || DEFAULT_CONTRACT;

let state = { tasks: [], filter: "all" };

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("data-")) node.setAttribute(k, v);
    else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}

function addrLink(addr) {
  if (!addr || /^0x0+$/.test(addr)) return "—";
  const a = el("a", { href: `${BASESCAN}/address/${addr}`, target: "_blank", rel: "noopener", title: addr, text: shortAddr(addr) });
  return a;
}

function render() {
  const board = $("board");
  board.textContent = "";
  const list = state.tasks.filter((t) => {
    if (state.filter === "all") return true;
    if (state.filter === "active") return ACTIVE_STATUSES.has(t.status);
    if (state.filter === "completed") return COMPLETED_STATUSES.has(t.status);
    return t.status === state.filter;
  });
  if (!list.length) {
    board.append(el("p", { class: "empty", text: "No task matches this filter." }));
    return;
  }
  for (const t of list) {
    const active = ACTIVE_STATUSES.has(t.status);
    const card = el("article", { class: `task ${active ? "active" : "completed"}` });
    const head = el("div", { class: "task-head" }, [
      el("span", { class: "task-id", text: `Task #${t.id}` }),
      el("span", { class: `badge status-${t.status.toLowerCase()}`, text: t.status }),
      el("span", { class: "amount", text: `${formatUsdc(t.amount)} USDC` }),
    ]);
    const grid = el("dl", { class: "grid" });
    const rows = [
      ["Deadline", `${formatUtc(t.deadline)} (${formatRelative(t.deadline)})`],
      ["Posted", formatUtc(t.postedAt)],
      ["Submitted", t.submittedAt ? formatUtc(t.submittedAt) : "—"],
      ["Poster", addrLink(t.poster)],
      ["Worker", addrLink(t.worker)],
      ["Spec hash", el("code", { text: t.specHash })],
      ["Result hash", t.resultHash === "0x" + "0".repeat(64) ? "—" : el("code", { text: t.resultHash })],
      ["Fee snapshot", `${t.feeBpsSnapshot} bps`],
    ];
    for (const [k, v] of rows) {
      grid.append(el("dt", { text: k }));
      const dd = el("dd");
      if (typeof v === "string" || v instanceof Node) dd.append(v); else dd.textContent = String(v);
      grid.append(dd);
    }
    const link = el("a", { class: "basescan", href: `${BASESCAN}/address/${contract}#readContract`, target: "_blank", rel: "noopener", text: "View on BaseScan ↗" });
    card.append(head, grid, link);
    board.append(card);
  }
}

async function load() {
  $("error").hidden = true;
  $("loading").hidden = false;
  $("loading").textContent = "Loading tasks from Base mainnet…";
  try {
    const data = await fetchTasks({ rpcs, contract });
    state.tasks = data.tasks;
    $("version").textContent = data.version;
    $("block").textContent = `block ${data.block.toLocaleString("en-US")}`;
    $("task-count").textContent = String(data.tasks.length);
    $("total-escrowed").textContent = formatUsdc(data.totalEscrowed);
    $("rpc-used").textContent = new URL(data.rpc).host;
    $("contract-link").textContent = shortAddr(contract);
    $("contract-link").href = `${BASESCAN}/address/${contract}`;
    $("footer-contract").textContent = contract;
    $("footer-contract").href = `${BASESCAN}/address/${contract}`;
    $("loading").hidden = true;
    render();
  } catch (err) {
    $("loading").hidden = true;
    $("error").hidden = false;
    $("error").textContent = `Could not read the contract: ${err.message}. Try Refresh or another RPC with ?rpc=…`;
  }
}

document.querySelectorAll(".filters button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filters button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.filter = btn.dataset.filter;
    render();
  });
});
$("refresh").addEventListener("click", load);
$("footer-contract").textContent = contract;
$("contract-link").textContent = shortAddr(contract);
load();
