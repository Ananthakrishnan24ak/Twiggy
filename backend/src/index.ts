import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import { ZodError } from "zod";
import { checkDatabaseConnection } from "./db/index.js";
import { AppError } from "./lib/errors.js";
import { authRouter } from "./routes/auth.routes.js";
import { catalogRouter } from "./routes/catalog.routes.js";
import { cartRouter } from "./routes/cart.routes.js";
import { orderRouter } from "./routes/order.routes.js";

const app = express();
const PORT = Number(process.env.PORT) || 4000;

// Allow frontend apps (running on a different port/domain) to call this API.
app.use(cors());

// Automatically parse incoming JSON request bodies into req.body.
app.use(express.json());

// Health check: verify the server AND Neon DB are alive.
app.get("/api/health", async (_req, res) => {
  try {
    await checkDatabaseConnection();
    res.json({
      status: "ok",
      service: "twiggy-backend",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Database health check failed:", err);
    res.status(500).json({
      status: "error",
      database: "disconnected",
      message: err instanceof Error ? err.message : "Unknown database error",
    });
  }
});

// Auth, profile, and required eval token routes
app.use("/api", authRouter);

// Restaurant search & menu routes
app.use("/api", catalogRouter);

// Cart routes (protected + hard guardrails)
app.use("/api", cartRouter);

// Order preview, place, tracking & cancel routes
app.use("/api", orderRouter);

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

app.listen(PORT, () => {
  console.log(`Twiggy backend running at http://localhost:${PORT}`);
  console.log(`Check health at http://localhost:${PORT}/api/health`);
});
