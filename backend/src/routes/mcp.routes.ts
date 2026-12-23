import { Router } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireAuth } from "../lib/auth.js";
import { createTwiggyMcpServer } from "../mcp/server.js";

export const mcpRouter = Router();

// Remote MCP endpoint (Streamable HTTP, stateless per-request, Bearer token per user).
mcpRouter.post("/mcp", requireAuth, async (req, res) => {
  const server = createTwiggyMcpServer(req.user!);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on("close", () => {
    void transport.close().catch(() => {});
    void server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("MCP request error:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal MCP server error",
        },
        id: null,
      });
    }
  }
});

// Stateless Streamable HTTP does not keep persistent GET SSE streams or DELETE sessions.
mcpRouter.get("/mcp", requireAuth, (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed. Use POST /mcp with JSON-RPC requests.",
    },
    id: null,
  });
});

mcpRouter.delete("/mcp", requireAuth, (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed. Stateless MCP server has no sessions to delete.",
    },
    id: null,
  });
});
