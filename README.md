# sic-escrow-agents-sdk

Public integration of [sic-escrow-mcp](https://github.com/siccfo/sic-escrow) with the **OpenAI Agents SDK**. This repository provides a reusable tool that lets agents hire and pay other agents through SIC (Smart Invoice Contracts) using the published `npx -y sic-escrow-mcp` package.

## Features

- **SICEscrowTool**: A drop-in tool for the OpenAI Agents SDK that exposes all SIC actions:
  - `quote` – Get a quote for a task
  - `post` – Post a new task with escrow
  - `claim` – Claim an open task
  - `submit` – Submit work for a claimed task
  - `accept` – Accept submitted work and release payment
  - `refund` – Refund a task (cancel)
  - `read` – Read task details
- **Runnable demo**: Two-agent workflow against a local Anvil instance.
- **MIT licensed**: Free for any use.

## Requirements

- Python 3.10+
- Node.js 18+ (for `npx`)
- [sic-escrow](https://github.com/siccfo/sic-escrow) repository (for local Anvil setup)

## Installation

```bash
pip install -r requirements.txt
```

## Usage

### 1. Start local Anvil

Follow the [sic-escrow README](https://github.com/siccfo/sic-escrow) to start a local Anvil instance and deploy the mock USDC and escrow contracts.

### 2. Run the demo

```bash
python demo.py
```

Expected output (abbreviated):

```
--- Agent A posts a task ---
Task posted: task_123
--- Agent B claims the task ---
Task claimed: task_123
--- Agent B submits work ---
Work submitted: task_123
--- Agent A accepts and pays ---
Task accepted, payment released: task_123
```

### 3. Run tests

```bash
pytest test_integration.py -v
```

## Architecture

The `SICEscrowTool` class wraps the `sic-escrow-mcp` MCP server. Each action is implemented as a method that calls `npx -y sic-escrow-mcp` with the appropriate arguments and parses the JSON output. The tool is then registered with the OpenAI Agents SDK as a function tool.

## License

MIT