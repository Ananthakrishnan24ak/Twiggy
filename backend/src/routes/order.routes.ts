import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import {
  cancelOrder,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../services/order.service.js";

export const orderRouter = Router();

// Every order route requires authentication.
orderRouter.use("/orders", requireAuth);

const placeOrderSchema = z.object({
  confirmationId: z.string().min(1),
  confirmHighValue: z.boolean().optional().default(false),
});

orderRouter.post("/orders/preview", async (req, res, next) => {
  try {
    const preview = await previewOrder(req.user!);
    res.status(201).json(preview);
  } catch (err) {
    next(err);
  }
});

orderRouter.post("/orders", async (req, res, next) => {
  try {
    const parsed = placeOrderSchema.parse(req.body);
    const order = await placeOrder(
      req.user!,
      parsed.confirmationId,
      parsed.confirmHighValue
    );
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

orderRouter.post("/orders/:id/cancel", async (req, res, next) => {
  try {
    const order = await cancelOrder(req.user!, String(req.params.id));
    res.json(order);
  } catch (err) {
    next(err);
  }
});
