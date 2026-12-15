/**
 * Offline safety tests for the SIC agent demo (Bounty W1-2, issue #25).
 *
 *   node sdk/node_modules/tsx/dist/cli.mjs --test examples/agent-demo/safety.test.ts
 *
 * These never open a socket: they check the guards that decide whether a key is allowed to
 * sign at all, and that the event topics used for the read-back are real 32-byte topic0 values.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEV_KEYS, TOPICS, assertChainAllowed, resolveConfig } from "./demo.ts";

const ADDRS = { SIC_ESCROW: `0x${"11".repeat(20)}`, SIC_USDC: `0x${"22".repeat(20)}` };
const OWN = {
  SIC_POSTER_KEY: `0x${"a1".repeat(32)}`,
  SIC_WORKER_KEY: `0x${"b2".repeat(32)}`,
  SIC_BYSTANDER_KEY: `0x${"c3".repeat(32)}`,
};

test("Base mainnet is refused unless the operator opts in", () => {
  assert.throws(() => assertChainAllowed(8453, { allowMainnet: false, usedDevKeys: false }), /8453/);
});

test("Base mainnet still refuses the public development keys after opting in", () => {
  assert.throws(
    () => assertChainAllowed(8453, { allowMainnet: true, usedDevKeys: true }),
    /development keys/,
  );
});

test("Base mainnet is allowed with the opt-in and private keys of my own", () => {
  assert.doesNotThrow(() => assertChainAllowed(8453, { allowMainnet: true, usedDevKeys: false }));
});

test("An unknown chain is refused outright", () => {
  assert.throws(() => assertChainAllowed(1, { allowMainnet: true, usedDevKeys: false }), /Unsupported|8453|chain/i);
  assert.throws(() => assertChainAllowed(999999, { allowMainnet: false, usedDevKeys: true }));
});

test("Local Anvil and Base Sepolia accept the development keys", () => {
  for (const chainId of [31337, 1337, 84532]) {
    assert.doesNotThrow(() => assertChainAllowed(chainId, { allowMainnet: false, usedDevKeys: true }));
  }
});

test("The demo is a dry run unless --write is passed", () => {
  const dry = resolveConfig({ ...process.env, ...ADDRS }, []);
  const wet = resolveConfig({ ...process.env, ...ADDRS }, ["--write"]);
  assert.equal(dry.write, false);
  assert.equal(wet.write, true);
  assert.equal(dry.usedDevKeys, true, "defaults must be the published throwaway keys");
  assert.equal(dry.amount, 20000n, "default is 0.02 USDC, small enough for a mainnet round trip");
});

test("Bad keys, duplicate keys and a zero amount are refused before any request is made", () => {
  assert.throws(() => resolveConfig({ ...process.env, ...ADDRS, SIC_POSTER_KEY: "abc" }, []), /SIC_POSTER_KEY/);
  assert.throws(
    () => resolveConfig({ ...process.env, ...ADDRS, SIC_WORKER_KEY: DEV_KEYS.poster }, []),
    /two different keys/,
  );
  assert.throws(() => resolveConfig({ ...process.env, ...ADDRS, SIC_DEMO_AMOUNT: "0" }, []), /SIC_DEMO_AMOUNT/);
  assert.throws(() => resolveConfig({ ...process.env, ...ADDRS, SIC_DEMO_AMOUNT: "-5" }, []), /SIC_DEMO_AMOUNT/);
  assert.throws(() => resolveConfig({ ...process.env, ...ADDRS, SIC_DEMO_AMOUNT: "not-a-number" }, []));
});

test("An explicit key set is not treated as the development set", () => {
  const cfg = resolveConfig({ ...process.env, ...ADDRS, ...OWN }, ["--write"]);
  assert.equal(cfg.usedDevKeys, false);
  assert.equal(cfg.posterKey, OWN.SIC_POSTER_KEY);
  assert.notEqual(cfg.workerKey, cfg.posterKey);
  assert.equal(cfg.escrow, ADDRS.SIC_ESCROW);
  assert.equal(cfg.usdc, ADDRS.SIC_USDC);
});

test("Every recorded topic0 is a keccak256 hash and they are all distinct", () => {
  const values = Object.values(TOPICS);
  assert.equal(values.length, 5);
  for (const topic of values) assert.match(topic, /^0x[0-9a-f]{64}$/);
  assert.equal(new Set(values).size, 5);
});
