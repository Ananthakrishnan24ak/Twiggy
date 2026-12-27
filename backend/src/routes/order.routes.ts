import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import {
  cancelOrder,
  listOrders,
  placeAutopilotOrder,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../services/order.service.js";

export const orderRouter = Router();

const orderWriteLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: "order-write",
  preferUserKey: true,
  message: "Too many order requests. Please wait a moment and try again.",
});

// Every order route requires authentication.
orderRouter.use("/orders", requireAuth);

const placeOrderSchema = z.object({
  confirmationId: z.string().min(1),
  confirmHighValue: z.boolean().optional().default(false),
  paymentMethod: z.enum(["WALLET", "UPI", "CARD"]).optional().default("UPI"),
  paymentDetails: z
    .object({
      upiId: z.string().max(100).optional(),
      cardLast4: z
        .string()
        .regex(/^\d{4}$/)
        .optional(),
      cardBrand: z.string().max(24).optional(),
    })
    .optional(),
});

orderRouter.post("/orders/preview", async (req, res, next) => {
  try {
    const preview = await previewOrder(req.user!);
    res.status(201).json(preview);
  } catch (err) {
    next(err);
  }
});

orderRouter.post("/orders", orderWriteLimiter, async (req, res, next) => {
  try {
    const parsed = placeOrderSchema.parse(req.body);
    const order = await placeOrder(
      req.user!,
      parsed.confirmationId,
      parsed.confirmHighValue,
      {
        method: parsed.paymentMethod,
        upiId: parsed.paymentDetails?.upiId,
        cardLast4: parsed.paymentDetails?.cardLast4,
        cardBrand: parsed.paymentDetails?.cardBrand,
      }
    );
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

const autopilotOrderSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(10).optional().default(1),
  paymentMethod: z.enum(["WALLET", "UPI", "CARD"]).optional(),
});

orderRouter.post("/orders/autopilot", orderWriteLimiter, async (req, res, next) => {
  try {
    const parsed = autopilotOrderSchema.parse(req.body);
    const order = await placeAutopilotOrder(req.user!, parsed);
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

orderRouter.get("/orders", async (req, res, next) => {
  try {
    const result = await listOrders(req.user!);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

orderRouter.get("/orders/:id", async (req, res, next) => {
  try {
    const order = await trackOrder(req.user!, String(req.params.id));
    res.json(order);
  } catch (err) {
    next(err);
  }
});

orderRouter.get("/orders/:id/stream", async (req, res) => {
  const orderId = String(req.params.id);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  let closed = false;
  let lastSnapshotKey = "";
  let timer: NodeJS.Timeout | undefined;

  const cleanup = () => {
    closed = true;
    if (timer) clearInterval(timer);
    if (!res.writableEnded) res.end();
  };

  req.on("close", cleanup);

  const pushUpdate = async () => {
    if (closed) return;
    try {
      const order = await trackOrder(req.user!, orderId);
      const progressStep = Math.round((order.tracking?.progress ?? 0) * 40);
      const snapshotKey = `${order.status}|${order.tracking?.trafficLevel ?? "CLEAR"}|${progressStep}`;
      if (snapshotKey !== lastSnapshotKey) {
        lastSnapshotKey = snapshotKey;
        res.write(`data: ${JSON.stringify(order)}\n\n`);
      }
      if (order.status === "DELIVERED" || order.status === "CANCELLED") {
        cleanup();
      }
    } catch (err) {
      res.write(
        `event: error\ndata: ${JSON.stringify({
          message: err instanceof Error ? err.message : "Order stream error.",
        })}\n\n`
      );
      cleanup();
    }
  };

  await pushUpdate();
  if (!closed) {
    timer = setInterval(() => {
      void pushUpdate();
    }, 2500);
  }
});

orderRouter.post("/orders/:id/cancel", async (req, res, next) => {
  try {
    const order = await cancelOrder(req.user!, String(req.params.id));
    res.json(order);
  } catch (err) {
    next(err);
  }
});
