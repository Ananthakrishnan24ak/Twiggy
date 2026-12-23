import React, { useEffect, useState } from "react";
import { api } from "./api";
import { AuthModal } from "./components/AuthModal";
import { CartPanel } from "./components/CartPanel";
import { ExploreView } from "./components/ExploreView";
import { GenieChat } from "./components/GenieChat";
import { McpView } from "./components/McpView";
import { OrdersView } from "./components/OrdersView";
import { ProfilePanel } from "./components/ProfilePanel";
import type { CartView, OrderRecord, UserProfile } from "./types";

type NavTab = "genie" | "explore" | "orders" | "mcp";

export function App() {
  // Keep bearer token in memory only (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<NavTab>("genie");
  const [cart, setCart] = useState<CartView | null>(null);
  const [latestOrder, setLatestOrder] = useState<OrderRecord | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  useEffect(() => {
    if (!token) {
      setCart(null);
      return;
    }
    api
      .viewCart(token)
      .then(setCart)
      .catch(() => {});
  }, [token]);

  async function handleLogout() {
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setToken(null);
    setUser(null);
    setCart(null);
    setLatestOrder(null);
    setShowProfile(false);
    setTab("genie");
  }

  function handleOrderPlaced(order: OrderRecord) {
    setLatestOrder(order);
    if (token) {
      api.viewCart(token).then(setCart).catch(() => {});
    }
    setTab("orders");
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#FAFAF8] text-[#1A1A18]">
      {/* Strict 3-zone top bar contract */}
      <header className="sticky top-0 z-30 border-b border-[#1A1A18]/8 bg-[#FAFAF8]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setTab("genie")}
            className="font-display text-lg font-bold tracking-tight text-[#1A1A18] whitespace-nowrap shrink-0"
          >
            Twiggy
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium text-[#5C5C57]">
            {(
              [
                ["genie", "Genie"],
                ["explore", "Explore"],
                ["orders", "Orders"],
                ["mcp", "MCP"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`border-b-2 py-1 whitespace-nowrap shrink-0 transition-colors ${
                  tab === id
                    ? "border-[#C2410C] text-[#1A1A18]"
                    : "border-transparent hover:text-[#1A1A18]"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => setShowProfile(true)}
            disabled={!user}
            className="rounded-lg bg-[#1A1A18] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#33332F] disabled:opacity-40 transition-colors"
          >
            {user ? `Profile (${cart?.itemCount ?? 0})` : "Sign in"}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {!token || !user ? (
          <AuthModal
            onAuthenticated={(nextToken, nextUser) => {
              setToken(nextToken);
              setUser(nextUser);
            }}
          />
        ) : (
          <div
            className={`grid gap-6 ${
              tab === "genie" || tab === "explore"
                ? "lg:grid-cols-[minmax(0,1fr)_340px]"
                : "grid-cols-1"
            }`}
          >
            <div className="min-w-0">
              {tab === "genie" && (
                <div className="h-[calc(100vh-8.5rem)] min-h-[540px]">
                  <GenieChat
                    token={token}
                    user={user}
                    onCartUpdated={setCart}
                    onOrderUpdated={(order) => setLatestOrder(order)}
                  />
                </div>
              )}
              {tab === "explore" && (
                <ExploreView
                  token={token}
                  user={user}
                  onCartChange={setCart}
                />
              )}
              {tab === "orders" && (
                <OrdersView token={token} latestOrder={latestOrder} />
              )}
              {tab === "mcp" && <McpView token={token} user={user} />}
            </div>

            {(tab === "genie" || tab === "explore") && (
              <div className="lg:sticky lg:top-22 lg:h-[calc(100vh-8.5rem)] lg:min-h-[540px]">
                <CartPanel
                  token={token}
                  user={user}
                  cart={cart}
                  onCartChange={setCart}
                  onOrderPlaced={handleOrderPlaced}
                />
              </div>
            )}
          </div>
        )}
      </main>

      {showProfile && token && user && (
        <ProfilePanel
          token={token}
          user={user}
          onUpdated={(updated) => {
            setUser(updated);
            api.viewCart(token).then(setCart).catch(() => {});
          }}
          onLogout={() => void handleLogout()}
          onClose={() => setShowProfile(false)}
        />
      )}
    </div>
  );
}

export default App;
