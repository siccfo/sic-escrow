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
    deadline: num(w[3]),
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

console.log(`contract ${CONTRACT} - nextTaskId ${next} - ${tasks.length} task(s)`);
for (const t of tasks) {
  const status = STATUS[t.status] ?? `Status ${t.status}`;
  console.log(`#${t.id}  ${status.padEnd(9)}  ${usdc(t.amount)} USDC  poster ${t.poster}  worker ${t.worker === "0x" + "0".repeat(40) ? "-" : t.worker}`);
}

if (tasks.length !== ids.length) throw new Error("not every task decoded");
if (tasks.some((t) => t.status < 0 || t.status > 8)) throw new Error("status out of range");
console.log("OK");