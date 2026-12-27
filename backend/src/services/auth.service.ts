import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { authTokens, users, type DietType } from "../db/schema.js";
import {
  generateToken,
  hashToken,
  toPublicUser,
  type PublicUser,
} from "../lib/auth.js";
import { normalizeAllergens } from "../lib/allergens.js";
import { resolveCityCenter, SUPPORTED_CITIES } from "../lib/cities.js";
import { AppError } from "../lib/errors.js";
import { verifyGoogleIdToken } from "../lib/googleAuth.js";

const NORMAL_TOKEN_DAYS = 30;
const EVAL_TOKEN_HOURS = 24;

async function issueToken(userId: string, expiresAt: Date): Promise<string> {
  const rawToken = generateToken();
  await db.insert(authTokens).values({
    tokenHash: hashToken(rawToken),
    userId,
    expiresAt,
  });
  return rawToken;
}

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  city: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: DietType;
  allergens?: string[];
  budget?: number;
}

export async function signup(
  input: SignupInput
): Promise<{ user: PublicUser; token: string }> {
  const email = input.email.trim().toLowerCase();

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing.length > 0) {
    throw new AppError(
      409,
      "EMAIL_TAKEN",
      "An account with this email already exists."
    );
  }

  const cityCenter = resolveCityCenter(input.city);
  if (!cityCenter) {
    throw new AppError(
      400,
      "UNSUPPORTED_CITY",
      `Unsupported city "${input.city}". Supported cities: ${SUPPORTED_CITIES.join(", ")}.`
    );
  }

  const passwordHash = await bcrypt.hash(input.password, 10);

  const [created] = await db
    .insert(users)
    .values({
      name: input.name.trim(),
      email,
      passwordHash,
      city: cityCenter.name,
      address: input.address?.trim() || cityCenter.defaultAddress,
      lat: input.lat ?? cityCenter.lat,
      lng: input.lng ?? cityCenter.lng,
      diet: input.diet ?? "nonveg",
      allergens: normalizeAllergens(input.allergens ?? []),
      budget: input.budget ?? 500,
    })
    .returning();

  const expiresAt = new Date(
    Date.now() + NORMAL_TOKEN_DAYS * 24 * 60 * 60 * 1000
  );
  const token = await issueToken(created.id, expiresAt);

  return { user: toPublicUser(created), token };
}

export async function login(
  emailRaw: string,
  password: string
): Promise<{ user: PublicUser; token: string }> {
  const email = emailRaw.trim().toLowerCase();

  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  // Use the same message whether the email doesn't exist or password is wrong.
  if (!row || !(await bcrypt.compare(password, row.passwordHash))) {
    throw new AppError(
      401,
      "INVALID_CREDENTIALS",
      "Incorrect email or password."
    );
  }

  const expiresAt = new Date(
    Date.now() + NORMAL_TOKEN_DAYS * 24 * 60 * 60 * 1000
  );
  const token = await issueToken(row.id, expiresAt);

  return { user: toPublicUser(row), token };
}

export async function logout(tokenHash: string): Promise<void> {
  await db.delete(authTokens).where(eq(authTokens.tokenHash, tokenHash));
}

export interface UpdateProfileInput {
  name?: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: DietType;
  allergens?: string[];
  budget?: number;
}

