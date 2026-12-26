import { Router } from "express";
import { z } from "zod";
import { optionalAuth, requireAuth } from "../lib/auth.js";
import {
  getMenu,
  getTimeBasedSuggestions,
  searchRestaurants,
} from "../services/catalog.service.js";

export const catalogRouter = Router();

const booleanParam = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const searchQuerySchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  query: z.string().optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  exclude_allergens: z.string().optional(), // comma-separated, e.g. "peanut,dairy"
  max_price: z.coerce.number().int().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta: z.coerce.number().int().positive().optional(),
  spice_min: z.coerce.number().int().min(1).max(5).optional(),
  spice_max: z.coerce.number().int().min(1).max(5).optional(),
  open_only: booleanParam.optional(),
  limit: z.coerce.number().int().min(1).max(120).optional(),
});

const menuQuerySchema = z.object({
  only_safe: booleanParam.optional(),
});

catalogRouter.get("/restaurants", optionalAuth, async (req, res, next) => {
  try {
    const q = searchQuerySchema.parse(req.query);
    const result = await searchRestaurants(
      {
        city: q.city,
        cuisine: q.cuisine,
        query: q.query,
        diet: q.diet,
        excludeAllergens: q.exclude_allergens
          ? q.exclude_allergens.split(",")
          : undefined,
        maxPrice: q.max_price,
        minRating: q.min_rating,
        maxEta: q.max_eta,
        spiceMin: q.spice_min,
        spiceMax: q.spice_max,
        openOnly: q.open_only,
        limit: q.limit,
      },
      req.user
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

catalogRouter.get(
  "/restaurants/:id/menu",
  optionalAuth,
  async (req, res, next) => {
    try {
      const q = menuQuerySchema.parse(req.query);
      const id = String(req.params.id);
      const result = await getMenu(id, req.user, {
        onlySafe: q.only_safe,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

const suggestionsQuerySchema = z.object({
  local_hour: z.coerce.number().int().min(0).max(23).optional(),
  limit: z.coerce.number().int().min(1).max(8).optional().default(4),
});

catalogRouter.get("/suggestions", requireAuth, async (req, res, next) => {
  try {
    const q = suggestionsQuerySchema.parse(req.query);
    const result = await getTimeBasedSuggestions(
      req.user!,
      q.local_hour,
      q.limit
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});
