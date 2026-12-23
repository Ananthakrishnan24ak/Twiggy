import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import {
  addToCart,
  clearCart,
  removeFromCart,
  updateCartItemQuantity,
  viewCart,
} from "../services/cart.service.js";

export const cartRouter = Router();

// Every cart route requires authentication — no anonymous carts!
cartRouter.use("/cart", requireAuth);

const addItemSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(50).default(1),
});

const updateItemSchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

cartRouter.get("/cart", async (req, res, next) => {
  try {
    const cart = await viewCart(req.user!);
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.post("/cart/items", async (req, res, next) => {
  try {
    const parsed = addItemSchema.parse(req.body);
    const cart = await addToCart(req.user!, parsed.dishId, parsed.quantity);
    res.status(201).json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.patch("/cart/items/:dishId", async (req, res, next) => {
  try {
    const parsed = updateItemSchema.parse(req.body);
    const cart = await updateCartItemQuantity(
      req.user!,
      String(req.params.dishId),
      parsed.quantity
    );
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/cart/items/:dishId", async (req, res, next) => {
  try {
    const cart = await removeFromCart(req.user!, String(req.params.dishId));
    res.json(cart);
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/cart", async (req, res, next) => {
  try {
    const cart = await clearCart(req.user!);
    res.json(cart);
  } catch (err) {
    next(err);
  }
});
