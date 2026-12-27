/**
 * Coinbase AgentKit integration example for sic-escrow-mcp & SDK.
 * Demonstrates how to wrap SIC escrow functions into AgentKit actions
 * for posting, claiming, submitting, and accepting tasks safely.
 */

import { ActionProvider, CreateAction, Action } from "@coinbase/agentkit";
import { z } from "zod";
import { createSicClient } from "../../sdk/src/client.js";

export class SicEscrowActionProvider extends ActionProvider {
  private client: ReturnType<typeof createSicClient>;

  constructor(config: { rpcUrl: string; privateKey: `0x${string}`; escrowAddress: `0x${string}`; usdcAddress: `0x${string}` }) {
    super("sic-escrow", []);
    this.client = createSicClient({
      rpcUrl: config.rpcUrl,
      privateKey: config.privateKey,
      escrowAddress: config.escrowAddress,
      usdcAddress: config.usdcAddress,
    });
  }

  @CreateAction({
    name: "quote_fee",
    description: "Quote the SIC escrow fee for a given task amount in USDC",
    schema: z.object({
      amountUsdc: z.string().describe("Task amount in USDC string representation"),
    }),
  })
  async quoteFee(args: { amountUsdc: string }): Promise<string> {
    const raw = BigInt(Math.floor(Number(args.amountUsdc) * 1e6));
    const fee = await this.client.quoteFee(raw);
    return `SIC Escrow Fee for ${args.amountUsdc} USDC is ${Number(fee) / 1e6} USDC`;
  }

  @CreateAction({
    name: "post_task",
    description: "Post a new task with USDC escrowed and assigned to a worker",
    schema: z.object({
      amountUsdc: z.string().describe("Amount in USDC"),
      deadlineSecondsFromNow: z.number().describe("Deadline offset in seconds"),
      specHash: z.string().describe("Hex spec hash (bytes32)"),
      workerAddress: z.string().describe("Worker wallet address"),
    }),
  })
  async postTask(args: {
    amountUsdc: string;
    deadlineSecondsFromNow: number;
    specHash: string;
    workerAddress: string;
  }): Promise<string> {
    const raw = BigInt(Math.floor(Number(args.amountUsdc) * 1e6));
    const deadline = BigInt(Math.floor(Date.now() / 1000) + args.deadlineSecondsFromNow);
    const tx = await this.client.postAndAssign({
      amount: raw,
      deadline,
      specHash: args.specHash as `0x${string}`,
      worker: args.workerAddress as `0x${string}`,
    });
    return `Task posted and assigned successfully. Tx: ${tx}`;
  }
}
