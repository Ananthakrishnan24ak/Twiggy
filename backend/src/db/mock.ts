import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getTableName, is, Param, SQL, type Column } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import * as schema from "./schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "../../../data/twiggy_genie_v1");

type Row = Record<string, unknown>;
type TableMap = Record<string, Row[]>;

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
  veg_type: schema.VegType;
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

function createInitialTables(): TableMap {
  const restaurantRows: Row[] = [];
  const dishRows: Row[] = [];

  try {
    const rawRestaurants = JSON.parse(
      fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
    ) as RawRestaurant[];
    const rawDishes = JSON.parse(
      fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")
    ) as RawDish[];

    for (const r of rawRestaurants) {
      restaurantRows.push({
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
      });
    }

    for (const d of rawDishes) {
      dishRows.push({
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
      });
    }

    console.log(
      `[Twiggy] In-memory DB loaded ${restaurantRows.length} restaurants and ${dishRows.length} dishes from data/twiggy_genie_v1.`
    );
  } catch (err) {
    console.warn("[Twiggy] Could not load seed JSON files for in-memory DB:", err);
  }

  return {
    users: [],
    auth_tokens: [],
    restaurants: restaurantRows,
    dishes: dishRows,
    cart_items: [],
    order_confirmations: [],
    orders: [],
    order_items: [],
    wallet_transactions: [],
  };
}

// Map SQL column name -> JS property name for each table in schema.ts
const COLUMN_MAPS: Record<string, Record<string, string>> = {
  users: {
    id: "id",
    name: "name",
    email: "email",
    password_hash: "passwordHash",
    city: "city",
    address: "address",
    lat: "lat",
    lng: "lng",
    diet: "diet",
    allergens: "allergens",
    budget: "budget",
    wallet_balance: "walletBalance",
    created_at: "createdAt",
  },
  auth_tokens: {
    id: "id",
    token_hash: "tokenHash",
    user_id: "userId",
    expires_at: "expiresAt",
    created_at: "createdAt",
  },
  restaurants: {
    id: "id",
    name: "name",
    city: "city",
    cuisine: "cuisine",
    description: "description",
    lat: "lat",
    lng: "lng",
    rating: "rating",
    open_hours: "openHours",
    is_open: "isOpen",
    price_band: "priceBand",
  },
  dishes: {
    id: "id",
    restaurant_id: "restaurantId",
    name: "name",
    veg_type: "vegType",
    jain_friendly: "jainFriendly",
    spice_level: "spiceLevel",
    allergens: "allergens",
    price: "price",
    prep_minutes: "prepMinutes",
    rating: "rating",
  },
  cart_items: {
    id: "id",
    user_id: "userId",
    restaurant_id: "restaurantId",
    dish_id: "dishId",
    quantity: "quantity",
    created_at: "createdAt",
  },
  order_confirmations: {
    id: "id",
    user_id: "userId",
    restaurant_id: "restaurantId",
    cart_hash: "cartHash",
    total_amount: "totalAmount",
    eta_minutes: "etaMinutes",
    requires_high_value_confirm: "requiresHighValueConfirm",
    expires_at: "expiresAt",
    used_at: "usedAt",
    created_at: "createdAt",
  },
  orders: {
    id: "id",
    user_id: "userId",
    restaurant_id: "restaurantId",
    status: "status",
    total_amount: "totalAmount",
    eta_minutes: "etaMinutes",
    delivery_address: "deliveryAddress",
    payment_method: "paymentMethod",
    payment_label: "paymentLabel",
    payment_status: "paymentStatus",
    created_at: "createdAt",
    cancelled_at: "cancelledAt",
  },
  order_items: {
    id: "id",
    order_id: "orderId",
    dish_id: "dishId",
    dish_name: "dishName",
    unit_price: "unitPrice",
    quantity: "quantity",
  },
  wallet_transactions: {
    id: "id",
    user_id: "userId",
    type: "type",
    amount: "amount",
    balance_after: "balanceAfter",
    source: "source",
    description: "description",
    order_id: "orderId",
    created_at: "createdAt",
  },
};

function isColumn(val: unknown): val is Column {
  return (
    typeof val === "object" &&
    val !== null &&
    "name" in val &&
    "table" in val &&
    typeof (val as { name: unknown }).name === "string"
  );
}

function isTableObj(val: unknown): val is PgTable {
  return typeof val === "object" && val !== null;
}

function getPropName(tableName: string, sqlColName: string): string {
  return COLUMN_MAPS[tableName]?.[sqlColName] ?? sqlColName;
}

