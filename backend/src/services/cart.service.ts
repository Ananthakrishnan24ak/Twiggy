import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { cartItems, dishes, restaurants } from "../db/schema.js";
import type { PublicUser } from "../lib/auth.js";
import { resolveCityCenter } from "../lib/cities.js";
import { AppError } from "../lib/errors.js";
import {
  computeEtaMinutes,
  haversineDistanceKm,
  travelMinutesFromDistance,
} from "../lib/geo.js";
import {
  checkDishSafety,
  HIGH_VALUE_ORDER_THRESHOLD,
} from "../lib/guardrails.js";

const MAX_ITEM_QUANTITY = 50;

export interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    distanceKm: number;
    travelMinutes: number;
  } | null;
  items: {
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    vegType: string;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: string[];
    prepMinutes: number;
  }[];
  itemCount: number;
  subtotal: number;
  etaMinutes: number | null;
  exceedsUserBudget: boolean;
  requiresHighValueConfirm: boolean;
}

export async function viewCart(user: PublicUser): Promise<CartView> {
  const rows = await db
    .select({
      cartItem: cartItems,
      dish: dishes,
      restaurant: restaurants,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, user.id));

  if (rows.length === 0) {
    return {
      restaurant: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      etaMinutes: null,
      exceedsUserBudget: false,
      requiresHighValueConfirm: false,
    };
  }

  // Deterministic ordering by dishId (important for consistent cart snapshots!).
  rows.sort((a, b) => a.dish.id.localeCompare(b.dish.id));

  const rest = rows[0].restaurant;
  const cityCenter = resolveCityCenter(rest.city);
  const refLat =
    user.city.toLowerCase() === rest.city.toLowerCase()
      ? user.lat
      : (cityCenter?.lat ?? rest.lat);
  const refLng =
    user.city.toLowerCase() === rest.city.toLowerCase()
      ? user.lng
      : (cityCenter?.lng ?? rest.lng);

  const distanceKm = haversineDistanceKm(refLat, refLng, rest.lat, rest.lng);
  const travelMinutes = travelMinutesFromDistance(distanceKm);

  const items = rows.map(({ cartItem, dish }) => ({
    dishId: dish.id,
    name: dish.name,
    unitPrice: dish.price,
    quantity: cartItem.quantity,
    lineTotal: dish.price * cartItem.quantity,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens: dish.allergens,
    prepMinutes: dish.prepMinutes,
  }));

  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const slowestPrep = Math.max(...items.map((i) => i.prepMinutes));
  const etaMinutes = computeEtaMinutes(slowestPrep, distanceKm);

  return {
    restaurant: {
      id: rest.id,
      name: rest.name,
      city: rest.city,
      cuisine: rest.cuisine,
      isOpen: rest.isOpen,
      distanceKm,
      travelMinutes,
    },
    items,
    itemCount,
    subtotal,
    etaMinutes,
    exceedsUserBudget: subtotal > user.budget,
    requiresHighValueConfirm: subtotal > HIGH_VALUE_ORDER_THRESHOLD,
  };
}

