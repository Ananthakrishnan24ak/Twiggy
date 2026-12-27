import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../lib/auth.js";
import { getConfiguredGoogleClientId } from "../lib/googleAuth.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import {
  createEvalUserToken,
  login,
  loginWithGoogle,
  logout,
  signup,
  updateProfile,
} from "../services/auth.service.js";

export const authRouter = Router();

const authAttemptLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: "auth-attempt",
  message: "Too many sign-in attempts. Please wait a minute and try again.",
});

const signupLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  keyPrefix: "auth-signup",
  message: "Too many accounts created from this network. Please wait a minute.",
});

const evalTokenLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  keyPrefix: "eval-token",
  message: "Too many eval token requests. Please wait a minute.",
});

const dietSchema = z.enum(["veg", "jain", "eggetarian", "nonveg"]);

const signupSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(6).max(128),
  city: z.string().min(1),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().positive().max(100000).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  city: z.string().min(1).optional(),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().positive().max(100000).optional(),
});

const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.number().int().positive().max(100000).default(500),
});

authRouter.post("/auth/signup", signupLimiter, async (req, res, next) => {
  try {
    const parsed = signupSchema.parse(req.body);
    const result = await signup(parsed);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post("/auth/login", authAttemptLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const result = await login(parsed.email, parsed.password);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const googleAuthSchema = z.object({
  credential: z.string().min(20).max(4096),
});

authRouter.get("/auth/google/config", (_req, res) => {
  const clientId = getConfiguredGoogleClientId();
  res.json({
    enabled: Boolean(clientId),
    clientId,
  });
});

authRouter.post("/auth/google", authAttemptLimiter, async (req, res, next) => {
  try {
    const parsed = googleAuthSchema.parse(req.body);
    const result = await loginWithGoogle(parsed.credential);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post("/auth/logout", requireAuth, async (req, res, next) => {
  try {
    await logout(req.authTokenHash!);
    res.json({ status: "logged_out" });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/profile", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.patch("/profile", requireAuth, async (req, res, next) => {
  try {
    const parsed = profileUpdateSchema.parse(req.body);
    const user = await updateProfile(req.user!.id, parsed);
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

// Required contract for automated grading tests.
authRouter.post("/eval/token", evalTokenLimiter, async (req, res, next) => {
  try {
    const parsed = evalTokenSchema.parse(req.body);
    const result = await createEvalUserToken(parsed);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});
