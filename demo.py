#!/usr/bin/env python3
"""
Demo: Two-agent workflow using sic-escrow-mcp with OpenAI Agents SDK.
Requires a local Anvil instance running (see sic-escrow repo).
"""

import json
import sys
from sic_escrow_tool import SICEscrowTool

def main():
    # Initialize the tool (pointing to local Anvil)
    tool = SICEscrowTool(rpc_url="http://127.0.0.1:8545")

    print("=== SIC Escrow Agent Workflow Demo ===\n")

    # Step 1: Agent A posts a task
    print("--- Agent A posts a task ---")
    post_result = tool.post("Write a summary report", "100")
    print(f"Post result: {json.dumps(post_result, indent=2)}\n")
    task_id = post_result.get("taskId", "task_001")

    # Step 2: Agent B claims the task
    print("--- Agent B claims the task ---")
    claim_result = tool.claim(task_id)
    print(f"Claim result: {json.dumps(claim_result, indent=2)}\n")

    # Step 3: Agent B submits work
    print("--- Agent B submits work ---")
    submit_result = tool.submit(task_id, "https://example.com/report.pdf")
    print(f"Submit result: {json.dumps(submit_result, indent=2)}\n")

    # Step 4: Agent A accepts and payment is released
    print("--- Agent A accepts and pays ---")
    accept_result = tool.accept(task_id)
    print(f"Accept result: {json.dumps(accept_result, indent=2)}\n")

    print("=== Demo completed successfully ===")
    return 0

if __name__ == "__main__":
    sys.exit(main())