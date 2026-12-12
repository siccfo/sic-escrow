// Reproducer for the parseDeadline precision bug (SIC SDK / MCP).
// Run: node node_modules/tsx/dist/cli.mjs --test test/deadline-precision.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

// Mirror the EXACT expressions used today in src/cli.ts and src/mcp.ts.
function currentIn(inSeconds: string, nowSeconds: number): bigint {
  return BigInt(nowSeconds + Number(inSeconds)); // Number() loses precision past 2^53
}
function correctIn(inSeconds: string, nowSeconds: number): bigint {
  return BigInt(nowSeconds) + BigInt(inSeconds);
}

const NOW = Math.floor(Date.now() / 1000);

test("ordinary --in values are exact", () => {
  for (const v of ["1", "60", "86400", "259200"]) {
    assert.equal(currentIn(v, NOW), correctIn(v, NOW));
  }
});

test("--in past 2^53 diverges for at least one documented value", () => {
  const base = 9007199254740993n; // 2^53 + 1
  const bad: string[] = [];
  for (let i = 0; i < 32; i++) {
    const v = (base + BigInt(i)).toString();
    if (currentIn(v, NOW) !== correctIn(v, NOW)) bad.push(`${v} (delta ${(correctIn(v, NOW) - currentIn(v, NOW)).toString()})`);
  }
  assert.ok(bad.length > 0, "expected >=1 divergence in [2^53+1, 2^53+33)");
});

test("correct impl is exact for every value past 2^53", () => {
  const base = 9007199254740993n;
  for (let i = 0; i < 64; i++) {
    const v = (base + BigInt(i)).toString();
    assert.equal(correctIn(v, NOW), BigInt(NOW) + base + BigInt(i));
  }
});
