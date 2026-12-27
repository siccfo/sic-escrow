# Coinbase AgentKit Integration for SIC Escrow

This integration package exposes SIC Escrow actions in a format compatible with **Coinbase AgentKit** and general LLM function-calling agents.

## Features
- **Quote Fees**: Accurately calculate protocol fees (default 50 bps) and net worker payouts.
- **Post & Assign**: Lock USDC and create escrowed tasks atomically.
- **Task Lifecycle**: Submit results, accept work, dispute, or finalize after review windows.
- **Safe Defaults**: Dry-run mode by default, strict Anvil/Base chain verification, and zero private key printing.

## Usage Example
```typescript
import { createSicAgentKitActions } from "./agent-demo-agentkit.js";

const actions = createSicAgentKitActions({
  rpcUrl: "http://127.0.0.1:18545",
  privateKey: process.env.SIC_POSTER_PRIVATE_KEY as `0x${string}`,
});

// Invoke action
const quote = await actions.actions[0].invoke({ amountUsdc: "10.0" });
console.log("Fee quote:", quote);
```
