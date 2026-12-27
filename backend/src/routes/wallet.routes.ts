import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { getWalletSummary, topUpWallet } from "../services/wallet.service.js";

export const walletRouter = Router();

const topUpLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: "wallet-top-up",
  preferUserKey: true,
  message: "Too many wallet top-ups in a row. Please wait a minute.",
});

walletRouter.use("/wallet", requireAuth);

const topUpSchema = z.object({
  amount: z.number().int().min(100).max(50_000),
  method: z.enum(["UPI", "CARD"]),
  upiId: z.string().max(100).optional(),
  cardLast4: z
    .string()
    .regex(/^\d{4}$/)
    .optional(),
  cardBrand: z.string().max(24).optional(),
});

walletRouter.get("/wallet", async (req, res, next) => {
  try {
    const summary = await getWalletSummary(req.user!.id);
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

walletRouter.post("/wallet/top-up", topUpLimiter, async (req, res, next) => {
  try {
    const parsed = topUpSchema.parse(req.body);
    const result = await topUpWallet(req.user!.id, parsed);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
