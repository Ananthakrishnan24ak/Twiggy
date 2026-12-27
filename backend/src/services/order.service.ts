import crypto from "node:crypto";
import { and, desc, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  cartItems,
  orderConfirmations,
  orderItems,
  orders,
  restaurants,
  users,
  type OrderStatus,
  type PaymentMethod,
} from "../db/schema.js";
import type { PublicUser } from "../lib/auth.js";
import { resolveCityCenter } from "../lib/cities.js";
import { AppError } from "../lib/errors.js";
import {
  checkDishSafety,
  HIGH_VALUE_ORDER_THRESHOLD,
} from "../lib/guardrails.js";
import {
  addToCart,
  clearCart,
  viewCart,
  type CartView,
} from "./cart.service.js";
import {
  chargeWalletTx,
  formatFundingSource,
  getWalletSummary,
  refundWalletTx,
  validateCardLast4,
  validateUpiId,
} from "./wallet.service.js";

export interface OrderPaymentInput {
  method?: PaymentMethod;
  upiId?: string;
  cardLast4?: string;
  cardBrand?: string;
}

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

export type TrafficLevel = "CLEAR" | "MODERATE" | "HEAVY";

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface OrderTracking {
  progress: number;
  riderLocation: LatLngPoint;
  trafficLevel: TrafficLevel;
  trafficDelayMinutes: number;
  trafficMessage: string;
  adjustedEtaMinutes: number;
  phaseLabel: string;
}

function hashOrderId(orderId: string): number {
  let hash = 0;
  for (let i = 0; i < orderId.length; i += 1) {
    hash = (hash * 31 + orderId.charCodeAt(i)) % 100000;
  }
  return hash;
}

function resolveDeliveryCoords(
  user: PublicUser,
  restaurantCity: string,
  restaurantCoords: LatLngPoint
): LatLngPoint {
  const cityCenter = resolveCityCenter(restaurantCity);
  const rawLat =
    user.city.toLowerCase() === restaurantCity.toLowerCase()
      ? user.lat
      : (cityCenter?.lat ?? restaurantCoords.lat);
  const rawLng =
    user.city.toLowerCase() === restaurantCity.toLowerCase()
      ? user.lng
      : (cityCenter?.lng ?? restaurantCoords.lng);

  // Ensure origin and destination are distinguishable on the map if identical.
  const samePoint =
    Math.abs(rawLat - restaurantCoords.lat) < 0.0008 &&
    Math.abs(rawLng - restaurantCoords.lng) < 0.0008;

  if (samePoint) {
    return {
      lat: Number((restaurantCoords.lat + 0.014).toFixed(6)),
      lng: Number((restaurantCoords.lng + 0.011).toFixed(6)),
    };
  }

  return { lat: Number(rawLat.toFixed(6)), lng: Number(rawLng.toFixed(6)) };
}

