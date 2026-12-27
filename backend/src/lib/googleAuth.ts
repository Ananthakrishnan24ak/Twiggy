import crypto from "node:crypto";
import { AppError } from "./errors.js";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ALLOWED_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
const CLOCK_SKEW_SECONDS = 30;

interface GoogleJwk {
  kid?: string;
  alg?: string;
  kty: string;
  n?: string;
  e?: string;
  use?: string;
}

interface JwksCache {
  keys: Map<string, GoogleJwk>;
  expiresAtMs: number;
}

let jwksCache: JwksCache | null = null;

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export function getConfiguredGoogleClientId(): string | null {
  const id = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    ""
  ).trim();
  return id || null;
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3600;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 60 ? Math.min(parsed, 86_400) : 3600;
}

async function fetchGoogleJwks(forceRefresh = false): Promise<Map<string, GoogleJwk>> {
  if (!forceRefresh && jwksCache && Date.now() < jwksCache.expiresAtMs) {
    return jwksCache.keys;
  }

  const res = await fetch(GOOGLE_JWKS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new AppError(
      502,
      "GOOGLE_CERTS_UNAVAILABLE",
      "Could not reach Google to verify sign-in right now."
    );
  }

  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const keys = new Map<string, GoogleJwk>();
  for (const key of body.keys ?? []) {
    if (key.kid && key.kty === "RSA") {
      keys.set(key.kid, key);
    }
  }

  const maxAge = parseMaxAgeSeconds(res.headers.get("cache-control"));
  jwksCache = {
    keys,
    expiresAtMs: Date.now() + maxAge * 1000,
  };
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  return JSON.parse(json) as T;
}

export async function verifyGoogleIdToken(
  idToken: string
): Promise<VerifiedGoogleIdentity> {
  const clientId = getConfiguredGoogleClientId();
  if (!clientId) {
    throw new AppError(
      503,
      "GOOGLE_AUTH_NOT_CONFIGURED",
      "Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID to your environment variables."
    );
  }

  const parts = idToken.trim().split(".");
  if (parts.length !== 3) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Malformed Google sign-in token.");
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
    payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  } catch {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Could not decode Google sign-in token.");
  }

  // Strictly require RS256 to prevent algorithm-confusion attacks.
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Unsupported Google token signature format.");
  }

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.get(header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.get(header.kid);
  }
  if (!jwk || !jwk.n || !jwk.e) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Google signing key was not recognized.");
  }

  let validSignature = false;
  try {
    const publicKey = crypto.createPublicKey({
      key: { kty: "RSA", n: jwk.n, e: jwk.e },
      format: "jwk",
    });
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
    const signature = Buffer.from(signatureB64, "base64url");

    validSignature = crypto.verify(
      "RSA-SHA256",
      signingInput,
      publicKey,
      signature
    );
  } catch {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Invalid Google sign-in signature.");
  }
  if (!validSignature) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Invalid Google sign-in signature.");
  }

  const iss = typeof payload.iss === "string" ? payload.iss : "";
  if (!ALLOWED_ISSUERS.has(iss)) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Invalid Google token issuer.");
  }

  const aud = payload.aud;
  if (aud !== clientId) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Google sign-in token does not match this app.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === "number" && Number.isFinite(payload.exp) ? payload.exp : 0;
  if (exp + CLOCK_SKEW_SECONDS < nowSec) {
    throw new AppError(401, "EXPIRED_GOOGLE_TOKEN", "Google sign-in session expired. Please try again.");
  }
  if (
    typeof payload.nbf === "number" &&
    Number.isFinite(payload.nbf) &&
    payload.nbf - CLOCK_SKEW_SECONDS > nowSec
  ) {
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Google sign-in token is not valid yet.");
  }

  const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
  const email =
    typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const emailVerified = payload.email_verified === true;
  const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
  const fallbackName = email.split("@")[0] || "Twiggy User";

  if (!sub || !email || !emailVerified) {
    throw new AppError(
      401,
      "UNVERIFIED_GOOGLE_EMAIL",
      "Your Google account must have a verified email address."
    );
  }

  return {
    sub,
    email,
    name: (rawName || fallbackName).slice(0, 100),
    emailVerified: true,
  };
}
