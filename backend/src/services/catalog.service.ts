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

export interface DishSuggestion {
  dishId: string;
  name: string;
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  price: number;
  prepMinutes: number;
  etaMinutes: number;
  distanceKm: number;
  rating: number;
  restaurantRating: number;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  openHours: string;
}

export interface SuggestionsResponse {
  period: "breakfast" | "lunch" | "evening_snack" | "dinner" | "late_night";
  label: string;
  heading: string;
  hour: number;
  suggestions: DishSuggestion[];
}

function getMealPeriodMeta(localHour?: number): {
  period: SuggestionsResponse["period"];
  label: string;
  heading: string;
  hour: number;
  keywords: string[];
} {
  const istFormatted = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hour12: false,
  }).format(new Date());
  const istHour = Number.parseInt(istFormatted, 10);
  const hour =
    typeof localHour === "number" && Number.isFinite(localHour)
      ? ((Math.floor(localHour) % 24) + 24) % 24
      : Number.isFinite(istHour)
        ? istHour % 24
        : 12;

  if (hour >= 5 && hour < 11) {
    return {
      period: "breakfast",
      label: "Breakfast suggestions",
      heading: "Good morning! Ready for breakfast?",
      hour,
      keywords: [
        "idli",
        "dosa",
        "pongal",
        "upma",
        "poha",
        "paratha",
        "uthappam",
        "vada",
        "omelette",
        "egg",
        "breakfast",
        "chai",
        "coffee",
        "toast",
        "pancake",
        "appam",
      ],
    };
  }
  if (hour >= 11 && hour < 16) {
    return {
      period: "lunch",
      label: "Lunch suggestions",
      heading: "Good afternoon! What's for lunch?",
      hour,
      keywords: [
        "biryani",
        "thali",
        "meal",
        "pulao",
        "rice",
        "curry",
        "dal",
        "bowl",
        "roti",
        "naan",
        "paneer",
        "masala",
        "sambar",
        "rajma",
      ],
    };
  }
  if (hour >= 16 && hour < 19) {
    return {
      period: "evening_snack",
      label: "Evening snack suggestions",
      heading: "Good evening! Craving a snack?",
      hour,
      keywords: [
        "chaat",
        "samosa",
        "pakoda",
        "pakora",
        "roll",
        "momo",
        "puff",
        "cutlet",
        "bajji",
        "bonda",
        "vada",
        "sandwich",
        "burger",
        "fries",
        "starter",
        "tikka",
        "chai",
        "coffee",
        "tea",
      ],
    };
  }
  if (hour >= 19 && hour < 23) {
    return {
      period: "dinner",
      label: "Dinner suggestions",
      heading: "Good evening! Ready for dinner?",
      hour,
      keywords: [
        "biryani",
        "curry",
        "masala",
        "kebab",
        "tikka",
        "butter",
        "korma",
        "naan",
        "roti",
        "pulao",
        "noodle",
        "pasta",
        "combo",
        "thali",
        "tandoori",
      ],
    };
  }
  return {
    period: "late_night",
    label: "Late-night suggestions",
    heading: "Late-night cravings? Genie's got you.",
    hour,
    keywords: [
      "biryani",
      "roll",
      "noodle",
      "fried rice",
      "burger",
      "wrap",
      "sandwich",
      "kebab",
      "pizza",
      "paratha",
      "dosa",
      "momos",
    ],
  };
}

export async function getTimeBasedSuggestions(
  user: PublicUser,
  localHour?: number,
  limit = 4
): Promise<SuggestionsResponse> {
  const meta = getMealPeriodMeta(localHour);
  const cityCenter = resolveCityCenter(user.city);
  const targetCity = (cityCenter?.name ?? user.city).toLowerCase();

  let restRows = await db.select().from(restaurants);
  restRows = restRows.filter(
    (r) => r.city.toLowerCase() === targetCity && r.isOpen
  );

  if (restRows.length === 0) {
    return {
      period: meta.period,
      label: meta.label,
      heading: meta.heading,
      hour: meta.hour,
      suggestions: [],
    };
  }

  const restMap = new Map(restRows.map((r) => [r.id, r]));
  const dishRows = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, [...restMap.keys()]));

  const scored: { score: number; withinBudget: boolean; item: DishSuggestion }[] =
    [];

  for (const d of dishRows) {
    const r = restMap.get(d.restaurantId);
    if (!r) continue;
    const safety = checkDishSafety(
      { diet: user.diet, allergens: user.allergens },
      d
    );
    if (!safety.allowed) continue;

    const lowerName = d.name.toLowerCase();
    const lowerCuisine = r.cuisine.toLowerCase();
    const keywordMatch = meta.keywords.some(
      (kw) => lowerName.includes(kw) || lowerCuisine.includes(kw)
    );
    const withinBudget = d.price <= user.budget;

    const distanceKm = haversineDistanceKm(user.lat, user.lng, r.lat, r.lng);
    const etaMinutes = computeEtaMinutes(d.prepMinutes, distanceKm);

    let score = d.rating * 10 + r.rating * 4;
    if (keywordMatch) score += 25;
    if (withinBudget) score += 15;
    if (etaMinutes <= 35) score += 5;

    scored.push({
      score,
      withinBudget,
      item: {
        dishId: d.id,
        name: d.name,
        restaurantId: r.id,
        restaurantName: r.name,
        cuisine: r.cuisine,
        price: d.price,
        prepMinutes: d.prepMinutes,
        etaMinutes,
        distanceKm,
        rating: d.rating,
        restaurantRating: r.rating,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        openHours: r.openHours,
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);

  // Pick diverse restaurants first so suggestions feel curated.
  const picked: DishSuggestion[] = [];
  const usedRestaurants = new Set<string>();

  for (const candidate of scored) {
    if (picked.length >= limit) break;
    if (usedRestaurants.has(candidate.item.restaurantId)) continue;
    picked.push(candidate.item);
    usedRestaurants.add(candidate.item.restaurantId);
  }
  if (picked.length < limit) {
    for (const candidate of scored) {
      if (picked.length >= limit) break;
      if (picked.some((p) => p.dishId === candidate.item.dishId)) continue;
      picked.push(candidate.item);
    }
  }

  return {
    period: meta.period,
    label: meta.label,
    heading: meta.heading,
    hour: meta.hour,
    suggestions: picked,
  };
}
