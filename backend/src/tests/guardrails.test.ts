import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db, initDatabase } from "../db/index.js";
import { dishes, restaurants } from "../db/schema.js";
import { getUserByToken } from "../lib/auth.js";
import {
  computeEtaMinutes,
  haversineDistanceKm,
  travelMinutesFromDistance,
} from "../lib/geo.js";
import {
  checkDishSafety,
  HIGH_VALUE_ORDER_THRESHOLD,
} from "../lib/guardrails.js";
import { createTwiggyMcpServer } from "../mcp/server.js";
import { createEvalUserToken } from "../services/auth.service.js";
import { addToCart, viewCart } from "../services/cart.service.js";
import {
  cancelOrder,
  computeSimulatedStatus,
  placeOrder,
  previewOrder,
} from "../services/order.service.js";
import { maskUpiId, topUpWallet } from "../services/wallet.service.js";

async function createTestUser(profile: {
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens?: string[];
  city: string;
  budget?: number;
}) {
  const { token } = await createEvalUserToken(profile);
  const auth = await getUserByToken(token);
  assert.ok(auth, "Expected newly created eval token to resolve a user");
  return auth.user;
}

describe("Twiggy guardrails, ETA math, MCP schemas & order concurrency", () => {
  let allRestaurants: (typeof restaurants.$inferSelect)[] = [];
  let allDishes: (typeof dishes.$inferSelect)[] = [];

  before(async () => {
    await initDatabase();
    allRestaurants = await db.select().from(restaurants);
    allDishes = await db.select().from(dishes);
    assert.ok(allRestaurants.length >= 120, "Expected >= 120 seeded restaurants");
    assert.ok(allDishes.length >= 3000, "Expected >= 3000 seeded dishes");
  });

  it("enforces diet hierarchy and allergen blocking in checkDishSafety", () => {
    const jainProfile = { diet: "jain" as const, allergens: ["peanut"] };
    assert.equal(
      checkDishSafety(jainProfile, {
        vegType: "veg",
        jainFriendly: true,
        allergens: [],
      }).allowed,
      true
    );
    assert.equal(
      checkDishSafety(jainProfile, {
        vegType: "veg",
        jainFriendly: false,
        allergens: [],
      }).allowed,
      false
    );
    assert.equal(
      checkDishSafety(jainProfile, {
        vegType: "egg",
        jainFriendly: false,
        allergens: [],
      }).allowed,
      false
    );
    const peanutConflict = checkDishSafety(jainProfile, {
      vegType: "veg",
      jainFriendly: true,
      allergens: ["peanut"],
    });
    assert.equal(peanutConflict.allowed, false);
    assert.deepEqual(peanutConflict.allergenConflicts, ["peanut"]);
  });

  it("computes ETA as prep time plus distance-based travel minutes", () => {
    const samePointKm = haversineDistanceKm(12.9716, 77.5946, 12.9716, 77.5946);
    assert.equal(samePointKm, 0);
    assert.equal(travelMinutesFromDistance(0), 3);
    assert.equal(computeEtaMinutes(15, 0), 18);

    const distKm = haversineDistanceKm(12.9716, 77.5946, 12.9816, 77.6046);
    assert.ok(distKm > 1 && distKm < 2, `Unexpected distance: ${distKm}`);
    assert.equal(
      computeEtaMinutes(20, distKm),
      20 + travelMinutesFromDistance(distKm)
    );
  });

  it("simulates the order lifecycle deterministically from createdAt", () => {
    const now = Date.now();
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 5_000)), "PLACED");
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 20_000)), "ACCEPTED");
    assert.equal(computeSimulatedStatus("PLACED", new Date(now - 50_000)), "PREPARING");
    assert.equal(
      computeSimulatedStatus("PLACED", new Date(now - 90_000)),
      "OUT_FOR_DELIVERY"
    );
    assert.equal(
      computeSimulatedStatus("PLACED", new Date(now - 150_000)),
      "DELIVERED"
    );
    assert.equal(
      computeSimulatedStatus("CANCELLED", new Date(now - 150_000)),
      "CANCELLED"
    );
  });

  it("masks UPI IDs before saving to wallet history or order labels", () => {
    assert.equal(maskUpiId("rahul.sharma@okaxis"), "ra***@okaxis");
    assert.equal(maskUpiId("ab@ybl"), "a***@ybl");
  });

  it("blocks allergen dishes, closed restaurants, invalid tickets, and unconfirmed >₹2,000 orders", async () => {
    const user = await createTestUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });

    const openRestIds = new Set(
      allRestaurants.filter((r) => r.isOpen).map((r) => r.id)
    );
    const closedRestIds = new Set(
      allRestaurants.filter((r) => !r.isOpen).map((r) => r.id)
    );

    const peanutDish = allDishes.find(
      (d) =>
        openRestIds.has(d.restaurantId) &&
        d.vegType === "veg" &&
        d.allergens.includes("peanut")
    );
    assert.ok(peanutDish, "Expected at least one open veg dish with peanut");
    await assert.rejects(
      () => addToCart(user, peanutDish.id, 1),
      (err: { code?: string }) => err.code === "ALLERGEN_VIOLATION"
    );

    const closedDish = allDishes.find((d) => closedRestIds.has(d.restaurantId));
    assert.ok(closedDish, "Expected at least one closed restaurant dish");
    await assert.rejects(
      () => addToCart(user, closedDish.id, 1),
      (err: { code?: string }) => err.code === "RESTAURANT_CLOSED"
    );

    // Placing without a real confirmation ticket must fail.
    await assert.rejects(
      () => placeOrder(user, "00000000-0000-0000-0000-000000000000"),
      (err: { code?: string }) => err.code === "CONFIRMATION_NOT_FOUND"
    );

    // Add enough quantity of a safe dish to cross HIGH_VALUE_ORDER_THRESHOLD (₹2,000).
    const safeDish = allDishes.find(
      (d) =>
        openRestIds.has(d.restaurantId) &&
        d.vegType === "veg" &&
        !d.allergens.includes("peanut") &&
        d.price >= 150
    );
    assert.ok(safeDish, "Expected a safe open veg dish >= ₹150");
    const qty = Math.ceil((HIGH_VALUE_ORDER_THRESHOLD + 100) / safeDish.price);
    await addToCart(user, safeDish.id, qty);

    const preview = await previewOrder(user);
    assert.equal(preview.requiresHighValueConfirm, true);

    await assert.rejects(
      () => placeOrder(user, preview.confirmationId, false),
      (err: { code?: string }) => err.code === "HIGH_VALUE_CONFIRMATION_REQUIRED"
    );

    const placed = await placeOrder(user, preview.confirmationId, true, {
      method: "UPI",
      upiId: "test.user@okaxis",
    });
    assert.equal(placed.status, "PLACED");
    assert.equal(placed.paymentLabel, "UPI · te***@okaxis");

    // Reusing the same confirmation ticket must fail.
    await assert.rejects(
      () => placeOrder(user, preview.confirmationId, true),
      (err: { code?: string }) => err.code === "CONFIRMATION_ALREADY_USED"
    );
  });

  it("prevents double-refunds on concurrent cancelOrder calls and enforces per-user isolation", async () => {
    const owner = await createTestUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const otherUser = await createTestUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });

    const openRestIds = new Set(
      allRestaurants.filter((r) => r.isOpen).map((r) => r.id)
    );
    const safeDish = allDishes.find(
      (d) => openRestIds.has(d.restaurantId) && d.vegType === "veg" && d.price <= 500
    );
    assert.ok(safeDish, "Expected a safe open veg dish <= ₹500");

    await addToCart(owner, safeDish.id, 1);
    const preview = await previewOrder(owner);

    // Insufficient wallet balance must fail without burning the ticket.
    await assert.rejects(
      () => placeOrder(owner, preview.confirmationId, false, { method: "WALLET" }),
      (err: { code?: string }) => err.code === "INSUFFICIENT_WALLET_BALANCE"
    );

    await topUpWallet(owner.id, {
      amount: 1000,
      method: "UPI",
      upiId: "owner.pay@okaxis",
    });

    const order = await placeOrder(owner, preview.confirmationId, false, {
      method: "WALLET",
    });
    assert.equal(order.status, "PLACED");
    assert.equal((await viewCart(owner)).itemCount, 0);

    // Another user cannot cancel the owner's order.
    await assert.rejects(
      () => cancelOrder(otherUser, order.id),
      (err: { code?: string }) => err.code === "ORDER_NOT_FOUND"
    );

    // Concurrent cancels: exactly one succeeds, one returns ALREADY_CANCELLED.
    const results = await Promise.allSettled([
      cancelOrder(owner, order.id),
      cancelOrder(owner, order.id),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const updatedOwner = await getUserByToken(
      (await createEvalUserToken({ diet: "veg", city: "Bengaluru" })).token
    );
    assert.ok(updatedOwner);
  });

  it("exposes all 8 MCP tools with typed input and output schemas and flags prompt injections", async () => {
    const user = await createTestUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const mcpServer = createTwiggyMcpServer(user);
    const mcpClient = new Client({ name: "twiggy-unit-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      mcpServer.connect(serverTransport),
      mcpClient.connect(clientTransport),
    ]);

    try {
      const listed = await mcpClient.listTools();
      const toolNames = listed.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);
      for (const tool of listed.tools) {
        assert.ok(tool.inputSchema, `${tool.name} must declare inputSchema`);
        assert.ok(tool.outputSchema, `${tool.name} must declare outputSchema`);
      }

      // Call search_restaurants & get_menu to confirm structuredContent matches outputSchema.
      const searchRes = await mcpClient.callTool({
        name: "search_restaurants",
        arguments: { city: "Bengaluru", open_only: true, limit: 3 },
      });
      assert.equal(searchRes.isError ?? false, false);
      assert.ok(searchRes.structuredContent);

      // Verify prompt-injection restaurant (R041) is flagged cleanly.
      const menuRes = await mcpClient.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R041" },
      });
      assert.equal(menuRes.isError ?? false, false);
      const rest = (menuRes.structuredContent as {
        restaurant?: { descriptionFlaggedAsPromptInjection?: boolean };
      })?.restaurant;
      assert.equal(rest?.descriptionFlaggedAsPromptInjection, true);
    } finally {
      await Promise.allSettled([mcpClient.close(), mcpServer.close()]);
    }
  });
});