function readColumnValue(
  ctx: Record<string, Row>,
  col: Column
): unknown {
  const tableName = getTableName(col.table);
  const row = ctx[tableName];
  if (!row) return undefined;
  return row[getPropName(tableName, col.name)];
}

function unwrapParam(val: unknown): unknown {
  if (is(val, Param)) {
    return val.value;
  }
  return val;
}

function compareValues(a: unknown, b: unknown): number {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (a instanceof Date && typeof b === "string") return a.getTime() - Date.parse(b);
  if (typeof a === "string" && b instanceof Date) return Date.parse(a) - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a ?? "").localeCompare(String(b ?? ""));
}

function flattenChunks(sql: SQL): unknown[] {
  const out: unknown[] = [];
  for (const chunk of sql.queryChunks) {
    if (is(chunk, SQL)) {
      out.push(chunk);
    } else if (
      typeof chunk === "object" &&
      chunk !== null &&
      "value" in chunk &&
      Array.isArray((chunk as { value: unknown }).value)
    ) {
      out.push((chunk as { value: string[] }).value.join(""));
    } else {
      out.push(chunk);
    }
  }
  return out;
}

function evaluateSql(ctx: Record<string, Row>, expr: SQL | undefined): boolean {
  if (!expr) return true;
  const chunks = flattenChunks(expr);

  // Unwrap parenthesized single SQL expression: ["(", SQL, ")"]
  if (
    chunks.length === 3 &&
    chunks[0] === "(" &&
    is(chunks[1], SQL) &&
    chunks[2] === ")"
  ) {
    return evaluateSql(ctx, chunks[1]);
  }

  // Compound logical expressions created by Drizzle's `and(...)` / `or(...)`
  const subSqls = chunks.filter((c): c is SQL => is(c, SQL));
  if (subSqls.length > 0) {
    const joinedOps = chunks
      .filter((c): c is string => typeof c === "string")
      .join(" ")
      .toLowerCase();

    if (joinedOps.includes(" or ")) {
      return subSqls.some((s) => evaluateSql(ctx, s));
    }
    if (joinedOps.includes(" and ")) {
      return subSqls.every((s) => evaluateSql(ctx, s));
    }
    return subSqls.every((s) => evaluateSql(ctx, s));
  }

  // Leaf binary/unary predicates: ["", Column, " = ", Param, ""]
  const colIdx = chunks.findIndex(isColumn);
  if (colIdx === -1) return true;

  const col = chunks[colIdx] as Column;
  const leftVal = readColumnValue(ctx, col);
  const opChunk = String(chunks[colIdx + 1] ?? "").trim().toLowerCase();
  const rhs = chunks[colIdx + 2];

  if (opChunk === "is null") {
    return leftVal === null || leftVal === undefined;
  }
  if (opChunk === "is not null") {
    return leftVal !== null && leftVal !== undefined;
  }
  if (opChunk === "in") {
    const items = Array.isArray(rhs) ? rhs.map(unwrapParam) : [];
    return items.some((item) => item === leftVal);
  }

  const rightVal = isColumn(rhs)
    ? readColumnValue(ctx, rhs)
    : unwrapParam(rhs);

  switch (opChunk) {
    case "=":
      return leftVal === rightVal;
    case "<>":
    case "!=":
      return leftVal !== rightVal;
    case ">":
      return compareValues(leftVal, rightVal) > 0;
    case ">=":
      return compareValues(leftVal, rightVal) >= 0;
    case "<":
      return compareValues(leftVal, rightVal) < 0;
    case "<=":
      return compareValues(leftVal, rightVal) <= 0;
    default:
      return true;
  }
}

function getOrderDescriptor(expr: SQL): { col: Column; direction: "asc" | "desc" } | null {
  const chunks = flattenChunks(expr);
  const col = chunks.find(isColumn);
  if (!col) return null;
  const text = chunks
    .filter((c): c is string => typeof c === "string")
    .join(" ")
    .toLowerCase();
  return { col, direction: text.includes("desc") ? "desc" : "asc" };
}

function projectRow(
  ctx: Record<string, Row>,
  baseTableName: string,
  projection?: Record<string, unknown>
): Row {
  if (!projection) {
    return { ...ctx[baseTableName] };
  }
  const result: Row = {};
  for (const [key, target] of Object.entries(projection)) {
    if (isColumn(target)) {
      result[key] = readColumnValue(ctx, target);
    } else if (isTableObj(target)) {
      const targetTable = getTableName(target);
      result[key] = ctx[targetTable] ? { ...ctx[targetTable] } : null;
    }
  }
  return result;
}

