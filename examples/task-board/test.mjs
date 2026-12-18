// Run: node --test examples/task-board/test.mjs
// Unit tests (offline) + one live read test against Base mainnet (tasks 1–4 exist).
import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeGetTask, decodeTask, decodeString, decodeUint,
  formatUsdc, formatRelative, shortAddr,
  fetchTasks, DEFAULT_CONTRACT, STATUS_NAMES,
} from "./app.js";

const WORD = (n) => BigInt(n).toString(16).padStart(64, "0");
const ADDR = (a) => "0".repeat(24) + a.replace(/^0x/, "");

function fixtureTask({
  poster = "bfca846b00000000000000000000000000000001",
  worker = "bea03ee700000000000000000000000000000002",
  amount = 5000000n,
  deadline = 1797694408n,
  status = 5,
  feeBps = 50,
} = {}) {
  const words = [
    ADDR(poster), ADDR(worker), WORD(amount), WORD(deadline), WORD(1796484849n),
    WORD(1796538847n), WORD(feeBps), WORD(status),
    "7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a",
    "7ff7d78782000000000000000000000000000000000000000000000000000000",
    "0".repeat(64),
  ];
  return "0x" + words.join("");
}

test("encodeGetTask: selector 0x1d65e77e + padded id", () => {
  assert.equal(encodeGetTask(2), "0x1d65e77e" + "0".repeat(63) + "2");
  assert.equal(encodeGetTask(0x1a), "0x1d65e77e" + "0".repeat(62) + "1a");
});

test("decodeTask: parses all 11 words", () => {
  const t = decodeTask(fixtureTask());
  assert.equal(t.poster, "0xbfca846b00000000000000000000000000000001");
  assert.equal(t.worker, "0xbea03ee700000000000000000000000000000002");
  assert.equal(t.amount, 5000000n);
  assert.equal(t.deadline, 1797694408n);
  assert.equal(t.postedAt, 1796484849n);
  assert.equal(t.submittedAt, 1796538847n);
  assert.equal(t.feeBpsSnapshot, 50);
  assert.equal(t.statusIndex, 5);
  assert.equal(t.status, "Accepted");
  assert.equal(t.specHash, "0x7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a");
  assert.ok(t.resultHash.startsWith("0x7ff7d78782"));
});

test("decodeTask: rejects short return", () => {
  assert.throws(() => decodeTask("0x" + "00".repeat(32)), /short getTask/);
});

test("decodeString / decodeUint", () => {
  const s = "SICEscrow-0.3.0";
  const hex = "0x" + WORD(32) + WORD(Buffer.byteLength(s)) + Buffer.from(s).toString("hex").padEnd(64, "0");
  assert.equal(decodeString(hex), s);
  assert.equal(decodeUint("0x" + WORD(5)), 5n);
});

test("formatUsdc: exact 6-decimal formatting", () => {
  assert.equal(formatUsdc(0n), "0");
  assert.equal(formatUsdc(1000000n), "1");
  assert.equal(formatUsdc(14925000n), "14.925");
  assert.equal(formatUsdc(4975000n), "4.975");
  assert.equal(formatUsdc(1n), "0.000001");
});

test("status table matches contract enum", () => {
  assert.deepEqual(STATUS_NAMES, ["None", "Open", "Assigned", "Submitted", "Disputed", "Accepted", "Refunded", "Resolved", "Cancelled"]);
});

test("formatRelative", () => {
  assert.equal(formatRelative(1000 + 7200, 1000), "in 2h");
  assert.equal(formatRelative(1000, 1000 + 3 * 86400), "3d ago");
  assert.equal(formatRelative(0, 1000), "—");
});

test("shortAddr", () => {
  assert.equal(shortAddr("0x6a156bb17046cb941b79ac7691b242163f98a472"), "0x6a15…a472");
});

test("rpc fallback: first endpoint 429 then second endpoint used", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(url);
    if (url.includes("bad")) return { status: 429, ok: false, async json() { return {}; } };
    const body = JSON.parse(opts.body);
    const single = !Array.isArray(body);
    const answer = (req) => {
      if (req.method === "eth_blockNumber") return { jsonrpc: "2.0", id: req.id, result: "0x10" };
      if (req.method === "eth_call") {
        if (req.params[0].data.startsWith("0xffa1ad74")) return { jsonrpc: "2.0", id: req.id, result: "0x" + WORD(32) + WORD(15) + Buffer.from("SICEscrow-0.3.0").toString("hex").padEnd(64, "0") };
        if (req.params[0].data.startsWith("0xfdc3d8d7")) return { jsonrpc: "2.0", id: req.id, result: "0x" + WORD(0) };
        if (req.params[0].data.startsWith("0xf9168231")) return { jsonrpc: "2.0", id: req.id, result: "0x" + WORD(0) };
      }
      return { jsonrpc: "2.0", id: req.id, result: "0x" };
    };
    return { status: 200, ok: true, async json() { return single ? answer(body) : body.map(answer); } };
  };
  const data = await fetchTasks({ rpcs: ["https://bad.invalid", "https://good.invalid"], fetchImpl });
  assert.equal(data.version, "SICEscrow-0.3.0");
  assert.equal(data.nextTaskId, 0);
  assert.equal(data.tasks.length, 0);
  assert.ok(calls.filter((u) => u.includes("good")).length >= 2);
});

// ---------------- LIVE (Base mainnet, read-only) ----------------
test("LIVE: reads SICEscrow on Base mainnet at one pinned block, tasks 1–4 exist", async () => {
  let httpCalls = 0;
  const seenTags = new Set();
  const fetchImpl = async (url, opts) => {
    httpCalls++;
    const res = await fetch(url, opts);
    const clone = res.clone();
    res.json = () => clone.json();
    const body = JSON.parse(opts.body);
    const reqs = Array.isArray(body) ? body : [body];
    for (const r of reqs) if (r.method === "eth_call") seenTags.add(r.params[1]);
    return res;
  };
  const data = await fetchTasks({ contract: DEFAULT_CONTRACT, fetchImpl });
  assert.equal(data.version, "SICEscrow-0.3.0");
  assert.equal(data.contract, "0x6a156bb17046cb941b79ac7691b242163f98a472");
  assert.ok(data.block > 70_000_000, `unexpected block ${data.block}`);
  assert.equal(data.tasks.length, data.nextTaskId - 1);
  assert.ok(data.tasks.length >= 4, "tasks 1–4 should exist");
  for (let i = 1; i <= 4; i++) assert.ok(data.tasks.find((t) => t.id === i), `task ${i} present`);
  const t2 = data.tasks.find((t) => t.id === 2);
  assert.equal(t2.specHash, "0x7e08fd58cf857a7b1fc89d92146bd1f5c4d1fe10ea0d7c8a04ff6a91c47d661a");
  assert.equal(t2.status, "Accepted");
  assert.ok(httpCalls <= 4, `too many HTTP calls: ${httpCalls}`);
  assert.equal(seenTags.size, 1, `eth_call not pinned to one block: ${[...seenTags]}`);
  console.log(`LIVE OK block=${data.block} version=${data.version} tasks=${data.tasks.length} httpCalls=${httpCalls} rpc=${data.rpc} statuses=${data.tasks.map((t) => t.status).join(",")}`);
});
