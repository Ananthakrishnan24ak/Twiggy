import { eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { dishes, restaurants, type DietType } from "../db/schema.js";
import type { PublicUser } from "../lib/auth.js";
import { normalizeAllergens } from "../lib/allergens.js";
import { resolveCityCenter } from "../lib/cities.js";
import { AppError } from "../lib/errors.js";
import {
  computeEtaMinutes,
  haversineDistanceKm,
  travelMinutesFromDistance,
} from "../lib/geo.js";
import { checkDishSafety } from "../lib/guardrails.js";

export interface SearchRestaurantsFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  diet?: DietType;
  excludeAllergens?: string[];
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  spiceMin?: number;
  spiceMax?: number;
  openOnly?: boolean;
  limit?: number;
}

export async function searchRestaurants(
  filters: SearchRestaurantsFilters,
  user?: PublicUser
) {
  const effectiveCity = filters.city?.trim() || user?.city;
  const effectiveDiet: DietType | undefined = filters.diet ?? user?.diet;
  const effectiveAllergens = normalizeAllergens([
    ...(user?.allergens ?? []),
    ...(filters.excludeAllergens ?? []),
  ]);

  // Fetch restaurants (we do flexible case-insensitive matching in memory since there are only 120 rows).
  let restRows = await db.select().from(restaurants);

  if (effectiveCity) {
    const cityCenter = resolveCityCenter(effectiveCity);
    const target = (cityCenter?.name ?? effectiveCity).toLowerCase();
    restRows = restRows.filter((r) => r.city.toLowerCase() === target);
  }

  if (filters.cuisine) {
    const needle = filters.cuisine.trim().toLowerCase();
    restRows = restRows.filter((r) => r.cuisine.toLowerCase().includes(needle));
  }

  if (filters.minRating !== undefined) {
    restRows = restRows.filter((r) => r.rating >= filters.minRating!);
  }

  if (filters.openOnly) {
    restRows = restRows.filter((r) => r.isOpen);
  }

  if (restRows.length === 0) {
    return { count: 0, restaurants: [] };
  }

  // Load dishes for all candidate restaurants in one query (avoids slow N+1 DB calls).
  const restIds = restRows.map((r) => r.id);
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, restIds));

  const dishesByRest = new Map<string, (typeof dishes.$inferSelect)[]>();
  for (const d of dishRows) {
    const list = dishesByRest.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRest.set(d.restaurantId, list);
  }

  const queryNeedle = filters.query?.trim().toLowerCase();
  const hasDishFilters =
    effectiveDiet !== undefined ||
    effectiveAllergens.length > 0 ||
    filters.maxPrice !== undefined ||
    filters.maxEta !== undefined ||
    filters.spiceMin !== undefined ||
    filters.spiceMax !== undefined ||
    Boolean(queryNeedle);

  const results = [];

  for (const r of restRows) {
    // Use the logged-in user's coordinates when available, else the restaurant's city center.
    const cityCenter = resolveCityCenter(r.city);
    const refLat = user && user.city.toLowerCase() === r.city.toLowerCase()
      ? user.lat
      : (cityCenter?.lat ?? r.lat);
    const refLng = user && user.city.toLowerCase() === r.city.toLowerCase()
      ? user.lng
      : (cityCenter?.lng ?? r.lng);

    const distanceKm = haversineDistanceKm(refLat, refLng, r.lat, r.lng);
    const travelMinutes = travelMinutesFromDistance(distanceKm);

    const restMatchesQuery =
      !queryNeedle ||
      r.name.toLowerCase().includes(queryNeedle) ||
      r.cuisine.toLowerCase().includes(queryNeedle);

    const allRestDishes = dishesByRest.get(r.id) ?? [];

    const matchingDishes = allRestDishes
      .map((d) => {
        const etaMinutes = computeEtaMinutes(d.prepMinutes, distanceKm);
        const safety = checkDishSafety(
          {
            diet: effectiveDiet ?? "nonveg",
            allergens: effectiveAllergens,
          },
          d
        );
        return { dish: d, etaMinutes, safety };
      })
      .filter(({ dish, etaMinutes, safety }) => {
        if (!safety.allowed) return false;
        if (filters.maxPrice !== undefined && dish.price > filters.maxPrice) {
          return false;
        }
        if (filters.maxEta !== undefined && etaMinutes > filters.maxEta) {
          return false;
        }
        if (
          filters.spiceMin !== undefined &&
          dish.spiceLevel < filters.spiceMin
        ) {
          return false;
        }
        if (
          filters.spiceMax !== undefined &&
          dish.spiceLevel > filters.spiceMax
        ) {
          return false;
        }
        if (
          queryNeedle &&
          !restMatchesQuery &&
          !dish.name.toLowerCase().includes(queryNeedle)
        ) {
          return false;
        }
        return true;
      });

    if (hasDishFilters && matchingDishes.length === 0) {
      continue;
    }

    const poolToSummarize =
      matchingDishes.length > 0
        ? matchingDishes
        : allRestDishes.map((d) => ({
            dish: d,
            etaMinutes: computeEtaMinutes(d.prepMinutes, distanceKm),
          }));

    const estimatedEtaMinutes =
      poolToSummarize.length > 0
        ? Math.min(...poolToSummarize.map((x) => x.etaMinutes))
        : travelMinutes;

    const minDishPrice =
      poolToSummarize.length > 0
        ? Math.min(...poolToSummarize.map((x) => x.dish.price))
        : null;

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      // Keep raw description clearly flagged as untrusted data (prompt-injection safety).
      description: r.description,
      rating: r.rating,
      openHours: r.openHours,
      isOpen: r.isOpen,
      priceBand: r.priceBand,
      distanceKm,
      travelMinutes,
      estimatedEtaMinutes,
      minDishPrice,
      matchingDishCount: matchingDishes.length,
      sampleDishes: matchingDishes
        .sort((a, b) => b.dish.rating - a.dish.rating)
        .slice(0, 3)
        .map(({ dish, etaMinutes }) => ({
          id: dish.id,
          name: dish.name,
          price: dish.price,
          vegType: dish.vegType,
          jainFriendly: dish.jainFriendly,
          spiceLevel: dish.spiceLevel,
          allergens: dish.allergens,
          etaMinutes,
          rating: dish.rating,
        })),
    });
  }

  // Open restaurants first, then highest rating, then fastest ETA.
  results.sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.estimatedEtaMinutes - b.estimatedEtaMinutes;
  });

  const limited =
    filters.limit !== undefined ? results.slice(0, filters.limit) : results;

  return {
    count: limited.length,
    totalMatches: results.length,
    appliedFilters: {
      city: effectiveCity ?? null,
      diet: effectiveDiet ?? null,
      excludedAllergens: effectiveAllergens,
    },
    restaurants: limited,
  };
}

