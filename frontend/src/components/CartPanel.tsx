import React, { useState } from "react";
import { CreditCard, Minus, Plus, Smartphone, Trash2, Wallet } from "lucide-react";
import { api, ApiError } from "../api";
import {
  formatRupees,
  validateCardInputs,
  validateUpiHandle,
} from "../payment";
import type {
  CartView,
  OrderPreview,
  OrderRecord,
  PaymentMethod,
  UserProfile,
  WalletSummary,
} from "../types";
import { CardFields, UpiFields } from "./PaymentSourceFields";

interface CartPanelProps {
  token: string;
  user: UserProfile;
  cart: CartView | null;
  walletBalance: number;
  onCartChange: (cart: CartView) => void;
  onWalletChange: (summary: WalletSummary) => void;
  onOpenWallet: () => void;
  onOrderPlaced: (order: OrderRecord) => void;
}

export function CartPanel({
  token,
  user,
  cart,
  walletBalance,
  onCartChange,
  onWalletChange,
  onOpenWallet,
  onOrderPlaced,
}: CartPanelProps) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("WALLET");
  const [upiId, setUpiId] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [showQuickTopUp, setShowQuickTopUp] = useState(false);
  const [topUpMethod, setTopUpMethod] = useState<"UPI" | "CARD">("UPI");
  const [topUpAmount, setTopUpAmount] = useState("500");
  const [topUpUpi, setTopUpUpi] = useState("");
  const [topUpCardNumber, setTopUpCardNumber] = useState("");
  const [topUpExpiry, setTopUpExpiry] = useState("");
  const [topUpCvv, setTopUpCvv] = useState("");
  const [toppingUp, setToppingUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function mutate(fn: () => Promise<CartView>) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const updated = await fn();
      onCartChange(updated);
      setPreview(null);
      setHighValueChecked(false);
      setShowQuickTopUp(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update cart.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const data = await api.previewOrder(token);
      setPreview(data);
      setHighValueChecked(false);
      setShowQuickTopUp(false);
      setPaymentMethod(walletBalance >= data.totalAmount ? "WALLET" : "UPI");
      if (walletBalance < data.totalAmount) {
        const suggested = Math.max(100, Math.ceil((data.totalAmount - walletBalance) / 50) * 50);
        setTopUpAmount(String(suggested));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not preview order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickTopUp() {
    setError(null);
    setNotice(null);
    const amt = Math.round(Number(topUpAmount));
    if (!Number.isFinite(amt) || amt < 100 || amt > 50000) {
      setError("Top-up amount must be between ₹100 and ₹50,000.");
      return;
    }

    let payload: Parameters<typeof api.topUpWallet>[1];
    if (topUpMethod === "UPI") {
      const err = validateUpiHandle(topUpUpi);
      if (err) {
        setError(err);
        return;
      }
      payload = {
        amount: amt,
        method: "UPI",
        upiId: topUpUpi.trim().toLowerCase(),
      };
    } else {
      const cardRes = validateCardInputs(
        topUpCardNumber,
        topUpExpiry,
        topUpCvv
      );
      if ("error" in cardRes) {
        setError(cardRes.error);
        return;
      }
      payload = {
        amount: amt,
        method: "CARD",
        cardLast4: cardRes.cardLast4,
        cardBrand: cardRes.cardBrand,
      };
    }

    setToppingUp(true);
    try {
      const res = await api.topUpWallet(token, payload);
      onWalletChange({ balance: res.balance, transactions: res.transactions });
      setShowQuickTopUp(false);
      setNotice(`Added ${formatRupees(amt)} to your Twiggy Wallet.`);
      setTopUpCardNumber("");
      setTopUpExpiry("");
      setTopUpCvv("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add money.");
    } finally {
      setToppingUp(false);
    }
  }

  async function handlePlaceOrder() {
    if (!preview) return;
    setError(null);
    setNotice(null);

    let paymentPayload: Parameters<typeof api.placeOrder>[3];
    if (paymentMethod === "WALLET") {
      if (walletBalance < preview.totalAmount) {
        setError(
          `Your wallet is short by ${formatRupees(preview.totalAmount - walletBalance)}. Add money or pick UPI / Card.`
        );
        return;
      }
      paymentPayload = { method: "WALLET" };
    } else if (paymentMethod === "UPI") {
      const upiError = validateUpiHandle(upiId);
      if (upiError) {
        setError(upiError);
        return;
      }
      paymentPayload = { method: "UPI", upiId: upiId.trim().toLowerCase() };
    } else {
      const cardResult = validateCardInputs(cardNumber, expiry, cvv);
      if ("error" in cardResult) {
        setError(cardResult.error);
        return;
      }
      paymentPayload = {
        method: "CARD",
        cardLast4: cardResult.cardLast4,
        cardBrand: cardResult.cardBrand,
      };
    }

    setBusy(true);
    try {
      const order = await api.placeOrder(
        token,
        preview.confirmationId,
        preview.requiresHighValueConfirm ? highValueChecked : false,
        paymentPayload
      );
      setPreview(null);
      setHighValueChecked(false);
      setShowQuickTopUp(false);
      setCardNumber("");
      setExpiry("");
      setCvv("");
      onOrderPlaced(order);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not place order.");
    } finally {
      setBusy(false);
    }
  }

  const items = cart?.items ?? [];
  const walletShortfall = preview
    ? Math.max(0, preview.totalAmount - walletBalance)
    : 0;
  const walletInsufficient =
    paymentMethod === "WALLET" && Boolean(preview) && walletShortfall > 0;

  const payButtonLabel = preview
    ? paymentMethod === "WALLET"
      ? `Pay ${formatRupees(preview.totalAmount)} with Wallet`
      : paymentMethod === "UPI"
        ? `Pay ${formatRupees(preview.totalAmount)} via UPI`
        : `Pay ${formatRupees(preview.totalAmount)} with Card`
    : "";

  return (
    <aside className="flex h-full flex-col rounded-xl border border-ink/10 bg-surface">
      <div className="flex items-center justify-between border-b border-ink/10 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Your cart</h2>
          <p className="text-xs text-muted tabular-nums">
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
            className="text-xs font-medium text-muted hover:text-red-700 dark:hover:text-red-300 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4">
        {error && (
          <div
            role="alert"
            className="mb-3 rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs text-red-800 dark:text-red-200"
          >
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-3 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
            {notice}
          </div>
        )}

        {items.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-ink">Cart is empty</p>
            <p className="mt-1 text-xs text-muted">
              Profile guardrails active: {user.diet}
              {user.allergens.length > 0
                ? ` · no ${user.allergens.join(", ")}`
                : ""}
              .
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-ink/8">
            {items.map((item) => (
              <li key={item.dishId} className="py-3 first:pt-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {item.name}
                    </p>
                    <p className="mt-0.5 text-xs text-muted tabular-nums">
                      {item.vegType}
                      {item.jainFriendly ? " · Jain" : ""} · spice{" "}
                      {item.spiceLevel}/5 · ₹{item.unitPrice}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-medium text-ink tabular-nums">
                    ₹{item.lineTotal}
                  </span>
                </div>

                <div className="mt-2.5 flex items-center justify-between">
                  <div className="inline-flex items-center rounded-lg border border-ink/15 bg-canvas">
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Decrease quantity of ${item.name}`}
                      onClick={() =>
                        void mutate(() =>
                          api.updateCartItem(token, item.dishId, item.quantity - 1)
                        )
                      }
                      className="p-1.5 text-muted hover:text-ink disabled:opacity-40"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-7 text-center font-mono text-xs font-medium text-ink tabular-nums">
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
                      className="p-1.5 text-muted hover:text-ink disabled:opacity-40"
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
                    className="rounded p-1 text-subtle hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-300 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {preview && (
          <div className="mt-4 space-y-3 border-t border-ink/10 pt-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs font-semibold text-ink">
                <span>Order preview ready</span>
                <span className="font-mono font-normal text-muted tabular-nums">
                  ETA {preview.etaMinutes} min
                </span>
              </div>
              <p className="text-xs text-muted">
                Deliver to: {preview.deliveryAddress}
              </p>
            </div>

            {preview.warnings.map((w) => (
              <p
                key={w}
                className="rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1.5 text-xs text-amber-900 dark:text-amber-100"
              >
                {w}
              </p>
            ))}

            {/* Payment method picker */}
            <div className="space-y-2.5 border-t border-ink/10 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">
                  Payment method
                </span>
                <span className="text-[11px] text-subtle">
                  Simulated checkout
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-subtle p-1">
                {(
                  [
                    ["WALLET", "Wallet", Wallet],
                    ["UPI", "UPI", Smartphone],
                    ["CARD", "Card", CreditCard],
                  ] as const
                ).map(([id, label, Icon]) => {
                  const active = paymentMethod === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={busy || toppingUp}
                      onClick={() => {
                        setPaymentMethod(id);
                        setError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        active
                          ? "bg-surface text-ink shadow-xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-lg bg-canvas p-3">
                {paymentMethod === "WALLET" && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-medium text-ink">
                          Twiggy Wallet
                        </p>
                        <p className="font-mono text-xs text-muted tabular-nums">
                          {formatRupees(walletBalance)} available
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowQuickTopUp((v) => !v);
                          if (!showQuickTopUp && walletShortfall > 0) {
                            setTopUpAmount(
                              String(
                                Math.max(
                                  100,
                                  Math.ceil(walletShortfall / 50) * 50
                                )
                              )
                            );
                          }
                        }}
                        className="text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
                      >
                        {showQuickTopUp ? "Close" : "+ Add money"}
                      </button>
                    </div>

                    {walletShortfall === 0 ? (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {formatRupees(walletBalance - preview.totalAmount)}{" "}
                        remaining after this order.
                      </p>
                    ) : (
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 tabular-nums">
                        Short by {formatRupees(walletShortfall)}. Top up below
                        or switch to UPI / Card.
                      </p>
                    )}

                    {showQuickTopUp && (
                      <div className="space-y-2 border-t border-ink/10 pt-2.5">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={100}
                            max={50000}
                            disabled={toppingUp}
                            value={topUpAmount}
                            onChange={(e) => setTopUpAmount(e.target.value)}
                            className="w-24 rounded-lg border border-ink/15 bg-surface px-2.5 py-1.5 font-mono text-xs text-ink tabular-nums focus:border-accent focus:outline-none"
                            aria-label="Wallet top-up amount"
                          />
                          <div className="flex flex-1 gap-1 rounded-md bg-surface-subtle p-0.5">
                            {(["UPI", "CARD"] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setTopUpMethod(m)}
                                className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                                  topUpMethod === m
                                    ? "bg-surface text-ink shadow-xs"
                                    : "text-muted hover:text-ink"
                                }`}
                              >
                                {m === "UPI" ? "UPI" : "Card"}
                              </button>
                            ))}
                          </div>
                        </div>

                        {topUpMethod === "UPI" ? (
                          <UpiFields
                            upiId={topUpUpi}
                            onChange={setTopUpUpi}
                            disabled={toppingUp}
                            compact
                          />
                        ) : (
                          <CardFields
                            cardNumber={topUpCardNumber}
                            expiry={topUpExpiry}
                            cvv={topUpCvv}
                            disabled={toppingUp}
                            compact
                            onCardNumberChange={setTopUpCardNumber}
                            onExpiryChange={setTopUpExpiry}
                            onCvvChange={setTopUpCvv}
                          />
                        )}

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={onOpenWallet}
                            className="text-[11px] text-muted hover:text-ink underline"
                          >
                            Open full wallet
                          </button>
                          <button
                            type="button"
                            disabled={toppingUp}
                            onClick={() => void handleQuickTopUp()}
                            className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-canvas hover:bg-ink-hover disabled:opacity-50 transition-colors"
                          >
                            {toppingUp
                              ? "Adding…"
                              : `Add ${formatRupees(Number(topUpAmount) || 0)}`}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {paymentMethod === "UPI" && (
                  <UpiFields
                    upiId={upiId}
                    onChange={setUpiId}
                    disabled={busy}
                    compact
                  />
                )}

                {paymentMethod === "CARD" && (
                  <CardFields
                    cardNumber={cardNumber}
                    expiry={expiry}
                    cvv={cvv}
                    disabled={busy}
                    compact
                    onCardNumberChange={setCardNumber}
                    onExpiryChange={setExpiry}
                    onCvvChange={setCvv}
                  />
                )}
              </div>
            </div>

            {preview.requiresHighValueConfirm && (
              <label className="flex items-start gap-2 pt-0.5 text-xs text-ink">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                  className="mt-0.5 accent-accent"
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
        <div className="space-y-3 border-t border-ink/10 px-5 py-4">
          <div className="space-y-1 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted">Subtotal</span>
              <span className="font-mono font-semibold text-ink tabular-nums">
                ₹{cart.subtotal}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Wallet balance</span>
              <button
                type="button"
                onClick={onOpenWallet}
                className="font-mono text-ink hover:text-accent tabular-nums transition-colors"
              >
                {formatRupees(walletBalance)}
              </button>
            </div>
            {cart.exceedsUserBudget && (
              <p className="text-xs text-amber-800 dark:text-amber-300">
                Over your default ₹{user.budget} budget.
              </p>
            )}
          </div>

          {!preview ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePreview()}
              className="w-full rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-canvas hover:bg-ink-hover disabled:opacity-50 transition-colors"
            >
              {busy ? "Preparing preview…" : "Proceed to checkout"}
            </button>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setShowQuickTopUp(false);
                }}
                className="rounded-lg border border-ink/15 px-3 py-2.5 text-xs font-medium text-ink hover:bg-surface-subtle whitespace-nowrap"
              >
                Back
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  toppingUp ||
                  walletInsufficient ||
                  (preview.requiresHighValueConfirm && !highValueChecked)
                }
                onClick={() => void handlePlaceOrder()}
                className="flex-1 rounded-lg bg-accent px-3 py-2.5 text-xs sm:text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap transition-colors"
              >
                {busy ? "Processing…" : payButtonLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
