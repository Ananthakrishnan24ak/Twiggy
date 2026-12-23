import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is missing in backend/.env");
}

// A "pool" reuses a small group of open connections to Neon Postgres
// instead of opening a brand-new connection on every request.
export const pool = new Pool({ connectionString });

// Drizzle wraps the pool + schema so we can write clean TypeScript queries.
export const db = drizzle(pool, { schema });

export async function checkDatabaseConnection(): Promise<boolean> {
  await pool.query("SELECT 1");
  return true;
}
