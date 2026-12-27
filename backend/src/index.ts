import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { ZodError } from "zod";
import {
  checkDatabaseConnection,
  databaseMode,
  initDatabase,
} from "./db/index.js";
import { AppError } from "./lib/errors.js";
import { authRouter } from "./routes/auth.routes.js";
import { catalogRouter } from "./routes/catalog.routes.js";
import { cartRouter } from "./routes/cart.routes.js";
import { orderRouter } from "./routes/order.routes.js";
import { walletRouter } from "./routes/wallet.routes.js";
import { mcpRouter } from "./routes/mcp.routes.js";
import { agentRouter } from "./routes/agent.routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDistDir = path.resolve(__dirname, "../../frontend/dist");
const hasFrontendBuild = fs.existsSync(path.join(frontendDistDir, "index.html"));

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable("x-powered-by");
app.set("trust proxy", 1);

// Baseline HTTP security headers (intentionally omit X-Frame-Options so iframe preview works; keep geolocation for self).
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(self)"
  );
  next();
});

const configuredOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// Restrict browser CORS to configured origins, exact same-origin host, or local dev; allow non-browser MCP clients with no Origin header.
app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    const host = req.headers.host;

    let allow = false;
    if (!origin) {
      allow = true;
    } else if (configuredOrigins.includes(origin)) {
      allow = true;
    } else {
      try {
        const parsed = new URL(origin);
        if (
          parsed.hostname === "localhost" ||
          parsed.hostname === "127.0.0.1" ||
          (host && parsed.host.toLowerCase() === host.toLowerCase())
        ) {
          allow = true;
        }
      } catch {
        allow = false;
      }
    }

    callback(null, {
      origin: allow,
      allowedHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id"],
      exposedHeaders: ["Mcp-Session-Id"],
    });
  })
);

// Automatically parse incoming JSON request bodies into req.body.
app.use(express.json({ limit: "1mb" }));

// Health check: verify the server AND DB are alive.
app.get("/api/health", async (_req, res) => {
  try {
    await checkDatabaseConnection();
    res.json({
      status: "ok",
      service: "twiggy-backend",
      database: databaseMode === "postgres" ? "connected" : "in-memory",
      mcpEndpoint: "/mcp",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Database health check failed:", err);
    res.status(500).json({
      status: "error",
      database: "disconnected",
      message: "Database is currently unavailable.",
    });
  }
});

// Remote Streamable HTTP MCP server at /mcp (per-user Bearer auth).
app.use(mcpRouter);

// Auth, profile, and required eval token routes
app.use("/api", authRouter);

// Restaurant search & menu routes
app.use("/api", catalogRouter);

// Cart routes (protected + hard guardrails)
app.use("/api", cartRouter);

// Order preview, place, tracking SSE & cancel routes
app.use("/api", orderRouter);

// Twiggy Wallet balance & top-up routes
app.use("/api", walletRouter);

// Genie AI agent streaming chat + MCP tool catalog routes
app.use("/api", agentRouter);

// Serve built Genie web app when present; fall back to JSON service info otherwise.
if (hasFrontendBuild) {
  app.use(express.static(frontendDistDir));
  app.get(/^(?!\/api(?:\/|$)|\/mcp(?:\/|$)).*/, (_req, res) => {
    res.sendFile(path.join(frontendDistDir, "index.html"));
  });
} else {
  app.get("/", (_req, res) => {
    res.json({
      service: "twiggy-backend",
      status: "ok",
      database: databaseMode === "postgres" ? "connected" : "in-memory",
      endpoints: {
        health: "GET /api/health",
        mcp: "POST /mcp",
        mcpInfo: "GET /api/mcp/info",
        agent: "POST /api/agent/chat",
        auth: "POST /api/auth/signup, POST /api/auth/login, POST /api/auth/logout",
        profile: "GET /api/profile, PATCH /api/profile",
        evalToken: "POST /api/eval/token",
        restaurants: "GET /api/restaurants, GET /api/restaurants/:id/menu",
        cart: "GET /api/cart, POST /api/cart/items, PATCH /api/cart/items/:dishId, DELETE /api/cart/items/:dishId, DELETE /api/cart",
        orders: "POST /api/orders/preview, POST /api/orders, GET /api/orders, GET /api/orders/:id, GET /api/orders/:id/stream, POST /api/orders/:id/cancel",
      },
    });
  });
}

// Central error handler: turns AppError and ZodError into clean JSON responses.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "VALIDATION_ERROR",
      message: "Invalid request data.",
      details: err.issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
      })),
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  console.error("Unhandled server error:", err);
  res.status(500).json({
    error: "INTERNAL_ERROR",
    message: "Something went wrong on the server.",
  });
});

async function startServer() {
  await initDatabase();
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Twiggy server running at http://0.0.0.0:${PORT}`);
    console.log(`MCP endpoint: http://0.0.0.0:${PORT}/mcp`);
    console.log(`Frontend served: ${hasFrontendBuild ? "yes" : "no"}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start Twiggy server:", err);
  process.exit(1);
});
