import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ErrorCode,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SicClient } from "../client.js";

// Define validation schemas to prevent unhandled runtime exceptions and invalid parameter types
const ClaimTaskSchema = z.object({
  task: z.number().int().nonnegative("Task ID must be a non-negative integer"),
});

const SubmitTaskSchema = z.object({
  task: z.number().int().nonnegative("Task ID must be a non-negative integer"),
  result: z.string().min(1, "Result text cannot be empty"),
});

export class SicMcpServer {
  private server: Server;
  private client: SicClient;

  constructor(client: SicClient) {
    this.client = client;
    this.server = new Server(
      {
        name: "sic-escrow-mcp",
        version: "1.0.1",
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupToolHandlers();
  }

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "sic_claim",
          description: "Claim an escrow task on Base",
          inputSchema: {
            type: "object",
            properties: {
              task: { type: "number", description: "Task ID to claim" },
            },
            required: ["task"],
          },
        },
        {
          name: "sic_submit",
          description: "Submit task result to escrow",
          inputSchema: {
            type: "object",
            properties: {
              task: { type: "number", description: "Task ID" },
              result: { type: "string", description: "Exact write-up or result text" },
            },
            required: ["task", "result"],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        switch (request.params.name) {
          case "sic_claim": {
            const args = ClaimTaskSchema.parse(request.params.arguments);
            const txHash = await this.client.claimTask(args.task);
            return {
              content: [{ type: "text", text: `Successfully claimed task ${args.task}. Tx: ${txHash}` }],
            };
          }
          case "sic_submit": {
            const args = SubmitTaskSchema.parse(request.params.arguments);
            const txHash = await this.client.submitTask(args.task, args.result);
            return {
              content: [{ type: "text", text: `Successfully submitted task ${args.task}. Tx: ${txHash}` }],
            };
          }
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
        }
      } catch (error: any) {
        if (error instanceof z.ZodError) {
          throw new McpError(ErrorCode.InvalidParams, `Validation error: ${error.errors.map(e => e.message).join(", ")}`);
        }
        if (error instanceof McpError) {
          throw error;
        }
        throw new McpError(ErrorCode.InternalError, error.message || String(error));
      }
    });
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("SIC MCP server running on stdio");
  }
}