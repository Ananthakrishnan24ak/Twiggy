import React, { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, CreditCard, RotateCcw, Smartphone, Wallet } from "lucide-react";
import { api, ApiError } from "../api";
import {
  formatRupees,
  validateCardInputs,
  validateUpiHandle,
} from "../payment";
import type { WalletSummary, WalletTransaction } from "../types";
import { CardFields, UpiFields } from "./PaymentSourceFields";

const PRESET_AMOUNTS = [250, 500, 1000, 2000] as const;

interface WalletViewProps {
  token: string;
  userName: string;
  wallet: WalletSummary;
  onWalletChange: (summary: WalletSummary) => void;
}

function formatTxnTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function txnIcon(type: WalletTransaction["type"]) {
  if (type === "TOP_UP") return <ArrowDownLeft className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />;
  if (type === "ORDER_REFUND") return <RotateCcw className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />;
  return <ArrowUpRight className="h-4 w-4 text-muted" />;
}

export function WalletView({
  token,
  userName,
  wallet,
  onWalletChange,
}: WalletViewProps) {
  const [amount, setAmount] = useState<string>("500");
  const [method, setMethod] = useState<"UPI" | "CARD">("UPI");
  const [upiId, setUpiId] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvv, setCvv] = useState("");
  const [cardHolder, setCardHolder] = useState(userName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const totalAdded = wallet.transactions
    .filter((t) => t.type === "TOP_UP")
    .reduce((sum, t) => sum + t.amount, 0);
  const totalSpent = wallet.transactions
    .filter((t) => t.type === "ORDER_PAYMENT")
    .reduce((sum, t) => sum + t.amount, 0);
  const totalRefunded = wallet.transactions
    .filter((t) => t.type === "ORDER_REFUND")
    .reduce((sum, t) => sum + t.amount, 0);

  async function handleTopUp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const numericAmount = Math.round(Number(amount));
    if (!Number.isFinite(numericAmount) || numericAmount < 100 || numericAmount > 50000) {
      setError("Enter an amount between ₹100 and ₹50,000.");
      return;
    }

    let payload: Parameters<typeof api.topUpWallet>[1];
    if (method === "UPI") {
      const upiError = validateUpiHandle(upiId);
      if (upiError) {
        setError(upiError);
        return;
      }
      payload = {
        amount: numericAmount,
        method: "UPI",
        upiId: upiId.trim().toLowerCase(),
      };
    } else {
      const cardResult = validateCardInputs(cardNumber, expiry, cvv);
      if ("error" in cardResult) {
        setError(cardResult.error);
        return;
      }
      payload = {
        amount: numericAmount,
        method: "CARD",
        cardLast4: cardResult.cardLast4,
        cardBrand: cardResult.cardBrand,
      };
    }

    setBusy(true);
    try {
      const res = await api.topUpWallet(token, payload);
      onWalletChange({ balance: res.balance, transactions: res.transactions });
      setSuccess(
        `Added ${formatRupees(numericAmount)} to your Twiggy Wallet. New balance: ${formatRupees(res.balance)}.`
      );
      if (method === "CARD") {
        setCardNumber("");
        setExpiry("");
        setCvv("");
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not add money right now."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Twiggy Wallet
        </h1>
        <p className="mt-1 text-sm text-muted">
          Store money in your Twiggy Wallet for instant one-click checkout and
          automatic refunds on cancelled orders.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px] items-start">
        <div className="space-y-6 min-w-0">
          {/* Balance summary */}
          <div className="rounded-xl border border-ink/10 bg-surface p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-muted">
                  Available balance
                </p>
                <p className="mt-1.5 font-mono text-4xl font-semibold tracking-tight text-ink tabular-nums">
                  {formatRupees(wallet.balance)}
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                <Wallet className="h-3.5 w-3.5 text-accent" />
                Ready for instant checkout
              </span>
            </div>

            <div className="mt-6 grid grid-cols-3 gap-4 border-t border-ink/10 pt-5">
              <div>
                <p className="text-xs text-muted">Total added</p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatRupees(totalAdded)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">Orders paid</p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatRupees(totalSpent)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">Refunds</p>
                <p className="mt-1 font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatRupees(totalRefunded)}
                </p>
              </div>
            </div>
          </div>

          {/* Transaction ledger */}
          <div className="rounded-xl border border-ink/10 bg-surface p-6">
            <h2 className="text-base font-semibold text-ink">
              Wallet activity
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Every top-up, meal payment, and cancellation refund appears here.
            </p>

            {wallet.transactions.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm font-medium text-ink">
                  No transactions yet
                </p>
                <p className="mt-1 text-xs text-muted">
                  Add money on the right to start paying with Twiggy Wallet.
                </p>
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-ink/8">
                {wallet.transactions.map((txn) => {
                  const isCredit =
                    txn.type === "TOP_UP" || txn.type === "ORDER_REFUND";
                  return (
                    <li
                      key={txn.id}
                      className="flex items-start justify-between gap-4 py-3.5 first:pt-2 last:pb-0"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5 shrink-0 rounded-lg bg-surface-subtle p-2">
                          {txnIcon(txn.type)}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {txn.description}
                          </p>
                          <p className="mt-0.5 text-xs text-muted tabular-nums">
                            {formatTxnTime(txn.createdAt)}
                            {" · "}
                            {txn.source}
                            {txn.orderId ? ` · ${txn.orderId}` : ""}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p
                          className={`font-mono text-sm font-semibold tabular-nums ${
                            isCredit
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-ink"
                          }`}
                        >
                          {isCredit ? "+" : "−"}
                          {formatRupees(txn.amount)}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-subtle tabular-nums">
                          Bal {formatRupees(txn.balanceAfter)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* Add money card */}
        <form
          onSubmit={handleTopUp}
          className="rounded-xl border border-ink/10 bg-surface p-6 space-y-5"
        >
          <div>
            <h2 className="text-base font-semibold text-ink">Add money</h2>
            <p className="mt-0.5 text-xs text-muted">
              Choose how to load your Twiggy Wallet. No real money is charged.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-xs text-red-800 dark:text-red-200"
            >
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              {success}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-muted">
              Amount (₹)
            </label>
            <input
              type="number"
              min={100}
              max={50000}
              step={1}
              required
              disabled={busy}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-ink/15 bg-canvas px-3.5 py-2.5 font-mono text-lg font-semibold text-ink tabular-nums focus:border-accent focus:outline-none disabled:opacity-50"
            />
            <div className="mt-2.5 grid grid-cols-4 gap-2">
              {PRESET_AMOUNTS.map((preset) => {
                const active = Number(amount) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={busy}
                    onClick={() => setAmount(String(preset))}
                    className={`rounded-lg border py-1.5 font-mono text-xs font-medium tabular-nums whitespace-nowrap transition-colors ${
                      active
                        ? "border-accent bg-accent text-white"
                        : "border-ink/15 bg-canvas text-ink hover:border-ink/30"
                    }`}
                  >
                    +₹{preset}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-muted">Add money using</p>
            <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-surface-subtle p-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMethod("UPI");
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                  method === "UPI"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                UPI
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMethod("CARD");
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                  method === "CARD"
                    ? "bg-surface text-ink shadow-xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                <CreditCard className="h-3.5 w-3.5" />
                Card
              </button>
            </div>
          </div>

          <div className="rounded-lg bg-canvas p-3.5">
            {method === "UPI" ? (
              <UpiFields
                upiId={upiId}
                onChange={setUpiId}
                disabled={busy}
              />
            ) : (
              <CardFields
                cardNumber={cardNumber}
                expiry={expiry}
                cvv={cvv}
                cardHolder={cardHolder}
                showHolder
                disabled={busy}
                onCardNumberChange={setCardNumber}
                onExpiryChange={setExpiry}
                onCvvChange={setCvv}
                onCardHolderChange={setCardHolder}
              />
            )}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
          >
            {busy
              ? "Adding money…"
              : `Add ${formatRupees(Number(amount) || 0)} to Wallet`}
          </button>

          <p className="text-[11px] leading-relaxed text-subtle">
            Simulated wallet demo: full card numbers and CVVs stay in your
            browser, and UPI IDs are masked (like na***@okaxis) before saving.
          </p>
        </form>
      </div>
    </section>
  );
}