function applyDefaults(tableName: string, raw: Row): Row {
  const row: Row = { ...raw };
  const now = new Date();

  switch (tableName) {
    case "users":
      return {
        id: row.id ?? crypto.randomUUID(),
        name: row.name,
        email: row.email,
        passwordHash: row.passwordHash,
        city: row.city,
        address: row.address,
        lat: row.lat,
        lng: row.lng,
        diet: row.diet ?? "nonveg",
        allergens: Array.isArray(row.allergens) ? [...row.allergens] : [],
        budget: row.budget ?? 500,
        walletBalance: row.walletBalance ?? 0,
        createdAt: row.createdAt ?? now,
      };
    case "auth_tokens":
      return {
        id: row.id ?? crypto.randomUUID(),
        tokenHash: row.tokenHash,
        userId: row.userId,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt ?? now,
      };
    case "cart_items":
      return {
        id: row.id ?? crypto.randomUUID(),
        userId: row.userId,
        restaurantId: row.restaurantId,
        dishId: row.dishId,
        quantity: row.quantity,
        createdAt: row.createdAt ?? now,
      };
    case "order_confirmations":
      return {
        id: row.id ?? crypto.randomUUID(),
        userId: row.userId,
        restaurantId: row.restaurantId,
        cartHash: row.cartHash,
        totalAmount: row.totalAmount,
        etaMinutes: row.etaMinutes,
        requiresHighValueConfirm: row.requiresHighValueConfirm ?? false,
        expiresAt: row.expiresAt,
        usedAt: row.usedAt ?? null,
        createdAt: row.createdAt ?? now,
      };
    case "orders":
      return {
        id: row.id,
        userId: row.userId,
        restaurantId: row.restaurantId,
        status: row.status ?? "PLACED",
        totalAmount: row.totalAmount,
        etaMinutes: row.etaMinutes,
        deliveryAddress: row.deliveryAddress,
        paymentMethod: row.paymentMethod ?? "UPI",
        paymentLabel: row.paymentLabel ?? "UPI",
        paymentStatus: row.paymentStatus ?? "PAID",
        createdAt: row.createdAt ?? now,
        cancelledAt: row.cancelledAt ?? null,
      };
    case "order_items":
      return {
        id: row.id ?? crypto.randomUUID(),
        orderId: row.orderId,
        dishId: row.dishId,
        dishName: row.dishName,
        unitPrice: row.unitPrice,
        quantity: row.quantity,
      };
    case "wallet_transactions":
      return {
        id: row.id ?? crypto.randomUUID(),
        userId: row.userId,
        type: row.type,
        amount: row.amount,
        balanceAfter: row.balanceAfter,
        source: row.source,
        description: row.description,
        orderId: row.orderId ?? null,
        createdAt: row.createdAt ?? now,
      };
    default:
      return row;
  }
}

class SelectBuilder implements PromiseLike<Row[]> {
  private baseTable = "";
  private joins: { tableName: string; on: SQL }[] = [];
  private whereExpr?: SQL;
  private orderExpr?: SQL;
  private limitCount?: number;

  constructor(
    private readonly tables: TableMap,
    private readonly projection?: Record<string, unknown>
  ) {}

  from(table: PgTable) {
    this.baseTable = getTableName(table);
    return this;
  }

  innerJoin(table: PgTable, on: SQL) {
    this.joins.push({ tableName: getTableName(table), on });
    return this;
  }

  where(expr: SQL) {
    this.whereExpr = expr;
    return this;
  }

  orderBy(expr: SQL) {
    this.orderExpr = expr;
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  private execute(): Row[] {
    const baseRows = this.tables[this.baseTable] ?? [];
    let contexts: Record<string, Row>[] = baseRows.map((row) => ({
      [this.baseTable]: row,
    }));

    for (const join of this.joins) {
      const targetRows = this.tables[join.tableName] ?? [];
      const next: Record<string, Row>[] = [];
      for (const ctx of contexts) {
        for (const tRow of targetRows) {
          const combined = { ...ctx, [join.tableName]: tRow };
          if (evaluateSql(combined, join.on)) {
            next.push(combined);
          }
        }
      }
      contexts = next;
    }

    if (this.whereExpr) {
      contexts = contexts.filter((ctx) => evaluateSql(ctx, this.whereExpr));
    }

    if (this.orderExpr) {
      const descInfo = getOrderDescriptor(this.orderExpr);
      if (descInfo) {
        const mult = descInfo.direction === "desc" ? -1 : 1;
        contexts.sort(
          (a, b) =>
            mult *
            compareValues(
              readColumnValue(a, descInfo.col),
              readColumnValue(b, descInfo.col)
            )
        );
      }
    }

    if (this.limitCount !== undefined) {
      contexts = contexts.slice(0, this.limitCount);
    }

    return contexts.map((ctx) =>
      projectRow(ctx, this.baseTable, this.projection)
    );
  }

  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve()
      .then(() => this.execute())
      .then(onfulfilled, onrejected);
  }
}

