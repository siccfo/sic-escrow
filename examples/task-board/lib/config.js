// Runtime configuration. Override any of it with URL params, e.g.
//   ?rpc=https%3A%2F%2Fbase-rpc.publicnode.com&contract=0x...&chain=8453
export const DEFAULTS = {
  contract: '0x6a156bb17046cb941b79ac7691b242163f98a472', // SICEscrow v0.3.0 (verified source: siccfo/sic-escrow)
  rpcs: [
    'https://mainnet.base.org',
    'https://base-rpc.publicnode.com',
    'https://base.llamarpc.com',
    'https://base.drpc.org'
  ],
  chainId: 8453,
  chainName: 'Base mainnet',
  blockExplorer: 'https://basescan.org',
  settlementToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // Circle USDC
  usdcDecimals: 6,
  refreshMs: 30000,
  maxTasks: 200,
  requestTimeoutMs: 12000,
  retriesPerRpc: 2,
  backoffMs: [400, 1500]
};

export function readConfig(search = globalThis.location ? globalThis.location.search : '') {
  const q = new URLSearchParams(search);
  const rpcs = [];
  if (q.get('rpc')) rpcs.push(q.get('rpc'));
  if (q.get('rpcs')) q.get('rpcs').split(',').map((s) => s.trim()).filter(Boolean).forEach((r) => rpcs.push(r));
  rpcs.push(...DEFAULTS.rpcs);
  const contract = q.get('contract') || DEFAULTS.contract;
  return {
    ...DEFAULTS,
    contract: /^0x[0-9a-fA-F]{40}$/.test(contract) ? contract : DEFAULTS.contract,
    rpcs: [...new Set(rpcs)],
    chainId: Number(q.get('chain') || DEFAULTS.chainId),
    blockExplorer: q.get('explorer') || DEFAULTS.blockExplorer
  };
}