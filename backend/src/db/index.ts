import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";
import { createInMemoryDb } from "./mock.js";

type AppDb = ReturnType<typeof drizzle<typeof schema>>;

const connectionString = process.env.DATABASE_URL?.trim();

function isPlaceholderDatabaseUrl(urlStr?: string): boolean {
  if (!urlStr) return true;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return host === "" || host === "host" || host === "example.com";
  } catch {
    return true;
  }
}

export let databaseMode: "postgres" | "in-memory" = "in-memory";

export let pool: Pool = {
  query: async () => ({ rows: [] }),
  end: async () => {},
} as unknown as Pool;

let activeDb: AppDb = createInMemoryDb() as unknown as AppDb;

// Proxy delegates every Drizzle call to Postgres once verified, or the seeded in-memory DB otherwise.
export const db: AppDb = new Proxy({} as AppDb, {
  get(_target, prop, receiver) {
    const value = Reflect.get(activeDb as object, prop, receiver);
    return typeof value === "function" ? value.bind(activeDb) : value;
  },
});

export async function initDatabase(): Promise<"postgres" | "in-memory"> {
  if (isPlaceholderDatabaseUrl(connectionString)) {
    console.warn(
      "[Twiggy] DATABASE_URL is not configured or uses a placeholder host — using seeded in-memory database (data resets on restart)."
    );
    databaseMode = "in-memory";
    return databaseMode;
  }

  const candidatePool = new Pool({
    connectionString,
    connectionTimeoutMillis: 2500,
  });

  try {
    await candidatePool.query("SELECT 1");
    await candidatePool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_balance integer NOT NULL DEFAULT 0;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'UPI';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_label text NOT NULL DEFAULT 'UPI';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'PAID';
      CREATE TABLE IF NOT EXISTS wallet_transactions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type text NOT NULL,
        amount integer NOT NULL,
        balance_after integer NOT NULL,
        source text NOT NULL,
        description text NOT NULL,
        order_id text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS wallet_transactions_user_idx ON wallet_transactions(user_id);
    `).catch((err) => {
      console.warn(
        `[Twiggy] Could not ensure wallet schema migrations: ${err instanceof Error ? err.message : "unknown error"}`
      );
    });
    pool = candidatePool;
    activeDb = drizzle(candidatePool, { schema });
    databaseMode = "postgres";
    console.log("[Twiggy] Connected to PostgreSQL database.");
  } catch (err) {
    await candidatePool.end().catch(() => {});
    console.warn(
      `[Twiggy] Could not reach PostgreSQL (${err instanceof Error ? err.message : "unknown error"}) — falling back to seeded in-memory database.`
    );
    databaseMode = "in-memory";
  }

  return databaseMode;
}

export async function checkDatabaseConnection(): Promise<boolean> {
  if (databaseMode === "in-memory") {
    return true;
  }
  await pool.query("SELECT 1");
  return true;
}
