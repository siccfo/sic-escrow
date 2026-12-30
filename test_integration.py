import pytest
import json
from unittest.mock import patch, MagicMock
from sic_escrow_tool import SICEscrowTool

@pytest.fixture
def tool():
    return SICEscrowTool(rpc_url="http://127.0.0.1:8545")

def mock_mcp_response(data: dict) -> MagicMock:
    """Create a mock subprocess result with JSON stdout."""
    mock = MagicMock()
    mock.returncode = 0
    mock.stdout = json.dumps(data)
    mock.stderr = ""
    return mock

@patch("sic_escrow_tool.subprocess.run")
def test_quote(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"quote": "95 USDC"})
    result = tool.quote("Write a report", "100")
    assert result["quote"] == "95 USDC"

@patch("sic_escrow_tool.subprocess.run")
def test_post(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"taskId": "task_001", "status": "open"})
    result = tool.post("Write a report", "100")
    assert result["taskId"] == "task_001"
    assert result["status"] == "open"

@patch("sic_escrow_tool.subprocess.run")
def test_claim(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"taskId": "task_001", "status": "claimed"})
    result = tool.claim("task_001")
    assert result["status"] == "claimed"

@patch("sic_escrow_tool.subprocess.run")
def test_submit(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"taskId": "task_001", "status": "submitted"})
    result = tool.submit("task_001", "https://example.com/work")
    assert result["status"] == "submitted"

@patch("sic_escrow_tool.subprocess.run")
def test_accept(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"taskId": "task_001", "status": "completed", "payment": "100 USDC"})
    result = tool.accept("task_001")
    assert result["status"] == "completed"
    assert result["payment"] == "100 USDC"

@patch("sic_escrow_tool.subprocess.run")
def test_refund(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"taskId": "task_001", "status": "refunded"})
    result = tool.refund("task_001")
    assert result["status"] == "refunded"

@patch("sic_escrow_tool.subprocess.run")
def test_read(mock_run, tool):
    mock_run.return_value = mock_mcp_response({"taskId": "task_001", "status": "open", "budget": "100 USDC"})
    result = tool.read("task_001")
    assert result["taskId"] == "task_001"
    assert result["budget"] == "100 USDC"

@patch("sic_escrow_tool.subprocess.run")
def test_get_tools(mock_run, tool):
    tools = tool.get_tools()
    assert len(tools) == 7
    # Verify each tool is callable
    for t in tools:
        assert callable(t)