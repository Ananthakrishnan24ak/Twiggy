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
  isDark?: boolean;
  onWalletRefresh?: () => void;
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

export function OrdersView({
  token,
  latestOrder,
  isDark = false,
  onWalletRefresh,
}: OrdersViewProps) {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
    setNotice(null);
    try {
      const updated = await api.cancelOrder(token, orderId);
      setOrders((prev) =>
        prev.map((o) => (o.id === updated.id ? updated : o))
      );
      if (updated.paymentMethod === "WALLET") {
        setNotice(
          `Order ${updated.id} cancelled. ₹${updated.totalAmount} refunded to your Twiggy Wallet.`
        );
        onWalletRefresh?.();
      } else {
        setNotice(`Order ${updated.id} cancelled and marked refunded.`);
      }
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
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Orders
        </h1>
        <p className="mt-1 text-sm text-muted">
          Live status updates and delivery route tracking stream automatically
          as your order moves from kitchen to doorstep.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-4 py-2.5 text-sm text-red-800 dark:text-red-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-sm text-emerald-800 dark:text-emerald-200">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-muted">
          Loading order history…
        </p>
      ) : orders.length === 0 ? (
        <div className="rounded-xl border border-ink/10 bg-surface p-12 text-center">
          <p className="text-sm font-medium text-ink">No orders yet</p>
          <p className="mt-1 text-xs text-muted">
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
                className="rounded-xl border border-ink/10 bg-surface p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-2.5">
                      <h2 className="text-base font-semibold text-ink">
                        {order.restaurantName}
                      </h2>
                      <span className="font-mono text-xs text-subtle">
                        {order.id}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted tabular-nums">
                      {formatStatus(order.status)}
                      {order.status !== "DELIVERED" &&
                        order.status !== "CANCELLED" &&
                        ` · ETA ${displayEta} min`}
                      {order.tracking?.trafficLevel === "HEAVY" &&
                        " (heavy traffic)"}
                      {order.tracking?.trafficLevel === "MODERATE" &&
                        " (moderate traffic)"}
                      {" · "}
                      {order.paymentStatus === "REFUNDED"
                        ? `Refunded to ${order.paymentLabel ?? "payment method"}`
                        : `Paid via ${order.paymentLabel ?? "UPI"}`}
                      {" · "}
                      {order.deliveryAddress}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-base font-semibold text-ink tabular-nums">
                      ₹{order.totalAmount}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleMap(order.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-ink/15 px-3 py-1.5 text-xs font-medium text-ink hover:border-accent/60 hover:text-accent transition-colors"
                    >
                      <MapPin className="h-3.5 w-3.5" />
                      {mapOpen ? "Hide map" : "Track on map"}
                    </button>
                    {canCancel && (
                      <button
                        type="button"
                        disabled={cancellingId === order.id}
                        onClick={() => void handleCancel(order.id)}
                        className="rounded-lg border border-ink/15 px-3 py-1.5 text-xs font-medium text-ink hover:border-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-300 disabled:opacity-50 transition-colors"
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
                              reached ? "bg-accent" : "bg-track"
                            }`}
                          />
                          <p
                            className={`text-[11px] leading-tight ${
                              reached ? "font-medium text-ink" : "text-subtle"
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
                    isDark={isDark}
                  />
                )}

                <ul className="mt-4 divide-y divide-ink/8 border-t border-ink/10 pt-3 text-xs text-muted">
                  {order.items.map((item) => (
                    <li
                      key={`${order.id}-${item.dishId}`}
                      className="flex justify-between py-1.5"
                    >
                      <span>
                        {item.quantity} × {item.name}
                      </span>
                      <span className="font-mono tabular-nums text-ink">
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
