import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { count } from "drizzle-orm";
import { db, pool } from "./index.js";
import { restaurants, dishes, type VegType } from "./schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "../../../data/twiggy_genie_v1");

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function normalizeAllergens(list: string[]): string[] {
  return [...new Set(list.map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

async function seed() {
  console.log(`Reading dataset from: ${dataDir}`);

  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
  ) as RawRestaurant[];

  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")
  ) as RawDish[];

  console.log(
    `Loaded ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes from JSON.`
  );

  // Safe to re-run: onConflictDoNothing() skips rows that already exist.
  await db
    .insert(restaurants)
    .values(
      rawRestaurants.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      }))
    )
    .onConflictDoNothing();

  // Insert dishes in batches of 500 so Neon handles them quickly and cleanly.
  const BATCH_SIZE = 500;
  for (let i = 0; i < rawDishes.length; i += BATCH_SIZE) {
    const batch = rawDishes.slice(i, i + BATCH_SIZE);
    await db
      .insert(dishes)
      .values(
        batch.map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: normalizeAllergens(d.allergens ?? []),
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        }))
      )
      .onConflictDoNothing();
    console.log(
      `Seeded dishes ${i + 1} to ${Math.min(i + BATCH_SIZE, rawDishes.length)}`
    );
  }

  const [{ value: restaurantCount }] = await db
    .select({ value: count() })
    .from(restaurants);
  const [{ value: dishCount }] = await db
    .select({ value: count() })
    .from(dishes);

  console.log(
    `Done! Neon Postgres now has ${restaurantCount} restaurants and ${dishCount} dishes.`
  );
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
