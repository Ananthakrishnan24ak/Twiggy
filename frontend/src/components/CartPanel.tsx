import React, { useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import type { CartView, OrderPreview, OrderRecord, UserProfile } from "../types";

interface CartPanelProps {
  token: string;
  user: UserProfile;
  cart: CartView | null;
  onCartChange: (cart: CartView) => void;
  onOrderPlaced: (order: OrderRecord) => void;
}

export function CartPanel({
  token,
  user,
  cart,
  onCartChange,
  onOrderPlaced,
}: CartPanelProps) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function mutate(fn: () => Promise<CartView>) {
    setError(null);
    setBusy(true);
    try {
      const updated = await fn();
      onCartChange(updated);
      setPreview(null);
      setHighValueChecked(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update cart.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    setError(null);
    setBusy(true);
    try {
      const data = await api.previewOrder(token);
      setPreview(data);
      setHighValueChecked(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not preview order.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePlaceOrder() {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const order = await api.placeOrder(
        token,
        preview.confirmationId,
        preview.requiresHighValueConfirm ? highValueChecked : false
      );
      setPreview(null);
      setHighValueChecked(false);
      onOrderPlaced(order);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not place order.");
    } finally {
      setBusy(false);
    }
  }

  const items = cart?.items ?? [];

  return (
    <aside className="flex h-full flex-col rounded-xl border border-[#1A1A18]/10 bg-[#FFFFFF]">
      <div className="flex items-center justify-between border-b border-[#1A1A18]/8 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-[#1A1A18]">Your cart</h2>
          <p className="text-xs text-[#5C5C57] tabular-nums">
            {cart?.restaurant
              ? `${cart.restaurant.name} · ${cart.etaMinutes ?? "—"} min ETA`
              : "Add dishes via Genie or Explore"}
          </p>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void mutate(() => api.clearCart(token))}
            className="text-xs font-medium text-[#5C5C57] hover:text-red-700 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {error && (
          <div
            role="alert"
            className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
          >
            {error}
          </div>
        )}

        {items.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-[#1A1A18]">Cart is empty</p>
            <p className="mt-1 text-xs text-[#5C5C57]">
              Profile guardrails active: {user.diet}
              {user.allergens.length > 0
                ? ` · no ${user.allergens.join(", ")}`
                : ""}
              .
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#1A1A18]/8">
            {items.map((item) => (
              <li key={item.dishId} className="py-3 first:pt-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#1A1A18]">
                      {item.name}
                    </p>
                    <p className="mt-0.5 text-xs text-[#5C5C57] tabular-nums">
                      {item.vegType}
                      {item.jainFriendly ? " · Jain" : ""} · spice{" "}
                      {item.spiceLevel}/5 · ₹{item.unitPrice}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-medium text-[#1A1A18] tabular-nums">
                    ₹{item.lineTotal}
                  </span>
                </div>

                <div className="mt-2.5 flex items-center justify-between">
                  <div className="inline-flex items-center rounded-lg border border-[#1A1A18]/12 bg-[#FAFAF8]">
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Decrease quantity of ${item.name}`}
                      onClick={() =>
                        void mutate(() =>
                          api.updateCartItem(token, item.dishId, item.quantity - 1)
                        )
                      }
                      className="p-1.5 text-[#5C5C57] hover:text-[#1A1A18] disabled:opacity-40"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-7 text-center font-mono text-xs font-medium tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Increase quantity of ${item.name}`}
                      onClick={() =>
                        void mutate(() =>
                          api.updateCartItem(token, item.dishId, item.quantity + 1)
                        )
                      }
                      className="p-1.5 text-[#5C5C57] hover:text-[#1A1A18] disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Remove ${item.name}`}
                    onClick={() =>
                      void mutate(() => api.removeCartItem(token, item.dishId))
                    }
                    className="rounded p-1 text-[#73736D] hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {preview && (
          <div className="mt-4 space-y-2 rounded-lg border border-[#1A1A18]/12 bg-[#FAFAF8] p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[#1A1A18]">
              <span>Order preview ready</span>
              <span className="font-mono font-normal text-[#5C5C57] tabular-nums">
                ETA {preview.etaMinutes} min
              </span>
            </div>
            <p className="text-xs text-[#5C5C57]">
              Deliver to: {preview.deliveryAddress}
            </p>
            <p className="font-mono text-[11px] text-[#73736D] break-all">
              Confirmation ID: {preview.confirmationId}
            </p>
            {preview.warnings.map((w) => (
              <p
                key={w}
                className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900"
              >
                {w}
              </p>
            ))}
            {preview.requiresHighValueConfirm && (
              <label className="flex items-start gap-2 pt-1 text-xs text-[#1A1A18]">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                  className="mt-0.5 accent-[#C2410C]"
                />
                <span>
                  I confirm placing this high-value order totaling ₹
                  {preview.totalAmount} (above ₹2,000).
                </span>
              </label>
            )}
          </div>
        )}
      </div>

      {items.length > 0 && cart && (
        <div className="space-y-3 border-t border-[#1A1A18]/8 px-5 py-4">
          <div className="space-y-1 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-[#5C5C57]">Subtotal</span>
              <span className="font-mono font-semibold text-[#1A1A18] tabular-nums">
                ₹{cart.subtotal}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-[#5C5C57]">
              <span>Budget limit</span>
              <span className="font-mono tabular-nums">₹{user.budget}</span>
            </div>
            {cart.exceedsUserBudget && (
              <p className="text-xs text-amber-800">
                Over your default ₹{user.budget} budget.
              </p>
            )}
          </div>

          {!preview ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePreview()}
              className="w-full rounded-lg bg-[#1A1A18] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#33332F] disabled:opacity-50 transition-colors"
            >
              {busy ? "Preparing preview…" : "Preview order"}
            </button>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPreview(null)}
                className="rounded-lg border border-[#1A1A18]/15 px-3 py-2.5 text-xs font-medium text-[#1A1A18] hover:bg-[#F3F2EE]"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  (preview.requiresHighValueConfirm && !highValueChecked)
                }
                onClick={() => void handlePlaceOrder()}
                className="flex-1 rounded-lg bg-[#C2410C] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#9A3412] disabled:opacity-45 transition-colors"
              >
                {busy ? "Placing…" : `Place order · ₹${preview.totalAmount}`}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
