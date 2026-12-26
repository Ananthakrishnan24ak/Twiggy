import React, { useState } from "react";
import { LogOut, Wallet, X } from "lucide-react";
import { api, ApiError } from "../api";
import { formatRupees } from "../payment";
import {
  COMMON_ALLERGENS,
  SUPPORTED_CITIES,
  type DietType,
  type UserProfile,
} from "../types";

interface ProfilePanelProps {
  token: string;
  user: UserProfile;
  walletBalance: number;
  onOpenWallet: () => void;
  onUpdated: (user: UserProfile) => void;
  onLogout: () => void;
  onClose: () => void;
}

export function ProfilePanel({
  token,
  user,
  walletBalance,
  onOpenWallet,
  onUpdated,
  onLogout,
  onClose,
}: ProfilePanelProps) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address);
  const [diet, setDiet] = useState<DietType>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    setError(null);
    try {
      const { user: updated } = await api.updateProfile(token, {
        name,
        city,
        address,
        diet,
        allergens,
        budget: Number(budget) || 500,
      });
      onUpdated(updated);
      setStatus("Profile saved. Guardrails updated immediately.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/45 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-md flex-col border-l border-ink/10 bg-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-ink/10 px-6 py-4">
          <h2 className="text-lg font-semibold text-ink">Safety profile</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSave}
          className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
        >
          <p className="text-xs text-muted">{user.email}</p>

          <div className="flex items-center justify-between rounded-lg bg-canvas px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Wallet className="h-4 w-4 text-accent" />
              <div>
                <p className="text-xs text-muted">Twiggy Wallet</p>
                <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatRupees(walletBalance)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenWallet}
              className="rounded-lg border border-ink/15 bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:border-accent/60 hover:text-accent transition-colors"
            >
              Manage
            </button>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-sm text-red-800 dark:text-red-200">
              {error}
            </div>
          )}
          {status && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">
              {status}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-muted">Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted">
                City
              </label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              >
                {SUPPORTED_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted">
                Default budget (₹)
              </label>
              <input
                type="number"
                min={50}
                max={100000}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              Delivery address
            </label>
            <input
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              Diet preference
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {(
                [
                  ["veg", "Vegetarian"],
                  ["jain", "Jain"],
                  ["eggetarian", "Eggetarian"],
                  ["nonveg", "Non-veg"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setDiet(value)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    diet === value
                      ? "border-accent bg-accent text-white"
                      : "border-ink/15 bg-canvas text-ink hover:border-ink/30"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-muted">
              Blocked allergens
            </label>
            <p className="mt-0.5 text-xs text-subtle">
              Enforced in backend code before any dish enters your cart or order.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {COMMON_ALLERGENS.map((item) => {
                const active = allergens.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => toggleAllergen(item)}
                    className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "border-accent bg-accent text-white"
                        : "border-ink/15 bg-canvas text-ink hover:border-ink/30"
                    }`}
                  >
                    {item.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </form>

        <div className="border-t border-ink/10 px-6 py-4">
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-ink/15 px-4 py-2 text-sm font-medium text-ink hover:bg-surface-subtle transition-colors"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
