import React, { useEffect, useState } from "react";
import { api } from "./api";
import { AuthModal } from "./components/AuthModal";
import { CartPanel } from "./components/CartPanel";
import { ExploreView } from "./components/ExploreView";
import { GenieChat } from "./components/GenieChat";
import { OrdersView } from "./components/OrdersView";
import { ProfilePanel } from "./components/ProfilePanel";
import { ThemeToggle } from "./components/ThemeToggle";
import { WalletView } from "./components/WalletView";
import {
  readStoredThemeMode,
  resolveIsDark,
  saveThemeMode,
  type ThemeMode,
} from "./theme";
import type { CartView, OrderRecord, UserProfile, WalletSummary } from "./types";

type NavTab = "genie" | "explore" | "orders" | "wallet";

const EMPTY_WALLET: WalletSummary = { balance: 0, transactions: [] };

export function App() {
  // Keep bearer token in memory only (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<NavTab>("genie");
  const [cart, setCart] = useState<CartView | null>(null);
  const [wallet, setWallet] = useState<WalletSummary>(EMPTY_WALLET);
  const [latestOrder, setLatestOrder] = useState<OrderRecord | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() =>
    readStoredThemeMode()
  );
  const [currentHour, setCurrentHour] = useState(() => new Date().getHours());

  const isDark = resolveIsDark(themeMode, currentHour);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  useEffect(() => {
    saveThemeMode(themeMode);
  }, [themeMode]);

  useEffect(() => {
    if (themeMode !== "auto") return;
    setCurrentHour(new Date().getHours());
    const timer = window.setInterval(() => {
      setCurrentHour(new Date().getHours());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [themeMode]);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener("gmp-quota-exceeded", onQuotaExceeded);
    return () => {
      window.removeEventListener("gmp-quota-exceeded", onQuotaExceeded);
    };
  }, []);

  function refreshWallet(activeToken: string) {
    api
      .getWallet(activeToken)
      .then(setWallet)
      .catch(() => {});
  }

  useEffect(() => {
    if (!token) {
      setCart(null);
      setWallet(EMPTY_WALLET);
      return;
    }
    api
      .viewCart(token)
      .then(setCart)
      .catch(() => {});
    refreshWallet(token);
  }, [token]);

  async function handleLogout() {
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setToken(null);
    setUser(null);
    setCart(null);
    setWallet(EMPTY_WALLET);
    setLatestOrder(null);
    setShowProfile(false);
    setTab("genie");
  }

  function handleOrderPlaced(order: OrderRecord) {
    setLatestOrder(order);
    if (token) {
      api.viewCart(token).then(setCart).catch(() => {});
      refreshWallet(token);
    }
    setTab("orders");
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink transition-colors duration-200">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-100 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{" "}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 dark:text-amber-50 hover:opacity-80"
            >
              maps developer site
            </a>{" "}
            for instructions to update your account.
          </span>
        </div>
      )}
      {/* Strict 3-zone top bar contract */}
      <header className="sticky top-0 z-30 border-b border-ink/10 bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
          <button
            type="button"
            onClick={() => setTab("genie")}
            className="font-display text-lg font-bold tracking-tight text-ink whitespace-nowrap shrink-0"
          >
            Twiggy
          </button>

          <nav className="flex items-center gap-5 sm:gap-6 text-sm font-medium text-muted">
            {(
              [
                ["genie", "Genie"],
                ["explore", "Explore"],
                ["orders", "Orders"],
                ["wallet", "Wallet"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`border-b-2 py-1 whitespace-nowrap shrink-0 transition-colors ${
                  tab === id
                    ? "border-accent text-ink"
                    : "border-transparent hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle
              mode={themeMode}
              resolvedDark={isDark}
              onChange={setThemeMode}
            />
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              disabled={!user}
              className="rounded-lg bg-ink px-3.5 py-2 text-xs font-medium text-canvas whitespace-nowrap shrink-0 hover:bg-ink-hover disabled:opacity-40 transition-colors"
            >
              {user ? `Profile (${cart?.itemCount ?? 0})` : "Sign in"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {!token || !user ? (
          <AuthModal
            isDark={isDark}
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
                    walletBalance={wallet.balance}
                    onCartUpdated={setCart}
                    onOrderUpdated={(order) => {
                      setLatestOrder(order);
                      refreshWallet(token);
                    }}
                    onOrderPlaced={handleOrderPlaced}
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
                <OrdersView
                  token={token}
                  latestOrder={latestOrder}
                  isDark={isDark}
                  onWalletRefresh={() => refreshWallet(token)}
                />
              )}
              {tab === "wallet" && (
                <WalletView
                  token={token}
                  userName={user.name}
                  wallet={wallet}
                  onWalletChange={setWallet}
                />
              )}
            </div>

            {(tab === "genie" || tab === "explore") && (
              <div className="lg:sticky lg:top-22 lg:h-[calc(100vh-8.5rem)] lg:min-h-[540px]">
                <CartPanel
                  token={token}
                  user={user}
                  cart={cart}
                  walletBalance={wallet.balance}
                  onCartChange={setCart}
                  onWalletChange={setWallet}
                  onOpenWallet={() => setTab("wallet")}
                  onOrderPlaced={handleOrderPlaced}
                />
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="border-t border-ink/10 bg-canvas">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 text-xs text-subtle sm:px-6">
          <span>Twiggy · Safe food ordering across 6 Indian cities</span>
        </div>
      </footer>

      {showProfile && token && user && (
        <ProfilePanel
          token={token}
          user={user}
          walletBalance={wallet.balance}
          onOpenWallet={() => {
            setShowProfile(false);
            setTab("wallet");
          }}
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
