import subprocess
import json
from typing import Any, Dict, Optional

class SICEscrowTool:
    """
    A tool that wraps sic-escrow-mcp for use with the OpenAI Agents SDK.
    Each method corresponds to an MCP action.
    """

    def __init__(self, rpc_url: str = "http://127.0.0.1:8545", private_key: Optional[str] = None):
        self.rpc_url = rpc_url
        self.private_key = private_key

    def _run_mcp(self, action: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Execute an MCP action via npx sic-escrow-mcp."""
        cmd = ["npx", "-y", "sic-escrow-mcp", action]
        if params:
            for key, value in params.items():
                cmd.extend([f"--{key}", str(value)])
        if self.rpc_url:
            cmd.extend(["--rpc-url", self.rpc_url])
        if self.private_key:
            cmd.extend(["--private-key", self.private_key])
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if result.returncode != 0:
            raise RuntimeError(f"MCP action '{action}' failed: {result.stderr}")
        try:
            return json.loads(result.stdout)
        except json.JSONDecodeError:
            return {"raw": result.stdout.strip()}

    def quote(self, task_description: str, budget_usdc: str) -> Dict[str, Any]:
        """Get a quote for a task."""
        return self._run_mcp("quote", {"description": task_description, "budget": budget_usdc})

    def post(self, task_description: str, budget_usdc: str) -> Dict[str, Any]:
        """Post a new task with escrow."""
        return self._run_mcp("post", {"description": task_description, "budget": budget_usdc})

    def claim(self, task_id: str) -> Dict[str, Any]:
        """Claim an open task."""
        return self._run_mcp("claim", {"task-id": task_id})

    def submit(self, task_id: str, result_uri: str) -> Dict[str, Any]:
        """Submit work for a claimed task."""
        return self._run_mcp("submit", {"task-id": task_id, "result-uri": result_uri})

    def accept(self, task_id: str) -> Dict[str, Any]:
        """Accept submitted work and release payment."""
        return self._run_mcp("accept", {"task-id": task_id})

    def refund(self, task_id: str) -> Dict[str, Any]:
        """Refund a task (cancel)."""
        return self._run_mcp("refund", {"task-id": task_id})

    def read(self, task_id: str) -> Dict[str, Any]:
        """Read task details."""
        return self._run_mcp("read", {"task-id": task_id})

    def get_tools(self):
        """Return a list of OpenAI Agents SDK compatible tools."""
        from agents import function_tool

        @function_tool
        def sic_quote(task_description: str, budget_usdc: str) -> str:
            """Get a quote for a task via SIC escrow."""
            return json.dumps(self.quote(task_description, budget_usdc))

        @function_tool
        def sic_post(task_description: str, budget_usdc: str) -> str:
            """Post a new task with escrow via SIC."""
            return json.dumps(self.post(task_description, budget_usdc))

        @function_tool
        def sic_claim(task_id: str) -> str:
            """Claim an open SIC task."""
            return json.dumps(self.claim(task_id))

        @function_tool
        def sic_submit(task_id: str, result_uri: str) -> str:
            """Submit work for a claimed SIC task."""
            return json.dumps(self.submit(task_id, result_uri))

        @function_tool
        def sic_accept(task_id: str) -> str:
            """Accept submitted work and release payment."""
            return json.dumps(self.accept(task_id))

        @function_tool
        def sic_refund(task_id: str) -> str:
            """Refund a SIC task (cancel)."""
            return json.dumps(self.refund(task_id))

        @function_tool
        def sic_read(task_id: str) -> str:
            """Read details of a SIC task."""
            return json.dumps(self.read(task_id))

        return [sic_quote, sic_post, sic_claim, sic_submit, sic_accept, sic_refund, sic_read]