import React, { useEffect, useState } from "react";
import { APIProvider } from "@vis.gl/react-google-maps";
import { MapPin } from "lucide-react";
import { api, ApiError, streamOrderUpdates } from "../api";
import type { OrderRecord, OrderStatus } from "../types";
import { OrderDeliveryMap } from "./OrderDeliveryMap";

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? "").trim();

interface OrdersViewProps {
  token: string;
  latestOrder: OrderRecord | null;
}

const LIFECYCLE_STEPS: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

function formatStatus(status: OrderStatus): string {
  switch (status) {
    case "OUT_FOR_DELIVERY":
      return "Out for delivery";
    case "PLACED":
      return "Placed";
    case "ACCEPTED":
      return "Accepted";
    case "PREPARING":
      return "Preparing";
    case "DELIVERED":
      return "Delivered";
    case "CANCELLED":
      return "Cancelled";
  }
}

export function OrdersView({ token, latestOrder }: OrdersViewProps) {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [expandedMapIds, setExpandedMapIds] = useState<Record<string, boolean>>(
    {}
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listOrders(token)
      .then((res) => {
        if (!active) return;
        setOrders(res.orders);
        // Auto-expand the map for the most recent active order only (conserves quota).
        const firstActive = res.orders.find(
          (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
        );
        if (firstActive) {
          setExpandedMapIds((prev) =>
            prev[firstActive.id] === undefined
              ? { ...prev, [firstActive.id]: true }
              : prev
          );
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Could not load orders."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, latestOrder?.id, latestOrder?.status]);

  // Subscribe to SSE live status & rider position updates for active orders.
  useEffect(() => {
    const activeOrders = orders.filter(
      (o) => o.status !== "DELIVERED" && o.status !== "CANCELLED"
    );
    if (activeOrders.length === 0) return;

    const controllers = activeOrders.map((order) => {
      const controller = new AbortController();
      void streamOrderUpdates(
        token,
        order.id,
        (updated) => {
          setOrders((prev) =>
            prev.map((o) => (o.id === updated.id ? updated : o))
          );
        },
        controller.signal
      );
      return controller;
    });

    return () => {
      for (const c of controllers) c.abort();
    };
    // Re-subscribe when the set of active order IDs changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    orders
      .filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED")
      .map((o) => o.id)
      .join(","),
  ]);

  async function handleCancel(orderId: string) {
    setCancellingId(orderId);
    setError(null);
    try {
      const updated = await api.cancelOrder(token, orderId);
      setOrders((prev) =>
        prev.map((o) => (o.id === updated.id ? updated : o))
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not cancel order."
      );
    } finally {
      setCancellingId(null);
    }
  }

  function toggleMap(orderId: string) {
    setExpandedMapIds((prev) => ({
      ...prev,
      [orderId]: !prev[orderId],
    }));
  }

  const content = (
    <section className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#1A1A18]">
          Orders
        </h1>
        <p className="mt-1 text-sm text-[#5C5C57]">
          Live status updates and delivery route tracking stream automatically
          as your order moves from kitchen to doorstep.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-[#5C5C57]">
          Loading order history…
        </p>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-[#1A1A18]/10 bg-[#FFFFFF] p-12 text-center">
          <p className="text-sm font-medium text-[#1A1A18]">No orders yet</p>
          <p className="mt-1 text-xs text-[#5C5C57]">
            Ask Genie or explore restaurants to place your first order.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const activeIndex = LIFECYCLE_STEPS.indexOf(order.status);
            const canCancel =
              order.status === "PLACED" || order.status === "ACCEPTED";
            const mapOpen = Boolean(expandedMapIds[order.id]);
            const displayEta =
              order.tracking && order.status === "OUT_FOR_DELIVERY"
                ? order.tracking.adjustedEtaMinutes
                : order.etaMinutes;

            return (
              <article
                key={order.id}
                className="rounded-xl border border-[#1A1A18]/10 bg-[#FFFFFF] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-2.5">
                      <h2 className="text-base font-semibold text-[#1A1A18]">
                        {order.restaurantName}
                      </h2>
                      <span className="font-mono text-xs text-[#73736D]">
                        {order.id}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#5C5C57] tabular-nums">
                      {formatStatus(order.status)}
                      {order.status !== "DELIVERED" &&
                        order.status !== "CANCELLED" &&
                        ` · ETA ${displayEta} min`}
                      {order.tracking?.trafficLevel === "HEAVY" &&
                        " (heavy traffic)"}
                      {order.tracking?.trafficLevel === "MODERATE" &&
                        " (moderate traffic)"}
                      {" · "}
                      {order.deliveryAddress}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-base font-semibold text-[#1A1A18] tabular-nums">
                      ₹{order.totalAmount}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleMap(order.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1A1A18]/15 px-3 py-1.5 text-xs font-medium text-[#1A1A18] hover:border-[#C2410C]/50 hover:text-[#C2410C] transition-colors"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      {mapOpen ? "Hide map" : "Track on map"}
                    </button>
                    {canCancel && (
                      <button
                        type="button"
                        disabled={cancellingId === order.id}
                        onClick={() => void handleCancel(order.id)}
                        className="rounded-lg border border-[#1A1A18]/15 px-3 py-1.5 text-xs font-medium text-[#1A1A18] hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 transition-colors"
                      >
                        {cancellingId === order.id ? "Cancelling…" : "Cancel"}
                      </button>
                    )}
                  </div>
                </div>

                {order.status !== "CANCELLED" && (
                  <div className="mt-4 grid grid-cols-5 gap-2">
                    {LIFECYCLE_STEPS.map((step, idx) => {
                      const reached = idx <= activeIndex;
                      return (
                        <div key={step} className="space-y-1.5">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              reached ? "bg-[#C2410C]" : "bg-[#E8E6DF]"
                            }`}
                          />
                          <p
                            className={`text-[11px] leading-tight ${
                              reached
                                ? "font-medium text-[#1A1A18]"
                                : "text-[#73736D]"
                            }`}
                          >
                            {formatStatus(step)}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {mapOpen && (
                  <OrderDeliveryMap
                    order={order}
                    apiKeyAvailable={Boolean(MAPS_API_KEY)}
                  />
                )}

                <ul className="mt-4 divide-y divide-[#1A1A18]/6 border-t border-[#1A1A18]/8 pt-3 text-xs text-[#5C5C57]">
                  {order.items.map((item) => (
                    <li
                      key={`${order.id}-${item.dishId}`}
                      className="flex justify-between py-1.5"
                    >
                      <span>
                        {item.quantity} × {item.name}
                      </span>
                      <span className="font-mono tabular-nums text-[#1A1A18]">
                        ₹{item.lineTotal}
                      </span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );

  if (!MAPS_API_KEY) {
    return content;
  }

  return (
    <APIProvider apiKey={MAPS_API_KEY} language="en" region="IN">
      {content}
    </APIProvider>
  );
}