export async function updateProfile(
  userId: string,
  patch: UpdateProfileInput
): Promise<PublicUser> {
  const updates: Partial<typeof users.$inferInsert> = {};

  if (patch.name !== undefined) updates.name = patch.name.trim();
  if (patch.address !== undefined) updates.address = patch.address.trim();
  if (patch.diet !== undefined) updates.diet = patch.diet;
  if (patch.allergens !== undefined) {
    updates.allergens = normalizeAllergens(patch.allergens);
  }
  if (patch.budget !== undefined) updates.budget = patch.budget;

  if (patch.city !== undefined) {
    const cityCenter = resolveCityCenter(patch.city);
    if (!cityCenter) {
      throw new AppError(
        400,
        "UNSUPPORTED_CITY",
        `Unsupported city "${patch.city}". Supported cities: ${SUPPORTED_CITIES.join(", ")}.`
      );
    }
    updates.city = cityCenter.name;
    // Update default coordinates automatically if caller changed city without explicit lat/lng.
    if (patch.lat === undefined) updates.lat = cityCenter.lat;
    if (patch.lng === undefined) updates.lng = cityCenter.lng;
    if (patch.address === undefined) updates.address = cityCenter.defaultAddress;
  }

  if (patch.lat !== undefined) updates.lat = patch.lat;
  if (patch.lng !== undefined) updates.lng = patch.lng;

  if (Object.keys(updates).length === 0) {
    const [current] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!current) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    return toPublicUser(current);
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, userId))
    .returning();

  if (!updated) throw new AppError(404, "USER_NOT_FOUND", "User not found.");
  return toPublicUser(updated);
}

// Required automated test contract: POST /api/eval/token
export interface EvalProfileInput {
  diet: DietType;
  allergens?: string[];
  city: string;
  budget?: number;
}

export async function createEvalUserToken(
  profile: EvalProfileInput
): Promise<{ token: string }> {
  const cityCenter = resolveCityCenter(profile.city);
  if (!cityCenter) {
    throw new AppError(
      400,
      "UNSUPPORTED_CITY",
      `Unsupported city "${profile.city}". Supported cities: ${SUPPORTED_CITIES.join(", ")}.`
    );
  }

  const uniqueId = crypto.randomUUID();
  const dummyPasswordHash = await bcrypt.hash(crypto.randomUUID(), 6);

  const [evalUser] = await db
    .insert(users)
    .values({
      name: `Eval User (${cityCenter.name})`,
      email: `eval-${uniqueId}@eval.twiggy.local`,
      passwordHash: dummyPasswordHash,
      city: cityCenter.name,
      address: cityCenter.defaultAddress,
      lat: cityCenter.lat,
      lng: cityCenter.lng,
      diet: profile.diet,
      allergens: normalizeAllergens(profile.allergens ?? []),
      budget: profile.budget ?? 500,
    })
    .returning();

  const expiresAt = new Date(Date.now() + EVAL_TOKEN_HOURS * 60 * 60 * 1000);
  const token = await issueToken(evalUser.id, expiresAt);

  return { token };
}

export async function loginWithGoogle(
  credential: string
): Promise<{ user: PublicUser; token: string; isNewUser: boolean }> {
  const googleUser = await verifyGoogleIdToken(credential);

  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.email, googleUser.email))
    .limit(1);

  if (existing) {
    const expiresAt = new Date(
      Date.now() + NORMAL_TOKEN_DAYS * 24 * 60 * 60 * 1000
    );
    const token = await issueToken(existing.id, expiresAt);
    return { user: toPublicUser(existing), token, isNewUser: false };
  }

  const cityCenter = resolveCityCenter("Bengaluru")!;
  // Assign an unguessable password hash so password login cannot access Google-only accounts.
  const randomPasswordHash = await bcrypt.hash(
    crypto.randomBytes(32).toString("hex"),
    10
  );

  const [created] = await db
    .insert(users)
    .values({
      name: googleUser.name,
      email: googleUser.email,
      passwordHash: randomPasswordHash,
      city: cityCenter.name,
      address: cityCenter.defaultAddress,
      lat: cityCenter.lat,
      lng: cityCenter.lng,
      diet: "veg",
      allergens: [],
      budget: 500,
    })
    .returning();

  const expiresAt = new Date(
    Date.now() + NORMAL_TOKEN_DAYS * 24 * 60 * 60 * 1000
  );
  const token = await issueToken(created.id, expiresAt);

  return { user: toPublicUser(created), token, isNewUser: true };
}