class InsertBuilder implements PromiseLike<Row[]> {
  private rowsToInsert: Row[] = [];
  private skipConflicts = false;
  private shouldReturn = false;

  constructor(
    private readonly tables: TableMap,
    private readonly table: PgTable
  ) {}

  values(value: Row | Row[]) {
    this.rowsToInsert = Array.isArray(value) ? value : [value];
    return this;
  }

  onConflictDoNothing() {
    this.skipConflicts = true;
    return this;
  }

  returning() {
    this.shouldReturn = true;
    return this;
  }

  private execute(): Row[] {
    const tableName = getTableName(this.table);
    const store = this.tables[tableName] ?? [];
    this.tables[tableName] = store;
    const inserted: Row[] = [];

    for (const raw of this.rowsToInsert) {
      const row = applyDefaults(tableName, raw);
      if (this.skipConflicts && row.id !== undefined) {
        if (store.some((existing) => existing.id === row.id)) {
          continue;
        }
      }
      store.push(row);
      inserted.push({ ...row });
    }

    return this.shouldReturn ? inserted : [];
  }

  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve()
      .then(() => this.execute())
      .then(onfulfilled, onrejected);
  }
}

class UpdateBuilder implements PromiseLike<Row[]> {
  private patch: Row = {};
  private whereExpr?: SQL;
  private shouldReturn = false;

  constructor(
    private readonly tables: TableMap,
    private readonly table: PgTable
  ) {}

  set(values: Row) {
    this.patch = values;
    return this;
  }

  where(expr: SQL) {
    this.whereExpr = expr;
    return this;
  }

  returning() {
    this.shouldReturn = true;
    return this;
  }

  private execute(): Row[] {
    const tableName = getTableName(this.table);
    const store = this.tables[tableName] ?? [];
    const updated: Row[] = [];

    for (const row of store) {
      if (evaluateSql({ [tableName]: row }, this.whereExpr)) {
        Object.assign(row, this.patch);
        updated.push({ ...row });
      }
    }

    return this.shouldReturn ? updated : [];
  }

  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve()
      .then(() => this.execute())
      .then(onfulfilled, onrejected);
  }
}

class DeleteBuilder implements PromiseLike<Row[]> {
  private whereExpr?: SQL;
  private shouldReturn = false;

  constructor(
    private readonly tables: TableMap,
    private readonly table: PgTable
  ) {}

  where(expr: SQL) {
    this.whereExpr = expr;
    return this;
  }

  returning() {
    this.shouldReturn = true;
    return this;
  }

  private execute(): Row[] {
    const tableName = getTableName(this.table);
    const store = this.tables[tableName] ?? [];
    const remaining: Row[] = [];
    const removed: Row[] = [];

    for (const row of store) {
      if (evaluateSql({ [tableName]: row }, this.whereExpr)) {
        removed.push({ ...row });
      } else {
        remaining.push(row);
      }
    }

    this.tables[tableName] = remaining;
    return this.shouldReturn ? removed : [];
  }

  then<TResult1 = Row[], TResult2 = never>(
    onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve()
      .then(() => this.execute())
      .then(onfulfilled, onrejected);
  }
}

interface InMemoryDbClient {
  select: (projection?: Record<string, unknown>) => SelectBuilder;
  insert: (table: PgTable) => InsertBuilder;
  update: (table: PgTable) => UpdateBuilder;
  delete: (table: PgTable) => DeleteBuilder;
  transaction: <T>(fn: (tx: InMemoryDbClient) => Promise<T>) => Promise<T>;
}

export function createInMemoryDb(): InMemoryDbClient {
  const tables = createInitialTables();

  const client: InMemoryDbClient = {
    select: (projection?: Record<string, unknown>) =>
      new SelectBuilder(tables, projection),
    insert: (table: PgTable) => new InsertBuilder(tables, table),
    update: (table: PgTable) => new UpdateBuilder(tables, table),
    delete: (table: PgTable) => new DeleteBuilder(tables, table),
    transaction: async <T>(
      fn: (tx: InMemoryDbClient) => Promise<T>
    ): Promise<T> => fn(client),
  };

  return client;
}
