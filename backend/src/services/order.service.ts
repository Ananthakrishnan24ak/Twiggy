import crypto from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  cartItems,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  type OrderStatus,
} from "../db/schema.js";
import type { PublicUser } from "../lib/auth.js";
import { AppError } from "../lib/errors.js";
import {
  checkDishSafety,
  HIGH_VALUE_ORDER_THRESHOLD,
} from "../lib/guardrails.js";
import { viewCart, type CartView } from "./cart.service.js";

const CONFIRMATION_TTL_MINUTES = 5;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function generateOrderId(): string {
  return `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

// Deterministic fingerprint of the exact cart state at preview time.
function computeCartHash(user: PublicUser, cart: CartView): string {
  const payload = JSON.stringify({
    userId: user.id,
    restaurantId: cart.restaurant?.id ?? null,
    deliveryAddress: user.address,
    subtotal: cart.subtotal,
    items: cart.items.map((i) => ({
      dishId: i.dishId,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
    })),
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function assertCartReadyForOrder(user: PublicUser, cart: CartView): void {
  if (!cart.restaurant || cart.items.length === 0) {
    throw new AppError(
      409,
      "EMPTY_CART",
      "Your cart is empty. Add items before previewing or placing an order."
    );
  }

  if (!cart.restaurant.isOpen) {
    throw new AppError(
      409,
      "RESTAURANT_CLOSED",
      `${cart.restaurant.name} (${cart.restaurant.id}) is currently closed and cannot take orders.`
    );
  }

  // Defense in depth: re-verify diet & allergens even at preview/checkout time.
  for (const item of cart.items) {
    const safety = checkDishSafety(
      { diet: user.diet, allergens: user.allergens },
      {
        vegType: item.vegType as "veg" | "egg" | "nonveg",
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
      }
    );

    if (safety.allergenConflicts.length > 0) {
      throw new AppError(
        409,
        "ALLERGEN_VIOLATION",
        `Cannot order "${item.name}" (${item.dishId}): contains allergen(s) ${safety.allergenConflicts.join(", ")}.`,
        {
          dishId: item.dishId,
          matchedAllergens: safety.allergenConflicts,
        }
      );
    }

    if (!safety.dietOk) {
      throw new AppError(
        409,
        "DIET_VIOLATION",
        `Cannot order "${item.name}" (${item.dishId}): does not match your "${user.diet}" diet.`,
        { dishId: item.dishId, userDiet: user.diet }
      );
    }
  }
}

// Elapsed-time status simulator (survives restarts — no brittle background timers!).
export function computeSimulatedStatus(
  storedStatus: OrderStatus,
  createdAt: Date
): OrderStatus {
  if (storedStatus === "CANCELLED") return "CANCELLED";

  const elapsedSeconds = (Date.now() - createdAt.getTime()) / 1000;
  if (elapsedSeconds < 15) return "PLACED";
  if (elapsedSeconds < 40) return "ACCEPTED";
  if (elapsedSeconds < 75) return "PREPARING";
  if (elapsedSeconds < 120) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

export async function previewOrder(user: PublicUser) {
  const cart = await viewCart(user);
  assertCartReadyForOrder(user, cart);

  const cartHash = computeCartHash(user, cart);
  const expiresAt = new Date(
    Date.now() + CONFIRMATION_TTL_MINUTES * 60 * 1000
  );
  const requiresHighValueConfirm = cart.subtotal > HIGH_VALUE_ORDER_THRESHOLD;

  const [confirmation] = await db
    .insert(orderConfirmations)
    .values({
      userId: user.id,
      restaurantId: cart.restaurant!.id,
      cartHash,
      totalAmount: cart.subtotal,
      etaMinutes: cart.etaMinutes ?? 30,
      requiresHighValueConfirm,
      expiresAt,
    })
    .returning();

  const warnings: string[] = [];
  if (cart.subtotal > user.budget) {
    warnings.push(
      `Total ₹${cart.subtotal} exceeds your default budget of ₹${user.budget}.`
    );
  }
  if (requiresHighValueConfirm) {
    warnings.push(
      `High-value order: total ₹${cart.subtotal} is above ₹${HIGH_VALUE_ORDER_THRESHOLD}. Explicit second confirmation (confirmHighValue: true) is required to place this order.`
    );
  }

  return {
    confirmationId: confirmation.id,
    expiresAt: confirmation.expiresAt.toISOString(),
    restaurant: cart.restaurant,
    deliveryAddress: user.address,
    items: cart.items,
    itemCount: cart.itemCount,
    totalAmount: cart.subtotal,
    etaMinutes: confirmation.etaMinutes,
    exceedsUserBudget: cart.subtotal > user.budget,
    requiresHighValueConfirm,
    warnings,
  };
}

export async function placeOrder(
  user: PublicUser,
  confirmationId: string,
  confirmHighValue = false
) {
  const trimmedId = confirmationId.trim();
  if (!UUID_REGEX.test(trimmedId)) {
    throw new AppError(
      400,
      "INVALID_CONFIRMATION_ID",
      "Invalid confirmationId format. Call preview_order first to get a valid confirmation id."
    );
  }

  // Re-load and re-verify cart right before opening the transaction.
  const cart = await viewCart(user);

  const createdOrder = await db.transaction(async (tx) => {
    const [ticket] = await tx
      .select()
      .from(orderConfirmations)
      .where(
        and(
          eq(orderConfirmations.id, trimmedId),
          eq(orderConfirmations.userId, user.id)
        )
      )
      .limit(1);

    if (!ticket) {
      throw new AppError(
        404,
        "CONFIRMATION_NOT_FOUND",
        "No matching confirmation id found for your account. Call preview_order first."
      );
    }

    if (ticket.usedAt !== null) {
      throw new AppError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "This confirmation id has already been used. Call preview_order to create a new one."
      );
    }

    if (ticket.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        409,
        "CONFIRMATION_EXPIRED",
        "This confirmation id has expired. Call preview_order again to refresh your order summary."
      );
    }

    assertCartReadyForOrder(user, cart);

    const currentCartHash = computeCartHash(user, cart);
    if (currentCartHash !== ticket.cartHash) {
      throw new AppError(
        409,
        "CART_CHANGED_SINCE_PREVIEW",
        "Your cart or delivery address changed after preview_order. Call preview_order again before placing the order."
      );
    }

    if (ticket.requiresHighValueConfirm && !confirmHighValue) {
      throw new AppError(
        409,
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `This order totals ₹${ticket.totalAmount}, which is above ₹${HIGH_VALUE_ORDER_THRESHOLD}. Ask the user for explicit confirmation and retry with confirmHighValue: true.`,
        {
          totalAmount: ticket.totalAmount,
          threshold: HIGH_VALUE_ORDER_THRESHOLD,
        }
      );
    }

    // Atomically mark confirmation ticket as used (prevents double-submit race conditions).
    const usedRows = await tx
      .update(orderConfirmations)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(orderConfirmations.id, ticket.id),
          isNull(orderConfirmations.usedAt)
        )
      )
      .returning();

    if (usedRows.length === 0) {
      throw new AppError(
        409,
        "CONFIRMATION_ALREADY_USED",
        "This confirmation id has already been used."
      );
    }

    const orderId = generateOrderId();
    const [newOrder] = await tx
      .insert(orders)
      .values({
        id: orderId,
        userId: user.id,
        restaurantId: cart.restaurant!.id,
        status: "PLACED",
        totalAmount: cart.subtotal,
        etaMinutes: ticket.etaMinutes,
        deliveryAddress: user.address,
      })
      .returning();

    await tx.insert(orderItems).values(
      cart.items.map((item) => ({
        orderId: newOrder.id,
        dishId: item.dishId,
        dishName: item.name,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
      }))
    );

    // Clear the user's cart atomically inside the same transaction.
    await tx.delete(cartItems).where(eq(cartItems.userId, user.id));

    return newOrder;
  });

  return trackOrder(user, createdOrder.id);
}

async function syncOrderStatusIfChanged(
  orderRow: typeof orders.$inferSelect
): Promise<OrderStatus> {
  const simulated = computeSimulatedStatus(orderRow.status, orderRow.createdAt);
  if (simulated !== orderRow.status) {
    await db
      .update(orders)
      .set({ status: simulated })
      .where(eq(orders.id, orderRow.id));
  }
  return simulated;
}

export async function listOrders(user: PublicUser) {
  const rows = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.createdAt));

  const results = [];
  for (const row of rows) {
    const status = await syncOrderStatusIfChanged(row.order);
    const items = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, row.order.id));

    results.push({
      id: row.order.id,
      restaurantId: row.order.restaurantId,
      restaurantName: row.restaurantName,
      status,
      totalAmount: row.order.totalAmount,
      etaMinutes: row.order.etaMinutes,
      deliveryAddress: row.order.deliveryAddress,
      createdAt: row.order.createdAt.toISOString(),
      cancelledAt: row.order.cancelledAt?.toISOString() ?? null,
      items: items.map((i) => ({
        dishId: i.dishId,
        name: i.dishName,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        lineTotal: i.unitPrice * i.quantity,
      })),
    });
  }

  return { count: results.length, orders: results };
}

export async function trackOrder(user: PublicUser, orderId: string) {
  const [row] = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(
      and(eq(orders.id, orderId.trim()), eq(orders.userId, user.id))
    )
    .limit(1);

  if (!row) {
    throw new AppError(
      404,
      "ORDER_NOT_FOUND",
      `Order "${orderId}" was not found for your account.`
    );
  }

  const status = await syncOrderStatusIfChanged(row.order);
  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, row.order.id));

  const elapsedSeconds = Math.max(
    0,
    Math.floor((Date.now() - row.order.createdAt.getTime()) / 1000)
  );

  return {
    id: row.order.id,
    restaurantId: row.order.restaurantId,
    restaurantName: row.restaurantName,
    status,
    elapsedSeconds,
    totalAmount: row.order.totalAmount,
    etaMinutes: row.order.etaMinutes,
    deliveryAddress: row.order.deliveryAddress,
    canCancel: status === "PLACED" || status === "ACCEPTED",
    createdAt: row.order.createdAt.toISOString(),
    cancelledAt: row.order.cancelledAt?.toISOString() ?? null,
    items: items.map((i) => ({
      dishId: i.dishId,
      name: i.dishName,
      unitPrice: i.unitPrice,
      quantity: i.quantity,
      lineTotal: i.unitPrice * i.quantity,
    })),
  };
}

export async function cancelOrder(user: PublicUser, orderId: string) {
  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, user.id)))
    .limit(1);

  if (!row) {
    throw new AppError(
      404,
      "ORDER_NOT_FOUND",
      `Order "${orderId}" was not found for your account.`
    );
  }

  const currentStatus = await syncOrderStatusIfChanged(row);

  if (currentStatus === "CANCELLED") {
    throw new AppError(
      409,
      "ALREADY_CANCELLED",
      `Order "${row.id}" is already cancelled.`
    );
  }

  if (currentStatus !== "PLACED" && currentStatus !== "ACCEPTED") {
    throw new AppError(
      409,
      "CANNOT_CANCEL_ORDER",
      `Order "${row.id}" cannot be cancelled because it is already "${currentStatus}".`
    );
  }

  await db
    .update(orders)
    .set({ status: "CANCELLED", cancelledAt: new Date() })
    .where(eq(orders.id, row.id));

  return trackOrder(user, row.id);
}
