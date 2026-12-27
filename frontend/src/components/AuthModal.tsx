import React, { useState } from "react";
import { X } from "lucide-react";
import { api, ApiError } from "../api";
import {
  COMMON_ALLERGENS,
  SUPPORTED_CITIES,
  type DietType,
  type UserProfile,
} from "../types";

import { GoogleSignInButton } from "./GoogleSignInButton";

interface AuthModalProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  onClose?: () => void;
  dismissible?: boolean;
  isDark?: boolean;
}

const EVAL_PRESETS: Array<{
  label: string;
  detail: string;
  diet: DietType;
  allergens: string[];
  city: string;
  budget: number;
}> = [
  {
    label: "Vegetarian · No peanuts",
    detail: "Bengaluru · ₹500 budget",
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  },
  {
    label: "Jain · Strict veg",
    detail: "Mumbai · ₹600 budget",
    diet: "jain",
    allergens: [],
    city: "Mumbai",
    budget: 600,
  },
  {
    label: "Non-veg · Shellfish allergy",
    detail: "Chennai · ₹700 budget",
    diet: "nonveg",
    allergens: ["shellfish"],
    city: "Chennai",
    budget: 700,
  },
  {
    label: "Vegetarian · Dairy-free",
    detail: "Pune · ₹400 budget",
    diet: "veg",
    allergens: ["dairy"],
    city: "Pune",
    budget: 400,
  },
];

export function AuthModal({
  onAuthenticated,
  onClose,
  dismissible = false,
  isDark = false,
}: AuthModalProps) {
  const [mode, setMode] = useState<"eval" | "login" | "signup">("eval");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState<string>("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function handlePreset(preset: (typeof EVAL_PRESETS)[number]) {
    setError(null);
    setLoading(true);
    try {
      const { token } = await api.evalToken({
        diet: preset.diet,
        allergens: preset.allergens,
        city: preset.city,
        budget: preset.budget,
      });
      const { user } = await api.getProfile(token);
      onAuthenticated(token, user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create profile.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { token, user } = await api.login(email, password);
      onAuthenticated(token, user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { token, user } = await api.signup({
        name,
        email,
        password,
        city,
        address: address.trim() || undefined,
        diet,
        allergens,
        budget: Number(budget) || 500,
      });
      onAuthenticated(token, user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign up failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleCredential(credential: string) {
    setError(null);
    setLoading(true);
    try {
      const { token, user } = await api.loginWithGoogle(credential);
      onAuthenticated(token, user);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Google sign-in failed."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="relative w-full max-w-lg rounded-xl border border-ink/10 bg-surface p-6 shadow-xl">
        {dismissible && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute top-4 right-4 rounded-lg p-1.5 text-muted hover:bg-surface-subtle hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <h2 className="text-xl font-semibold tracking-tight text-ink">
          Start ordering with Twiggy
        </h2>
        <p className="mt-1 text-sm text-muted">
          Your diet, allergen, and budget guardrails are tied to your account.
        </p>

        <GoogleSignInButton
          isDark={isDark}
          disabled={loading}
          onCredential={(credential) => void handleGoogleCredential(credential)}
        />

        <div className="my-4 flex items-center gap-3 text-[11px] text-subtle">
          <div className="h-px flex-1 bg-ink/10" />
          <span>or continue with</span>
          <div className="h-px flex-1 bg-ink/10" />
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-surface-subtle p-1">
          {(
            [
              ["eval", "Quick Profile"],
              ["login", "Sign in"],
              ["signup", "Create account"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                setError(null);
              }}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === id
                  ? "bg-surface text-ink shadow-sm"
                  : "text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-3 py-2 text-sm text-red-800 dark:text-red-200"
          >
            {error}
          </div>
        )}

        {mode === "eval" && (
          <div className="mt-4 space-y-2">
            <p className="text-xs text-muted">
              Pick a preset profile to start ordering right away.
            </p>
            <div className="divide-y divide-ink/8 rounded-lg border border-ink/10">
              {EVAL_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={loading}
                  onClick={() => void handlePreset(preset)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-canvas disabled:opacity-50 transition-colors"
                >
                  <div>
                    <div className="text-sm font-medium text-ink">
                      {preset.label}
                    </div>
                    <div className="text-xs text-muted tabular-nums">
                      {preset.detail}
                    </div>
                  </div>
                  <span className="text-xs font-medium text-accent">
                    Use profile
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {mode === "login" && (
          <form onSubmit={handleLogin} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-muted">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                placeholder="••••••••"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
            >
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>
        )}

        {mode === "signup" && (
          <form
            onSubmit={handleSignup}
            className="mt-4 max-h-[60vh] space-y-3 overflow-y-auto pr-1"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-muted">
                  Full name
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                  placeholder="Aarav Nair"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                  placeholder="aarav@example.com"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-muted">
                  Password (min 6 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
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
            </div>
            <div>
              <label className="block text-xs font-medium text-muted">
                Delivery address (optional)
              </label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
                placeholder="Defaults to city center"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-muted">
                  Diet
                </label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietType)}
                  className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                >
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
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
                Allergens to strictly block
              </label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {COMMON_ALLERGENS.map((item) => {
                  const active = allergens.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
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
              disabled={loading}
              className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
            >
              {loading ? "Creating account…" : "Create account"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
