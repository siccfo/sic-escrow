// SPDX-License-Identifier: MIT
// Minimal JSON-RPC client: batched eth_call, bounded retries, endpoint fallback.
// No API keys, no tracking, no third-party libraries.

export const DEFAULT_ENDPOINTS = [
  'https://mainnet.base.org',
  'https://base-rpc.publicnode.com',
  'https://base.llamarpc.com',
];

export const CHAIN_ID = 8453;

export class RpcError extends Error {
  constructor(message, { code = null, endpoint = null, retryable = false } = {}) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.endpoint = endpoint;
    this.retryable = retryable;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryable(message, code) {
  if ([429, -32005, -32603, 502, 503, 504].includes(code)) return true;
  return /rate.?limit|too many requests|timeout|temporar|capacity|busy|fetch failed/i.test(String(message));
}

export function createRpc({
  endpoints = DEFAULT_ENDPOINTS,
  batchSize = 20,
  timeoutMs = 12000,
  maxAttempts = 3,
  onNotice = () => {},
} = {}) {
  let active = 0;

  async function post(body, endpoint) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) {
        const status = response.status;
        throw new RpcError(`${endpoint} returned HTTP ${status}`, {
          code: status,
          endpoint,
          retryable: isRetryable('http', status),
        });
      }
      return await response.json();
    } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError(`${endpoint}: ${error.message}`, { endpoint, retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }

  async function withRetries(operation, label) {
    let lastError = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const endpoint = endpoints[active % endpoints.length];
      try {
        return await operation(endpoint);
      } catch (error) {
        lastError = error;
        if (!error.retryable) throw error;
        onNotice(`${label} failed on ${new URL(endpoint).host} (attempt ${attempt + 1}/${maxAttempts}): ${error.message}`);
        active += 1;
        await sleep(Math.min(900, 220 * 2 ** attempt));
      }
    }
    throw lastError ?? new RpcError(`${label} failed`);
  }

  function unwrap(payload, endpoint) {
    if (payload && payload.error) {
      throw new RpcError(`${endpoint}: ${payload.error.message}`, {
        code: payload.error.code,
        endpoint,
        retryable: isRetryable(payload.error.message, payload.error.code),
      });
    }
    return payload?.result;
  }

  async function call(method, params = []) {
    return withRetries(async (endpoint) => {
      const payload = await post({ jsonrpc: '2.0', id: 1, method, params }, endpoint);
      return unwrap(payload, endpoint);
    }, method);
  }

  // One HTTP request carries up to `batchSize` eth_calls, which keeps us well inside
  // public RPC rate limits even when the board has hundreds of tasks.
  async function ethCallMany(calls) {
    if (!calls.length) return [];
    const groups = [];
    for (let i = 0; i < calls.length; i += batchSize) groups.push(calls.slice(i, i + batchSize));

    const results = [];
    for (const group of groups) {
      const payload = await withRetries(async (endpoint) => {
        const body = group.map((c, index) => ({
          jsonrpc: '2.0',
          id: index + 1,
          method: 'eth_call',
          params: [{ to: c.to, data: c.data }, 'latest'],
        }));
        return post(body, endpoint);
      }, `eth_call batch of ${group.length}`);

      if (!Array.isArray(payload)) throw new RpcError('expected a JSON-RPC batch response');
      for (const item of payload) {
        const call = group[item.id - 1];
        if (item.error) {
          // A revert on a single task must not sink the whole page.
          results.push({ call, error: item.error });
          continue;
        }
        results.push({ call, result: item.result });
      }
      if (groups.indexOf(group) < groups.length - 1) await sleep(120);
    }
    return results;
  }

  return {
    call,
    ethCallMany,
    endpoint: () => endpoints[active % endpoints.length],
    endpoints,
  };
}
