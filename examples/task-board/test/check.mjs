// Read-only check of the SICEscrow contract on Base mainnet.
// Usage: node test/check.mjs   (Node.js 22+, no dependencies)
const CONTRACT = "0x6a156bb17046cb941b79ac7691b242163f98a472";
const RPCS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.llamarpc.com"
];
const SEL_NEXT = "0xfdc3d8d7";
const SEL_TASK = "0x1d65e77e";
const TOPIC_POST = "0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96";
const LOG_SPAN = 5000000;
const LOG_WINDOW = 25000;
const STATUS = ["None", "Open", "Assigned", "Submitted", "Disputed", "Accepted", "Refunded", "Resolved", "Cancelled"];

const pad32 = (n) => BigInt(n).toString(16).padStart(64, "0");

async function post(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

async function withFailover(fn) {
  let last;
  for (const url of RPCS) {
    try {
      return await fn(url);
    } catch (err) {
      last = err;
    }
  }
  throw last;
}

function decode(id, hex) {
  const body = hex.slice(2);
  const w = [];
  for (let i = 0; i < body.length; i += 64) w.push(body.slice(i, i + 64));
  if (w.length < 11) throw new Error(`task ${id}: expected 11 words, got ${w.length}`);
  const num = (x) => Number(BigInt("0x" + x));
  return {
    id,
    poster: "0x" + w[0].slice(24),
    worker: "0x" + w[1].slice(24),
    amount: BigInt("0x" + w[2]),
    posted: null,
    deadline: num(w[3]),
    postedAt: num(w[4]),
    status: num(w[7]),
    specHash: "0x" + w[8]
  };
}

const usdc = (v) => {
  const s = v.toString().padStart(7, "0");
  return s.slice(0, s.length - 6) + "." + s.slice(-6);
};

const next = await withFailover(async (url) => {
  const j = await post(url, { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: CONTRACT, data: SEL_NEXT }, "latest"] });
  if (j.error) throw new Error(j.error.message);
  return Number(BigInt(j.result));
});

if (!(next >= 1)) throw new Error(`unexpected nextTaskId: ${next}`);
const ids = Array.from({ length: next - 1 }, (_, i) => i + 1);

const tasks = ids.length
  ? await withFailover(async (url) => {
      const payload = ids.map((id, i) => ({
        jsonrpc: "2.0",
        id: i + 1,
        method: "eth_call",
        params: [{ to: CONTRACT, data: SEL_TASK + pad32(id) }, "latest"]
      }));
      const res = await post(url, payload);
      const list = Array.isArray(res) ? res : [res];
      const byId = new Map();
      for (const r of list) {
        if (r.error) throw new Error(r.error.message);
        byId.set(r.id, r.result);
      }
      return ids.map((id, i) => decode(id, byId.get(i + 1)));
    })
  : [];


// getTask() zeroes amount when a task settles, so read the original deposit back from the
// TaskPosted log in one bounded 50,000-block window centred on postedAt.
const clock = await withFailover(async (url) => {
  const head = await post(url, { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });
  if (head.error) throw new Error(head.error.message);
  const latest = Number(BigInt(head.result));
  const ref = latest - LOG_SPAN;
  if (ref <= 0) throw new Error("chain too short");
  const res = await post(url, [
    { jsonrpc: "2.0", id: 1, method: "eth_getBlockByNumber", params: ["0x" + latest.toString(16), false] },
    { jsonrpc: "2.0", id: 2, method: "eth_getBlockByNumber", params: ["0x" + ref.toString(16), false] }
  ]);
  const byId = new Map();
  for (const r of (Array.isArray(res) ? res : [res])) {
    if (r.error) throw new Error(r.error.message);
    byId.set(r.id, r.result);
  }
  const secsPerBlock = (Number(BigInt(byId.get(1).timestamp)) - Number(BigInt(byId.get(2).timestamp))) / (latest - ref);
  if (!(secsPerBlock > 0)) throw new Error("bad block time");
  return { ref, refTs: Number(BigInt(byId.get(2).timestamp)), secsPerBlock };
});

for (const t of tasks) {
  if (!(t.postedAt > 0)) continue;
  const est = clock.ref + Math.round((t.postedAt - clock.refTs) / clock.secsPerBlock);
  const windows = [[Math.max(0, est - (LOG_WINDOW - 1)), est + LOG_WINDOW]];
  if (est > LOG_WINDOW) windows.push([Math.max(0, est - 3 * LOG_WINDOW), est - LOG_WINDOW]);
  for (const [lo, hi] of windows) {
    const logs = await withFailover(async (url) => {
      const j = await post(url, {
        jsonrpc: "2.0", id: 1, method: "eth_getLogs",
        params: [{ address: CONTRACT, fromBlock: "0x" + lo.toString(16), toBlock: "0x" + hi.toString(16), topics: [TOPIC_POST, "0x" + pad32(t.id)] }]
      });
      if (j.error) throw new Error(j.error.message);
      return j.result || [];
    });
    const hit = logs.find((l) => "0x" + l.data.slice(2).slice(128, 192) === t.specHash);
    if (hit) {
      t.posted = BigInt("0x" + hit.data.slice(2).slice(0, 64));
      break;
    }
  }
}

console.log(`contract ${CONTRACT} - nextTaskId ${next} - ${tasks.length} task(s)`);
for (const t of tasks) {
  const status = STATUS[t.status] ?? `Status ${t.status}`;
  const posted = t.posted === null ? "posted unknown" : `${usdc(t.posted)} posted, ${usdc(t.amount)} held`;
  console.log(`#${t.id}  ${status.padEnd(9)}  ${posted}  poster ${t.poster}  worker ${t.worker === "0x" + "0".repeat(40) ? "-" : t.worker}`);
}

if (tasks.length !== ids.length) throw new Error("not every task decoded");
if (tasks.some((t) => t.status < 0 || t.status > 8)) throw new Error("status out of range");
const settled = tasks.filter((t) => t.amount === BigInt(0));
const missing = settled.filter((t) => t.posted === null);
if (settled.length && missing.length) throw new Error(`posted amount not recovered for settled task(s): ${missing.map((t) => t.id).join(", ")}`);
if (settled.some((t) => t.posted !== null && t.posted <= BigInt(0))) throw new Error("recovered a non-positive posted amount");
console.log("OK");