#!/usr/bin/env node
// Read-only check of the board's decoding against the live Base mainnet contract.
// Run: node examples/task-board/verify.mjs [rpcUrl]
// No keys, no wallet, no writes. Exits non-zero if an assertion fails.
const CONTRACT = "0x6a156bb17046cb941b79ac7691b242163f98a472";
const RPCS = [process.argv[2], "https://mainnet.base.org", "https://base-rpc.publicnode.com"]
  .filter(Boolean);
const SEL = { nextTaskId: "0xfdc3d8d7", getTask: "0x1d65e77e", version: "0xffa1ad74", feeBps: "0x24a9d853", totalEscrowed: "0xf9168231" };
const TOPIC_TASK_POSTED = "0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96";
const STATUS = ["None","Open","Assigned","Submitted","Disputed","Accepted","Refunded","Resolved","Cancelled"];

const hexId = (n) => "0x" + BigInt(n).toString(16).padStart(64, "0");
const word = (d, i) => d.slice(2 + i * 64, 2 + (i + 1) * 64);
const toInt = (w) => BigInt(String(w).startsWith("0x") ? w : "0x" + w);
const toAddr = (w) => "0x" + w.slice(24);
const usdc = (v) => {
  const b = BigInt(v), whole = b / 1000000n, frac = (b % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};

let rpcUrl = null;
async function post(url, payload, timeout = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}
async function call(method, params) {
  const body = await post(rpcUrl, { jsonrpc: "2.0", id: 1, method, params });
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}
async function batch(calls) {
  const body = await post(rpcUrl, calls.map((c, i) => ({ jsonrpc: "2.0", id: i + 1, method: c.method, params: c.params })), 30000);
  if (!Array.isArray(body)) throw new Error("provider ignored the batch request");
  const out = new Array(calls.length);
  for (const item of body) if (item && typeof item.id === "number") out[item.id - 1] = item.error ? { error: item.error } : { result: item.result };
  return out;
}

const checks = [];
function check(name, cond, detail = "") {
  checks.push({ name, ok: !!cond, detail });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

(async () => {
  for (const url of RPCS) {
    try { const id = await post(url, { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }); if (Number(BigInt(id.result)) === 8453) { rpcUrl = url; break; } }
    catch { /* try next provider */ }
  }
  if (!rpcUrl) { console.error("No usable Base RPC among: " + RPCS.join(", ")); process.exit(1); }
  console.log(`RPC: ${rpcUrl}\nContract: ${CONTRACT}\n`);

  const [blockHex, ver, feeHex, escHex, nextHex] = await batch([
    { method: "eth_blockNumber", params: [] },
    { method: "eth_call", params: [{ to: CONTRACT, data: SEL.version }, "latest"] },
    { method: "eth_call", params: [{ to: CONTRACT, data: SEL.feeBps }, "latest"] },
    { method: "eth_call", params: [{ to: CONTRACT, data: SEL.totalEscrowed }, "latest"] },
    { method: "eth_call", params: [{ to: CONTRACT, data: SEL.nextTaskId }, "latest"] }
  ]).then(r => r.map(x => x.result));

  const len = Number(toInt(word(ver, 1)));
  const version = Buffer.from(ver.slice(2 + 128, 2 + 128 + len * 2), "hex").toString("utf8");
  check("VERSION() is a SICEscrow release", /^SICEscrow-\d+\.\d+\.\d+$/.test(version), version);
  check("feeBps() is within the 99 bps ceiling", Number(toInt(word(feeHex, 0))) <= 99, `${Number(toInt(word(feeHex, 0)))} bps`);
  const nextTaskId = Number(toInt(word(nextHex, 0)));
  check("nextTaskId() is at least 5 (tasks 1-4 exist)", nextTaskId >= 5, `nextTaskId=${nextTaskId}`);

  const ids = Array.from({ length: nextTaskId - 1 }, (_, i) => i + 1);
  const rows = await batch(ids.map(id => ({ method: "eth_call", params: [{ to: CONTRACT, data: SEL.getTask + hexId(id).slice(2) }, "latest"] })))
    .then(r => r.map((x, j) => ({ id: ids[j], result: x.result, error: x.error })))
    .then(rs => rs.filter(r => r.result && r.result !== "0x").map(r => {
      const w = (i) => word(r.result, i);
      return { id: r.id, poster: toAddr(w(0)), worker: toAddr(w(1)), escrow: toInt(w(2)), deadline: Number(toInt(w(3))), status: STATUS[Number(toInt(w(7)))], postedAt: Number(toInt(w(4))) };
    }));

  check("getTask() decodes for every task id below nextTaskId", rows.length === ids.length, `${rows.length}/${ids.length}`);
  check("every task has a poster and a deadline", rows.every(r => r.poster !== "0x0000000000000000000000000000000000000000" && r.deadline > 0));
  check("every status maps to a known enum name", rows.every(r => STATUS.includes(r.status)));

  // Posted amounts: the board recovers them from TaskPosted logs, because getTask().amount is
  // the escrow still locked. Free providers cap eth_getLogs ranges, so instead of scanning
  // millions of blocks this check decodes the posting transactions themselves.
  const POST_TX = {
    2: "0x8ea6660e0d08eda190e46a6ab3902e4b093d874dcafaf5caca50af816a106bb5",
    3: "0xf2904ece68f769d0bb53a7cb348664e84fb78356a2c44dd87f655c85bada3122",
    4: "0x661c151552a7de1215175a13ef5613e76a0a19fe801ffa4c77247318773d868f"
  };
  let decoded = 0;
  for (const [taskId, txHash] of Object.entries(POST_TX)) {
    let receipt = null;
    for (const u of [rpcUrl, ...RPCS]) {
      try { const saved = rpcUrl; rpcUrl = u; receipt = await call("eth_getTransactionReceipt", [txHash]); rpcUrl = u; break; }
      catch { rpcUrl = rpcUrl; }
    }
    if (!receipt) { console.log(`WARN  could not fetch receipt for task ${taskId} post tx`); continue; }
    const log = receipt.logs.find(l => l.address.toLowerCase() === CONTRACT && l.topics[0] === TOPIC_TASK_POSTED);
    if (!log) { check(`task ${taskId}: post tx carries a TaskPosted log`, false); continue; }
    const id = Number(toInt(log.topics[1]));
    const amount = toInt(word(log.data, 0));
    const deadline = Number(toInt(word(log.data, 1)));
    const ok = id === Number(taskId) && amount === 5000000n && deadline > 0;
    check(`task ${taskId}: TaskPosted decodes from its post tx (5 USDC)`, ok, `id=${id} amount=${usdc(amount)} USDC`);
    if (ok) decoded++;
  }
  check("the board's posted-amount decoder works on real postings", decoded === 3, `${decoded}/3 receipts`);

  const failed = checks.filter(c => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed at block ${Number(BigInt(blockHex))}.`);
  process.exit(failed.length ? 1 : 0);
})().catch(err => { console.error("ERROR " + err.message); process.exit(1); });