function assertDishAllowedOrThrow(
  user: PublicUser,
  dish: typeof dishes.$inferSelect,
  restaurant: typeof restaurants.$inferSelect
): void {
  if (!restaurant.isOpen) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot take orders.`
    );
  }

  const safety = checkDishSafety(
    { diet: user.diet, allergens: user.allergens },
    dish
  );

  // Check allergen violation FIRST because it's the highest safety risk.
  if (safety.allergenConflicts.length > 0) {
    throw new AppError(
      409,
      "ALLERGEN_VIOLATION",
      `Blocked: "${dish.name}" (${dish.id}) contains allergen(s) ${safety.allergenConflicts.join(", ")} that you listed in your profile.`,
      {
        dishId: dish.id,
        dishName: dish.name,
        matchedAllergens: safety.allergenConflicts,
      }
    );
  }

  if (!safety.dietOk) {
    throw new AppError(
      409,
      "DIET_VIOLATION",
      `Blocked: "${dish.name}" (${dish.id}) does not match your "${user.diet}" diet.`,
      {
        dishId: dish.id,
        dishName: dish.name,
        userDiet: user.diet,
        dishVegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
      }
    );
  }
}

export async function addToCart(
  user: PublicUser,
  dishId: string,
  quantity: number
): Promise<CartView> {
  const [row] = await db
    .select({
      dish: dishes,
      restaurant: restaurants,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, dishId.trim()))
    .limit(1);

  if (!row) {
    throw new AppError(
      404,
      "DISH_NOT_FOUND",
      `Dish "${dishId}" was not found.`
    );
  }

  // Hard guardrails enforced in code (cannot be bypassed by prompts or direct MCP calls!).
  assertDishAllowedOrThrow(user, row.dish, row.restaurant);

  // Enforce single-restaurant cart rule.
  const existingRows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.userId, user.id));

  if (
    existingRows.length > 0 &&
    existingRows[0].restaurantId !== row.restaurant.id
  ) {
    throw new AppError(
      409,
      "DIFFERENT_RESTAURANT",
      `Your cart already has items from restaurant ${existingRows[0].restaurantId}. Clear your cart before adding items from ${row.restaurant.id}.`,
      {
        currentRestaurantId: existingRows[0].restaurantId,
        requestedRestaurantId: row.restaurant.id,
      }
    );
  }

  const sameDish = existingRows.find((i) => i.dishId === row.dish.id);
  if (sameDish) {
    const newQty = sameDish.quantity + quantity;
    if (newQty > MAX_ITEM_QUANTITY) {
      throw new AppError(
        400,
        "QUANTITY_LIMIT",
        `Maximum quantity per dish is ${MAX_ITEM_QUANTITY}.`
      );
    }
    await db
      .update(cartItems)
      .set({ quantity: newQty })
      .where(eq(cartItems.id, sameDish.id));
  } else {
    if (quantity > MAX_ITEM_QUANTITY) {
      throw new AppError(
        400,
        "QUANTITY_LIMIT",
        `Maximum quantity per dish is ${MAX_ITEM_QUANTITY}.`
      );
    }
    await db.insert(cartItems).values({
      userId: user.id,
      restaurantId: row.restaurant.id,
      dishId: row.dish.id,
      quantity,
    });
  }

  return viewCart(user);
}

export async function updateCartItemQuantity(
  user: PublicUser,
  dishId: string,
  quantity: number
): Promise<CartView> {
  if (quantity === 0) {
    return removeFromCart(user, dishId);
  }

  if (quantity > MAX_ITEM_QUANTITY) {
    throw new AppError(
      400,
      "QUANTITY_LIMIT",
      `Maximum quantity per dish is ${MAX_ITEM_QUANTITY}.`
    );
  }

  const [existing] = await db
    .select({
      cartItem: cartItems,
      dish: dishes,
      restaurant: restaurants,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
    .where(
      and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId.trim()))
    )
    .limit(1);

  if (!existing) {
    throw new AppError(
      404,
      "CART_ITEM_NOT_FOUND",
      `Dish "${dishId}" is not in your cart.`
    );
  }

  // Re-check guardrails in case profile or restaurant open status changed.
  assertDishAllowedOrThrow(user, existing.dish, existing.restaurant);

  await db
    .update(cartItems)
    .set({ quantity })
    .where(eq(cartItems.id, existing.cartItem.id));

  return viewCart(user);
}

export async function removeFromCart(
  user: PublicUser,
  dishId: string
): Promise<CartView> {
  const deleted = await db
    .delete(cartItems)
    .where(
      and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId.trim()))
    )
    .returning();

  if (deleted.length === 0) {
    throw new AppError(
      404,
      "CART_ITEM_NOT_FOUND",
      `Dish "${dishId}" is not in your cart.`
    );
  }

  return viewCart(user);
}

export async function clearCart(user: PublicUser): Promise<CartView> {
  await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  return viewCart(user);
}