function computeOrderTracking(
  orderId: string,
  status: OrderStatus,
  createdAt: Date,
  etaMinutes: number,
  restaurantLocation: LatLngPoint,
  deliveryLocation: LatLngPoint
): OrderTracking {
  const elapsedSeconds = Math.max(0, (Date.now() - createdAt.getTime()) / 1000);

  if (status === "CANCELLED") {
    return {
      progress: 0,
      riderLocation: restaurantLocation,
      trafficLevel: "CLEAR",
      trafficDelayMinutes: 0,
      trafficMessage: "Order was cancelled before dispatch.",
      adjustedEtaMinutes: etaMinutes,
      phaseLabel: "Order cancelled",
    };
  }

  if (status === "DELIVERED") {
    return {
      progress: 1,
      riderLocation: deliveryLocation,
      trafficLevel: "CLEAR",
      trafficDelayMinutes: 0,
      trafficMessage: "Delivered to your address.",
      adjustedEtaMinutes: 0,
      phaseLabel: "Delivered to your doorstep",
    };
  }

  if (status !== "OUT_FOR_DELIVERY") {
    const phaseLabel =
      status === "PLACED"
        ? "Waiting for restaurant confirmation"
        : status === "ACCEPTED"
          ? "Rider assigned near the restaurant"
          : "Preparing your meal · Waiting for pickup";

    return {
      progress: 0,
      riderLocation: restaurantLocation,
      trafficLevel: "CLEAR",
      trafficDelayMinutes: 0,
      trafficMessage: "Rider will depart once the kitchen finishes packing.",
      adjustedEtaMinutes: etaMinutes,
      phaseLabel,
    };
  }

  const rawProgress = Math.min(1, Math.max(0, (elapsedSeconds - 75) / 45));
  const hash = hashOrderId(orderId);
  const moderateStart = 0.16 + (hash % 10) * 0.01;
  const heavyStart = moderateStart + 0.2;
  const heavyEnd = heavyStart + 0.24;

  let trafficLevel: TrafficLevel = "CLEAR";
  let trafficDelayMinutes = 0;
  let trafficMessage = "Roads look clear along the delivery route.";
  let phaseLabel = "On the way to your address";

  if (rawProgress >= heavyStart && rawProgress < heavyEnd) {
    trafficLevel = "HEAVY";
    trafficDelayMinutes = 8;
    trafficMessage =
      "Heavy traffic on the route — delivery partner is slowed down (+8 min).";
    phaseLabel = "In heavy traffic · Rider slowed";
  } else if (rawProgress >= moderateStart && rawProgress < heavyStart) {
    trafficLevel = "MODERATE";
    trafficDelayMinutes = 4;
    trafficMessage =
      "Moderate traffic near the next junction (+4 min estimated delay).";
    phaseLabel = "Moderate traffic ahead";
  }

  const remainingFraction = Math.max(0.05, 1 - rawProgress);
  const adjustedEtaMinutes =
    Math.max(1, Math.round(etaMinutes * remainingFraction * 0.45)) +
    trafficDelayMinutes;

  // Interpolate smoothly along straight baseline; the map snaps to real road polyline points when available.
  const riderLocation: LatLngPoint = {
    lat: Number(
      (
        restaurantLocation.lat +
        (deliveryLocation.lat - restaurantLocation.lat) * rawProgress
      ).toFixed(6)
    ),
    lng: Number(
      (
        restaurantLocation.lng +
        (deliveryLocation.lng - restaurantLocation.lng) * rawProgress
      ).toFixed(6)
    ),
  };

  return {
    progress: Number(rawProgress.toFixed(3)),
    riderLocation,
    trafficLevel,
    trafficDelayMinutes,
    trafficMessage,
    adjustedEtaMinutes,
    phaseLabel,
  };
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
  confirmHighValue = false,
  payment: OrderPaymentInput = {}
) {
  const trimmedId = confirmationId.trim();
  if (!UUID_REGEX.test(trimmedId)) {
    throw new AppError(
      400,
      "INVALID_CONFIRMATION_ID",
      "Invalid confirmationId format. Call preview_order first to get a valid confirmation id."
    );
  }

  const paymentMethod: PaymentMethod = payment.method ?? "UPI";
  let paymentLabel = "UPI";
  if (paymentMethod === "WALLET") {
    paymentLabel = "Twiggy Wallet";
  } else if (paymentMethod === "UPI") {
    const cleanUpi = payment.upiId ? validateUpiId(payment.upiId) : undefined;
    paymentLabel = formatFundingSource({ method: "UPI", upiId: cleanUpi });
  } else if (paymentMethod === "CARD") {
    const cleanLast4 = validateCardLast4(payment.cardLast4);
    paymentLabel = formatFundingSource({
      method: "CARD",
      cardBrand: payment.cardBrand,
      cardLast4: cleanLast4,
    });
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

    // Pre-check wallet balance before consuming the ticket so insufficient funds do not burn it in in-memory mode.
    if (paymentMethod === "WALLET") {
      const [walletRow] = await tx
        .select({ walletBalance: users.walletBalance })
        .from(users)
        .where(eq(users.id, user.id))
        .limit(1);
      const currentBalance = walletRow?.walletBalance ?? 0;
      if (currentBalance < cart.subtotal) {
        const shortfall = cart.subtotal - currentBalance;
        throw new AppError(
          409,
          "INSUFFICIENT_WALLET_BALANCE",
          `Insufficient Twiggy Wallet balance (₹${currentBalance} available, ₹${shortfall} short). Add money to your wallet or pick UPI / Card.`,
          {
            balance: currentBalance,
            required: cart.subtotal,
            shortfall,
          }
        );
      }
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

    if (paymentMethod === "WALLET") {
      await chargeWalletTx(
        tx,
        user.id,
        cart.subtotal,
        orderId,
        cart.restaurant!.name
      );
    }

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
        paymentMethod,
        paymentLabel,
        paymentStatus: "PAID",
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
      .where(and(eq(orders.id, orderRow.id), ne(orders.status, "CANCELLED")));
  }
  return simulated;
}

export async function listOrders(user: PublicUser) {
  const rows = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
      restaurantCity: restaurants.city,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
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

    const restaurantLocation = {
      lat: row.restaurantLat,
      lng: row.restaurantLng,
    };
    const deliveryLocation = resolveDeliveryCoords(
      user,
      row.restaurantCity,
      restaurantLocation
    );
    const tracking = computeOrderTracking(
      row.order.id,
      status,
      row.order.createdAt,
      row.order.etaMinutes,
      restaurantLocation,
      deliveryLocation
    );

    results.push({
      id: row.order.id,
      restaurantId: row.order.restaurantId,
      restaurantName: row.restaurantName,
      status,
      totalAmount: row.order.totalAmount,
      etaMinutes: row.order.etaMinutes,
      deliveryAddress: row.order.deliveryAddress,
      paymentMethod: row.order.paymentMethod ?? "UPI",
      paymentLabel: row.order.paymentLabel ?? "UPI",
      paymentStatus: row.order.paymentStatus ?? "PAID",
      restaurantLocation,
      deliveryLocation,
      tracking,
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
      restaurantCity: restaurants.city,
      restaurantLat: restaurants.lat,
      restaurantLng: restaurants.lng,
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

  const restaurantLocation = {
    lat: row.restaurantLat,
    lng: row.restaurantLng,
  };
  const deliveryLocation = resolveDeliveryCoords(
    user,
    row.restaurantCity,
    restaurantLocation
  );
  const tracking = computeOrderTracking(
    row.order.id,
    status,
    row.order.createdAt,
    row.order.etaMinutes,
    restaurantLocation,
    deliveryLocation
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
    paymentMethod: row.order.paymentMethod ?? "UPI",
    paymentLabel: row.order.paymentLabel ?? "UPI",
    paymentStatus: row.order.paymentStatus ?? "PAID",
    restaurantLocation,
    deliveryLocation,
    tracking,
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
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId.trim()), eq(orders.userId, user.id)))
    .limit(1);

  if (!row) {
    throw new AppError(
      404,
      "ORDER_NOT_FOUND",
      `Order "${orderId}" was not found for your account.`
    );
  }

  const currentStatus = await syncOrderStatusIfChanged(row.order);

  if (currentStatus === "CANCELLED") {
    throw new AppError(
      409,
      "ALREADY_CANCELLED",
      `Order "${row.order.id}" is already cancelled.`
    );
  }

  if (currentStatus !== "PLACED" && currentStatus !== "ACCEPTED") {
    throw new AppError(
      409,
      "CANNOT_CANCEL_ORDER",
      `Order "${row.order.id}" cannot be cancelled because it is already "${currentStatus}".`
    );
  }

  await db.transaction(async (tx) => {
    // Atomic compare-and-swap ensures only one concurrent cancel can transition and trigger a refund.
    const transitioned = await tx
      .update(orders)
      .set({
        status: "CANCELLED",
        paymentStatus: "REFUNDED",
        cancelledAt: new Date(),
      })
      .where(
        and(
          eq(orders.id, row.order.id),
          eq(orders.userId, user.id),
          or(eq(orders.status, "PLACED"), eq(orders.status, "ACCEPTED"))
        )
      )
      .returning();

    if (transitioned.length === 0) {
      throw new AppError(
        409,
        "ALREADY_CANCELLED",
        `Order "${row.order.id}" was already cancelled or can no longer be cancelled.`
      );
    }

    if (transitioned[0].paymentMethod === "WALLET") {
      await refundWalletTx(
        tx,
        user.id,
        transitioned[0].totalAmount,
        transitioned[0].id,
        row.restaurantName
      );
    }
  });

  return trackOrder(user, row.order.id);
}

export async function placeAutopilotOrder(
  user: PublicUser,
  options: {
    dishId: string;
    quantity?: number;
    paymentMethod?: PaymentMethod;
  }
) {
  const quantity = options.quantity ?? 1;
  // Clear any existing cart items from another restaurant so one-tap/autopilot ordering stays seamless.
  await clearCart(user);
  await addToCart(user, options.dishId, quantity);
  const preview = await previewOrder(user);

  if (preview.requiresHighValueConfirm) {
    throw new AppError(
      409,
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Orders above ₹${HIGH_VALUE_ORDER_THRESHOLD} require manual confirmation before placing.`,
      {
        totalAmount: preview.totalAmount,
        threshold: HIGH_VALUE_ORDER_THRESHOLD,
      }
    );
  }

  let method: PaymentMethod = options.paymentMethod ?? "UPI";
  if (!options.paymentMethod) {
    const wallet = await getWalletSummary(user.id);
    method = wallet.balance >= preview.totalAmount ? "WALLET" : "UPI";
  }

  return placeOrder(user, preview.confirmationId, false, { method });
}
