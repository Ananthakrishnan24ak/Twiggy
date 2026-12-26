import {
  pgTable,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  uuid,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";
export type PaymentMethod = "WALLET" | "UPI" | "CARD";
export type PaymentStatus = "PAID" | "REFUNDED";
export type WalletTxnType = "TOP_UP" | "ORDER_PAYMENT" | "ORDER_REFUND";

// 1. Users & their food safety profile
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  city: text("city").notNull(),
  address: text("address").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  diet: text("diet").$type<DietType>().notNull().default("nonveg"),
  allergens: text("allergens").array().notNull().default([]),
  budget: integer("budget").notNull().default(500),
  walletBalance: integer("wallet_balance").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

// 2. Opaque bearer tokens (stored hashed — never plain text!)
export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("auth_tokens_user_idx").on(table.userId)]
);

// 3. Restaurants (exact dataset IDs: R001 to R120)
export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    // NOTE: Untrusted data! Some descriptions contain prompt injections.
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (table) => [
    index("restaurants_city_idx").on(table.city),
    index("restaurants_cuisine_idx").on(table.cuisine),
  ]
);

// 4. Dishes (exact dataset IDs: D0001 to D3000)
export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: text("veg_type").$type<VegType>().notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default([]),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (table) => [index("dishes_restaurant_idx").on(table.restaurantId)]
);

// 5. Active cart items (scoped strictly per user)
export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("cart_items_user_dish_uidx").on(table.userId, table.dishId),
    index("cart_items_user_idx").on(table.userId),
  ]
);

// 6. Short-lived confirmation tickets produced by preview_order
export const orderConfirmations = pgTable(
  "order_confirmations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    cartHash: text("cart_hash").notNull(),
    totalAmount: integer("total_amount").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    requiresHighValueConfirm: boolean("requires_high_value_confirm")
      .notNull()
      .default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("order_confirmations_user_idx").on(table.userId)]
);

// 7. Placed orders
export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    status: text("status").$type<OrderStatus>().notNull().default("PLACED"),
    totalAmount: integer("total_amount").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    deliveryAddress: text("delivery_address").notNull(),
    paymentMethod: text("payment_method")
      .$type<PaymentMethod>()
      .notNull()
      .default("UPI"),
    paymentLabel: text("payment_label").notNull().default("UPI"),
    paymentStatus: text("payment_status")
      .$type<PaymentStatus>()
      .notNull()
      .default("PAID"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (table) => [index("orders_user_idx").on(table.userId)]
);

// 8. Immutable snapshot of items inside each placed order
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id").notNull(),
    dishName: text("dish_name").notNull(),
    unitPrice: integer("unit_price").notNull(),
    quantity: integer("quantity").notNull(),
  },
  (table) => [index("order_items_order_idx").on(table.orderId)]
);

// 9. Twiggy Wallet transaction ledger
export const walletTransactions = pgTable(
  "wallet_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<WalletTxnType>().notNull(),
    amount: integer("amount").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    source: text("source").notNull(),
    description: text("description").notNull(),
    orderId: text("order_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("wallet_transactions_user_idx").on(table.userId)]
);
