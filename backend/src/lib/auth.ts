import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../db/index.js";
import { authTokens, users, type DietType } from "../db/schema.js";

// Safe user object returned to clients (NEVER includes passwordHash!).
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  walletBalance: number;
  createdAt: Date;
}

// Let TypeScript know that authenticated Express requests carry req.user.
declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
      authTokenHash?: string;
    }
  }
}

export function generateToken(): string {
  return `twg_${crypto.randomBytes(24).toString("hex")}`;
}

// We store only the SHA-256 fingerprint of a bearer token in Postgres.
export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function toPublicUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens,
    budget: row.budget,
    walletBalance: row.walletBalance ?? 0,
    createdAt: row.createdAt,
  };
}

export function extractBearerToken(header?: string): string | null {
  if (!header) return null;
  const [scheme, token] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

export async function getUserByToken(
  rawToken: string
): Promise<{ user: PublicUser; tokenHash: string } | null> {
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({ user: users })
    .from(authTokens)
    .innerJoin(users, eq(authTokens.userId, users.id))
    .where(and(eq(authTokens.tokenHash, tokenHash), gt(authTokens.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  return { user: toPublicUser(rows[0].user), tokenHash };
}

// Middleware gatekeeper: rejects any request without a valid, unexpired Bearer token.
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Missing Authorization: Bearer <token> header.",
      });
      return;
    }

    const result = await getUserByToken(rawToken);
    if (!result) {
      res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Invalid or expired token.",
      });
      return;
    }

    req.user = result.user;
    req.authTokenHash = result.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}

// Optional auth: if a token is provided, validate it and attach req.user.
// If NO Authorization header is sent, continue anonymously.
export async function optionalAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.headers.authorization) {
      next();
      return;
    }

    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Malformed Authorization header. Expected Bearer <token>.",
      });
      return;
    }

    const result = await getUserByToken(rawToken);
    if (!result) {
      res.status(401).json({
        error: "UNAUTHORIZED",
        message: "Invalid or expired token.",
      });
      return;
    }

    req.user = result.user;
    req.authTokenHash = result.tokenHash;
    next();
  } catch (err) {
    next(err);
  }
}