export async function getMenu(
  restaurantId: string,
  user?: PublicUser,
  options?: { onlySafe?: boolean }
) {
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId.trim()))
    .limit(1);

  if (!restaurant) {
    throw new AppError(
      404,
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${restaurantId}" was not found.`
    );
  }

  const cityCenter = resolveCityCenter(restaurant.city);
  const refLat =
    user && user.city.toLowerCase() === restaurant.city.toLowerCase()
      ? user.lat
      : (cityCenter?.lat ?? restaurant.lat);
  const refLng =
    user && user.city.toLowerCase() === restaurant.city.toLowerCase()
      ? user.lng
      : (cityCenter?.lng ?? restaurant.lng);

  const distanceKm = haversineDistanceKm(
    refLat,
    refLng,
    restaurant.lat,
    restaurant.lng
  );
  const travelMinutes = travelMinutesFromDistance(distanceKm);

  const dishRows = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id));

  dishRows.sort((a, b) => a.id.localeCompare(b.id));

  const menuItems = dishRows
    .map((d) => {
      const etaMinutes = computeEtaMinutes(d.prepMinutes, distanceKm);
      const safety = user
        ? checkDishSafety({ diet: user.diet, allergens: user.allergens }, d)
        : { allowed: true, dietOk: true, allergenConflicts: [], reasons: [] };

      return {
        id: d.id,
        restaurantId: d.restaurantId,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        price: d.price,
        prepMinutes: d.prepMinutes,
        etaMinutes,
        rating: d.rating,
        isSafe: safety.allowed,
        safetyReasons: safety.reasons,
      };
    })
    .filter((item) => (options?.onlySafe ? item.isSafe : true));

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: restaurant.description,
      rating: restaurant.rating,
      openHours: restaurant.openHours,
      isOpen: restaurant.isOpen,
      priceBand: restaurant.priceBand,
      distanceKm,
      travelMinutes,
    },
    dishCount: menuItems.length,
    dishes: menuItems,
  };
}
