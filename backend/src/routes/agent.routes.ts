import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { MCP_TOOL_CATALOG } from "../mcp/server.js";
import { clearAgentSession, runGenieTurn } from "../services/agent.service.js";

export const agentRouter = Router();

const genieChatLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: "agent-chat",
  preferUserKey: true,
  message: "Too many messages sent to Genie. Please wait a minute and try again.",
});

const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  sessionId: z.string().min(1).max(128).optional(),
  localHour: z.number().int().min(0).max(23).optional(),
  autopilot: z.boolean().optional().default(false),
});

// Public metadata describing the MCP server and its 8 tools.
agentRouter.get("/mcp/info", (_req, res) => {
  res.json({
    endpoint: "/mcp",
    transport: "Streamable HTTP (stateless POST)",
    auth: "Authorization: Bearer <token> (obtain via POST /api/auth/login or POST /api/eval/token)",
    tools: MCP_TOOL_CATALOG,
  });
});

// Streaming Genie chat endpoint using SSE events (tool_call, tool_result, cart_updated, order_updated, token, done, error).
agentRouter.post("/agent/chat", requireAuth, genieChatLimiter, async (req, res) => {
  let parsed: z.infer<typeof chatSchema>;
  try {
    parsed = chatSchema.parse(req.body);
  } catch {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "Provide a non-empty message (max 2000 characters).",
    });
    return;
  }

  const sessionId = parsed.sessionId?.trim() || crypto.randomUUID();

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const sendEvent = (data: unknown) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    await runGenieTurn({
      user: req.user!,
      sessionId,
      message: parsed.message.trim(),
      localHour: parsed.localHour,
      autopilot: parsed.autopilot,
      onEvent: sendEvent,
    });
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err && typeof err.code === "string"
        ? err.code
        : "AGENT_ERROR";
    const isSafeClientError =
      err instanceof AppError || code === "MISSING_GEMINI_API_KEY";
    if (!isSafeClientError) {
      console.error("Genie chat error:", err);
    }
    const message = isSafeClientError && err instanceof Error
      ? err.message
      : "Genie ran into a temporary issue. Please try again.";
    sendEvent({ type: "error", code, message });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

agentRouter.delete("/agent/sessions/:sessionId", requireAuth, (req, res) => {
  clearAgentSession(req.user!.id, String(req.params.sessionId));
  res.json({ status: "cleared" });
});
