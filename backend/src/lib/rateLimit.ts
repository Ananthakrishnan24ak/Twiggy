import type { Request, Response, NextFunction } from "express";

export interface RateLimitOptions {
  /** Time window in milliseconds. */
  windowMs: number;
  /** Maximum requests allowed within the window per key. */
  max: number;
  /** Optional prefix so different routes maintain separate buckets. */
  keyPrefix: string;
  /** Prefer authenticated user ID when available; otherwise fall back to client IP. */
  preferUserKey?: boolean;
  /** Custom error message sent on 429 responses. */
  message?: string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_BUCKETS = 10_000;

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  const message =
    options.message ?? "Too many requests. Please wait a moment and try again.";

  function pruneExpired(now: number): void {
    for (const [k, v] of buckets.entries()) {
      if (v.resetAt <= now) {
        buckets.delete(k);
      }
    }
    // Bound memory usage if flooded with distinct IPs/keys inside one window.
    while (buckets.size >= MAX_TRACKED_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (!oldestKey) break;
      buckets.delete(oldestKey);
    }
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (buckets.size > 500) {
      pruneExpired(now);
    }

    const identity =
      options.preferUserKey && req.user?.id
        ? `user:${req.user.id}`
        : `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;
    const key = `${options.keyPrefix}:${identity}`;

    const existing = buckets.get(key);
    let bucket: Bucket;

    if (!existing || existing.resetAt <= now) {
      bucket = { count: 1, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    } else {
      existing.count += 1;
      bucket = existing;
    }

    const remaining = Math.max(0, options.max - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader("RateLimit-Limit", String(options.max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(resetSeconds));

    if (bucket.count > options.max) {
      res.setHeader("Retry-After", String(resetSeconds));
      res.status(429).json({
        error: "RATE_LIMITED",
        message,
      });
      return;
    }

    next();
  };
}
