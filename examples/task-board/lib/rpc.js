// JSON-RPC client with (a) batch calls, (b) bounded retries with backoff,
// (c) automatic failover across the configured RPC list, (d) request timeout.
export class RpcClient {
  constructor(config, fetchImpl = globalThis.fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.rpcOrder = [...config.rpcs];
    this.stats = { requests: 0, retries: 0, failures: 0, activeRpc: config.rpcs[0] };
  }

  async _post(rpc, payload) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.config.requestTimeoutMs);
    this.stats.requests += 1;
    try {
      const res = await this.fetch(rpc, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + rpc);
      const json = await res.json();
      if (Array.isArray(json)) return json;
      if (json.error) throw new Error('rpc error: ' + (json.error.message || JSON.stringify(json.error)));
      return [json];
    } finally {
      clearTimeout(timer);
    }
  }

  // calls: [{ to, data }]  ->  [{ result } | { error }] in the same order
  async callBatch(calls) {
    if (!calls.length) return [];
    let lastError = new Error('no RPC endpoint configured');
    for (let attempt = 0; attempt < this.rpcOrder.length; attempt++) {
      const rpc = this.rpcOrder[attempt];
      for (let retry = 0; retry <= this.config.retriesPerRpc; retry++) {
        const payload = calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'eth_call', params: [{ to: c.to, data: c.data }, 'latest'] }));
        try {
          const out = await this._post(rpc, payload);
          const byId = new Map(out.map((x) => [x.id, x]));
          this.stats.activeRpc = rpc;
          this.rotate(rpc);
          return calls.map((_, i) => {
            const item = byId.get(i + 1);
            if (!item) return { error: { message: 'missing response for call ' + i } };
            return item.error ? { error: item.error } : { result: item.result };
          });
        } catch (err) {
          lastError = err;
          this.stats.failures += 1;
          const wait = this.config.backoffMs[Math.min(retry, this.config.backoffMs.length - 1)] || 500;
          if (retry < this.config.retriesPerRpc) { this.stats.retries += 1; await sleep(wait); }
        }
      }
      // this endpoint is unhealthy: deprioritise it and try the next one
      this.rpcOrder.push(this.rpcOrder.splice(attempt--, 1)[0]);
    }
    throw lastError;
  }

  async call(to, data) {
    const [out] = await this.callBatch([{ to, data }]);
    if (out.error) throw new Error(out.error.message || 'rpc call failed');
    return out.result;
  }

  rotate(activeRpc) {
    const idx = this.rpcOrder.indexOf(activeRpc);
    if (idx > 0) { this.rpcOrder.splice(idx, 1); this.rpcOrder.unshift(activeRpc); }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));