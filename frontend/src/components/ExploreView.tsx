import React, { useEffect, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { api, ApiError } from "../api";
import {
  SUPPORTED_CITIES,
  type CartView,
  type MenuResponse,
  type RestaurantSummary,
  type UserProfile,
} from "../types";

interface ExploreViewProps {
  token: string;
  user: UserProfile;
  onCartChange: (cart: CartView) => void;
}

const CARD_IMAGES = [
  "/images/dish_south_indian.jpg",
  "/images/dish_biryani_editorial.jpg",
];

export function ExploreView({ token, user, onCartChange }: ExploreViewProps) {
  const [city, setCity] = useState(user.city);
  const [query, setQuery] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedMenu, setSelectedMenu] = useState<MenuResponse | null>(null);
  const [onlySafe, setOnlySafe] = useState(false);
  const [menuLoading, setMenuLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  async function loadRestaurants() {
    setLoading(true);
    setError(null);
    try {
      const data = await api.searchRestaurants(
        {
          city,
          query: query.trim() || undefined,
          max_price: maxPrice ? Number(maxPrice) : undefined,
          max_eta: maxEta ? Number(maxEta) : undefined,
          open_only: openOnly || undefined,
          limit: 30,
        },
        token
      );
      setRestaurants(data.restaurants);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not load restaurants."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setCity(user.city);
  }, [user.city]);

  useEffect(() => {
    void loadRestaurants();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, openOnly, user.diet, user.allergens.join(",")]);

  async function openMenu(restaurantId: string, safeFilter = onlySafe) {
    setMenuLoading(true);
    setActionMessage(null);
    try {
      const menu = await api.getMenu(restaurantId, safeFilter, token);
      setSelectedMenu(menu);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load menu.");
    } finally {
      setMenuLoading(false);
    }
  }

  async function handleAddDish(dishId: string, dishName: string) {
    setActionMessage(null);
    try {
      const updated = await api.addToCart(token, dishId, 1);
      onCartChange(updated);
      setActionMessage({ type: "ok", text: `Added ${dishName} to your cart.` });
    } catch (err) {
      setActionMessage({
        type: "error",
        text: err instanceof ApiError ? err.message : "Blocked by guardrail.",
      });
    }
  }

  if (selectedMenu) {
    const rest = selectedMenu.restaurant;
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setSelectedMenu(null);
              setActionMessage(null);
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to restaurants
          </button>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
            <input
              type="checkbox"
              checked={onlySafe}
              onChange={(e) => {
                const next = e.target.checked;
                setOnlySafe(next);
                void openMenu(rest.id, next);
              }}
              className="accent-accent"
            />
            Show only dishes safe for my profile
          </label>
        </div>

        <div className="rounded-xl border border-ink/10 bg-surface p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xl font-semibold text-ink">{rest.name}</h2>
            <span className="font-mono text-xs text-muted tabular-nums">
              {rest.id} · {rest.isOpen ? "Open" : "Closed"} · {rest.rating} rating
            </span>
          </div>
          <p className="mt-1 text-xs text-muted tabular-nums">
            {rest.city} · {rest.cuisine} · {rest.openHours} · {rest.distanceKm} km ({rest.travelMinutes} min travel)
          </p>
          <p className="mt-3 text-sm text-muted">{rest.description}</p>
        </div>

        {actionMessage && (
          <div
            role="status"
            className={`rounded-lg border px-4 py-2.5 text-sm ${
              actionMessage.type === "ok"
                ? "border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200"
                : "border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-200"
            }`}
          >
            {actionMessage.text}
          </div>
        )}

        {menuLoading ? (
          <p className="py-8 text-center text-sm text-muted">Loading menu…</p>
        ) : (
          <div className="divide-y divide-ink/8 rounded-xl border border-ink/10 bg-surface">
            {selectedMenu.dishes.map((dish) => (
              <div
                key={dish.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {dish.name}
                    </span>
                    <span className="font-mono text-[11px] text-subtle">
                      {dish.id}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    {dish.vegType}
                    {dish.jainFriendly ? " · Jain-friendly" : ""} · spice{" "}
                    {dish.spiceLevel}/5 · {dish.etaMinutes} min ETA ·{" "}
                    {dish.allergens.length > 0
                      ? `allergens: ${dish.allergens.join(", ")}`
                      : "no listed allergens"}
                  </p>
                  {!dish.isSafe && dish.safetyReasons.length > 0 && (
                    <p className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">
                      Blocked by profile: {dish.safetyReasons.join(" ")}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-4">
                  <span className="font-mono text-sm font-semibold text-ink tabular-nums">
                    ₹{dish.price}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleAddDish(dish.id, dish.name)}
                    className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors ${
                      dish.isSafe && rest.isOpen
                        ? "bg-accent text-white hover:bg-accent-hover"
                        : "border border-ink/15 bg-canvas text-muted hover:border-red-400 hover:text-red-700 dark:hover:text-red-300"
                    }`}
                  >
                    {dish.isSafe && rest.isOpen ? "Add" : "Test block"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-6">
      <div className="relative overflow-hidden rounded-xl border border-ink/10 bg-[#1A1A18]">
        <img
          src="/images/hero_indian_thali.jpg"
          alt="Curated Indian dining spread with masala dosa, paneer curry, and garlic naan"
          referrerPolicy="no-referrer"
          className="h-44 w-full object-cover opacity-80 sm:h-52"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-6">
          <h1 className="text-2xl font-semibold tracking-tight text-white [text-wrap:balance] sm:text-3xl">
            Restaurants in {city}
          </h1>
          <p className="mt-1 text-sm text-white/85">
            Filtered automatically for {user.diet}
            {user.allergens.length > 0
              ? ` · excluding ${user.allergens.join(", ")}`
              : ""}
            . ETA combines dish prep time and distance travel.
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void loadRestaurants();
        }}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-ink/10 bg-surface p-4"
      >
        <div className="min-w-[180px] flex-1">
          <label className="block text-xs font-medium text-muted">
            Search dishes or restaurants
          </label>
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-subtle" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Biryani, dosa, paneer…"
              className="w-full rounded-lg border border-ink/15 bg-canvas py-2 pr-3 pl-9 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-muted">City</label>
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1 rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
          >
            {SUPPORTED_CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="w-28">
          <label className="block text-xs font-medium text-muted">
            Max price (₹)
          </label>
          <input
            type="number"
            min={50}
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Any"
            className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle tabular-nums focus:border-accent focus:outline-none"
          />
        </div>

        <div className="w-28">
          <label className="block text-xs font-medium text-muted">
            Max ETA (min)
          </label>
          <input
            type="number"
            min={5}
            value={maxEta}
            onChange={(e) => setMaxEta(e.target.value)}
            placeholder="Any"
            className="mt-1 w-full rounded-lg border border-ink/15 bg-canvas px-3 py-2 text-sm text-ink placeholder:text-subtle tabular-nums focus:border-accent focus:outline-none"
          />
        </div>

        <label className="flex h-9 cursor-pointer items-center gap-2 text-xs font-medium text-ink">
          <input
            type="checkbox"
            checked={openOnly}
            onChange={(e) => setOpenOnly(e.target.checked)}
            className="accent-accent"
          />
          Open only
        </label>

        <button
          type="submit"
          className="h-9 rounded-lg bg-ink px-4 text-xs font-medium text-canvas hover:bg-ink-hover transition-colors"
        >
          Apply
        </button>
      </form>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-4 py-2.5 text-sm text-red-800 dark:text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-muted">
          Loading restaurants…
        </p>
      ) : restaurants.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted">
          No restaurants match your current filters.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((rest, idx) => (
            <button
              key={rest.id}
              type="button"
              onClick={() => void openMenu(rest.id)}
              className="group flex flex-col overflow-hidden rounded-xl border border-ink/10 bg-surface text-left transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-md"
            >
              <div className="relative h-36 w-full overflow-hidden bg-surface-subtle">
                <img
                  src={CARD_IMAGES[idx % CARD_IMAGES.length]}
                  alt={`${rest.name} ${rest.cuisine} dishes`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-subtle">
                    {rest.cuisine}
                  </span>
                  <span className="font-mono text-xs text-muted tabular-nums">
                    {rest.id}
                  </span>
                </div>
                <h3 className="mt-1 text-base font-semibold text-ink group-hover:text-accent transition-colors">
                  {rest.name}
                </h3>
                <p className="mt-1 text-xs text-muted tabular-nums">
                  {rest.rating} rating · {rest.estimatedEtaMinutes} min ·{" "}
                  {rest.isOpen ? "Open" : "Closed"}
                  {rest.minDishPrice !== null
                    ? ` · from ₹${rest.minDishPrice}`
                    : ""}
                </p>
                <p className="mt-2 line-clamp-2 text-xs text-subtle">
                  {rest.matchingDishCount} safe matching dish
                  {rest.matchingDishCount === 1 ? "" : "es"}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
