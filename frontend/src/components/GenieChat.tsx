import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  PackageCheck,
  RotateCcw,
  Send,
  ShoppingBag,
  Sparkles,
  Zap,
} from "lucide-react";
import { api, ApiError, streamGenieChat, streamOrderUpdates } from "../api";
import { formatRupees } from "../payment";
import type {
  CartView,
  ChatMessage,
  DishSuggestion,
  OrderRecord,
  SuggestionsResponse,
  ToolTrace,
  UserProfile,
} from "../types";

const AUTOPILOT_STORAGE_KEY = "twiggy_autopilot";

interface GenieChatProps {
  token: string;
  user: UserProfile;
  walletBalance: number;
  onCartUpdated: (cart: CartView) => void;
  onOrderUpdated: (order: OrderRecord) => void;
  onOrderPlaced: (order: OrderRecord) => void;
}

interface MealSuggestionSet {
  label: string;
  heading: string;
  prompts: string[];
}

function readStoredAutopilot(): boolean {
  try {
    return window.localStorage.getItem(AUTOPILOT_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function getMealSuggestions(hour: number, budget: number): MealSuggestionSet {
  const snackCap = Math.min(budget, 200);
  const mealCap = Math.min(budget, 300);
  const dinnerCap = Math.min(budget, 350);

  if (hour >= 5 && hour < 11) {
    return {
      label: "Breakfast suggestions",
      heading: "Good morning! Ready for breakfast?",
      prompts: [
        `South Indian breakfast like idli or dosa under ₹${snackCap}`,
        "Light, quick breakfast that arrives in 25 minutes",
        `Healthy morning meal under ₹${mealCap}`,
        "Suggest something warm and filling for breakfast",
      ],
    };
  }

  if (hour >= 11 && hour < 16) {
    return {
      label: "Lunch suggestions",
      heading: "Good afternoon! What's for lunch?",
      prompts: [
        `Filling biryani or meals under ₹${mealCap}`,
        "Something spicy for lunch that arrives in 30 minutes",
        "Suggest a good thali or rice bowl matching my diet",
        `Quick office lunch combo under ₹${dinnerCap}`,
      ],
    };
  }

  if (hour >= 16 && hour < 19) {
    return {
      label: "Evening snack suggestions",
      heading: "Good evening! Craving a snack?",
      prompts: [
        `Hot evening snacks or chaat under ₹${snackCap}`,
        "Quick tea-time bites arriving in 25 minutes",
        "Suggest light crispy starters before dinner",
        `Something spicy and small under ₹${mealCap}`,
      ],
    };
  }

  if (hour >= 19 && hour < 23) {
    return {
      label: "Dinner suggestions",
      heading: "Good evening! Ready for dinner?",
      prompts: [
        `Comforting dinner under ₹${dinnerCap}`,
        "Spicy biryani or curry arriving in 35 minutes",
        "Something nice for dinner matching my diet",
        "Suggest a hearty dinner combo for two",
      ],
    };
  }

  return {
    label: "Late-night suggestions",
    heading: "Late-night cravings? Genie's got you.",
    prompts: [
      `Open-now biryani under ₹${mealCap}`,
      "Quick comfort food arriving in 30 minutes",
      "Suggest a light late-night meal matching my diet",
      `Spicy midnight bite under ₹${snackCap}`,
    ],
  };
}

function formatVegType(dish: DishSuggestion): string {
  const base =
    dish.vegType === "veg"
      ? "Veg"
      : dish.vegType === "egg"
        ? "Egg"
        : "Non-veg";
  return dish.jainFriendly ? `${base} · Jain` : base;
}

function formatSpice(level: number): string {
  if (level <= 1) return "Mild (1/5)";
  if (level === 2) return "Light (2/5)";
  if (level === 3) return "Medium (3/5)";
  if (level === 4) return "Spicy (4/5)";
  return "Hot (5/5)";
}

function ToolTraceRow({ trace }: { trace: ToolTrace }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-lg border border-ink/10 bg-canvas">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-surface-subtle transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />
          )}
          <span className="font-mono font-medium text-ink">
            {trace.name}
          </span>
          <span
            className={`truncate ${
              trace.ok
                ? "text-muted"
                : "font-medium text-red-700 dark:text-red-300"
            }`}
          >
            {trace.summary}
          </span>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-subtle tabular-nums">
          {trace.ok ? "ok" : "blocked"} · {trace.durationMs}ms
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-ink/10 px-3 py-2 font-mono text-[11px] text-ink">
          <div>
            <div className="text-subtle">Arguments</div>
            <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap rounded bg-surface-subtle p-2">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
          {trace.resultPreview !== undefined && (
            <div>
              <div className="text-subtle">Result</div>
              <pre className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface-subtle p-2">
                {JSON.stringify(trace.resultPreview, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface SuggestionCardProps {
  dish: DishSuggestion;
  walletBalance: number;
  busyDishId: string | null;
  onOrderNow: (dish: DishSuggestion) => void;
  onAddToCart: (dish: DishSuggestion) => void;
}

function SuggestionCard({
  dish,
  walletBalance,
  busyDishId,
  onOrderNow,
  onAddToCart,
}: SuggestionCardProps) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const isBusy = busyDishId === dish.dishId;
  const anyBusy = busyDishId !== null;
  const paysWithWallet = walletBalance >= dish.price;

  return (
    <article
      tabIndex={0}
      className="group relative flex flex-col rounded-xl border border-ink/10 bg-canvas p-4 hover:border-accent/50 focus-within:border-accent/50 focus:outline-none transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-ink">
            {dish.name}
          </h3>
          <p className="mt-0.5 truncate text-xs text-muted tabular-nums">
            {dish.restaurantName} · {dish.etaMinutes} min · ★{" "}
            {dish.rating.toFixed(1)}
          </p>
        </div>
        <span className="shrink-0 font-mono text-sm font-semibold text-ink tabular-nums">
          {formatRupees(dish.price)}
        </span>
      </div>

      {/* Desktop hover/focus dropdown revealing full food details & quick order */}
      <div className="hidden sm:grid sm:[grid-template-rows:0fr] sm:opacity-0 sm:group-hover:[grid-template-rows:1fr] sm:group-hover:opacity-100 sm:group-focus-within:[grid-template-rows:1fr] sm:group-focus-within:opacity-100 transition-all duration-200">
        <div className="overflow-hidden">
          <div className="mt-3 space-y-2 border-t border-ink/10 pt-3 text-xs text-muted">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{dish.cuisine}</span>
              <span aria-hidden="true">·</span>
              <span>{formatVegType(dish)}</span>
              <span aria-hidden="true">·</span>
              <span>{formatSpice(dish.spiceLevel)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
              <span>Prep {dish.prepMinutes} min</span>
              <span aria-hidden="true">·</span>
              <span>{dish.distanceKm.toFixed(1)} km away</span>
              <span aria-hidden="true">·</span>
              <span>Open {dish.openHours}</span>
            </div>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
              {dish.allergens.length > 0
                ? `Contains: ${dish.allergens.join(", ")} (safe for your profile)`
                : "No common allergens listed · safe for your profile"}
            </p>
          </div>
        </div>
      </div>

      {/* Mobile expandable details */}
      {mobileExpanded && (
        <div className="mt-3 space-y-1.5 border-t border-ink/10 pt-3 text-xs text-muted sm:hidden">
          <p>
            {dish.cuisine} · {formatVegType(dish)} ·{" "}
            {formatSpice(dish.spiceLevel)}
          </p>
          <p className="tabular-nums">
            Prep {dish.prepMinutes} min · {dish.distanceKm.toFixed(1)} km · Open{" "}
            {dish.openHours}
          </p>
          <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
            {dish.allergens.length > 0
              ? `Contains: ${dish.allergens.join(", ")} (safe for your profile)`
              : "No common allergens listed · safe for your profile"}
          </p>
        </div>
      )}

      {/* Always-visible action options beneath every suggestion */}
      <div className="mt-3 flex items-center gap-2 border-t border-ink/8 pt-3">
        <button
          type="button"
          disabled={anyBusy}
          onClick={() => onOrderNow(dish)}
          className="flex-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap transition-colors"
          title={
            paysWithWallet
              ? "Places order using your Twiggy Wallet"
              : "Places order via UPI"
          }
        >
          {isBusy
            ? "Ordering…"
            : `Order now · ${formatRupees(dish.price)}`}
        </button>
        <button
          type="button"
          disabled={anyBusy}
          onClick={() => onAddToCart(dish)}
          className="inline-flex items-center gap-1 rounded-lg border border-ink/15 bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-ink/30 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
        >
          <ShoppingBag className="h-3.5 w-3.5" />
          Add
        </button>
        <button
          type="button"
          onClick={() => setMobileExpanded((v) => !v)}
          className="rounded-lg border border-ink/15 bg-surface px-2 py-1.5 text-xs text-muted hover:text-ink sm:hidden whitespace-nowrap shrink-0"
          aria-label={mobileExpanded ? "Hide details" : "Show details"}
        >
          {mobileExpanded ? "Less" : "Details"}
        </button>
      </div>
    </article>
  );
}

export function GenieChat({
  token,
  user,
  walletBalance,
  onCartUpdated,
  onOrderUpdated,
  onOrderPlaced,
}: GenieChatProps) {
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [localHour, setLocalHour] = useState(() => new Date().getHours());
  const [autopilot, setAutopilot] = useState<boolean>(() =>
    readStoredAutopilot()
  );
  const [suggestionsData, setSuggestionsData] =
    useState<SuggestionsResponse | null>(null);
  const [suggestionsLoading, setSuggestionsLoading] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const orderStreamsRef = useRef<Map<string, AbortController>>(new Map());
  const orderLastStatusRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTOPILOT_STORAGE_KEY, String(autopilot));
    } catch {
      // Ignore storage errors
    }
  }, [autopilot]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLocalHour(new Date().getHours());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setSuggestionsLoading(true);
    api
      .getSuggestions(token, localHour, 4)
      .then((res) => {
        if (active) setSuggestionsData(res);
      })
      .catch(() => {
        if (active) setSuggestionsData(null);
      })
      .finally(() => {
        if (active) setSuggestionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, localHour, user.city, user.diet, user.budget, user.allergens.join(",")]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    const streams = orderStreamsRef.current;
    return () => {
      abortRef.current?.abort();
      for (const ctrl of streams.values()) {
        ctrl.abort();
      }
      streams.clear();
    };
  }, []);

  function startOrderChatStream(order: OrderRecord) {
    const orderId = order.id;
    const prevStatus = orderLastStatusRef.current.get(orderId);
    if (prevStatus !== order.status) {
      orderLastStatusRef.current.set(orderId, order.status);
      const label = order.tracking?.phaseLabel || order.status.replace(/_/g, " ");
      setMessages((prev) => [
        ...prev,
        {
          id: `order-${orderId}-${order.status}-${Date.now()}`,
          role: "order_update",
          text: `${order.restaurantName} · ${label}`,
          traces: [],
          orderUpdate: {
            orderId,
            restaurantName: order.restaurantName,
            status: order.status,
            etaMinutes: order.tracking?.adjustedEtaMinutes ?? order.etaMinutes,
            phaseLabel: label,
          },
        },
      ]);
    }

    if (order.status === "DELIVERED" || order.status === "CANCELLED") {
      orderStreamsRef.current.get(orderId)?.abort();
      orderStreamsRef.current.delete(orderId);
      return;
    }

    if (orderStreamsRef.current.has(orderId)) return;

    const ctrl = new AbortController();
    orderStreamsRef.current.set(orderId, ctrl);
    void streamOrderUpdates(
      token,
      orderId,
      (latest) => {
        onOrderUpdated(latest);
        const last = orderLastStatusRef.current.get(orderId);
        if (last !== latest.status) {
          orderLastStatusRef.current.set(orderId, latest.status);
          const phase =
            latest.tracking?.phaseLabel || latest.status.replace(/_/g, " ");
          setMessages((prev) => [
            ...prev,
            {
              id: `order-${orderId}-${latest.status}-${Date.now()}`,
              role: "order_update",
              text: `${latest.restaurantName} · ${phase}`,
              traces: [],
              orderUpdate: {
                orderId,
                restaurantName: latest.restaurantName,
                status: latest.status,
                etaMinutes:
                  latest.tracking?.adjustedEtaMinutes ?? latest.etaMinutes,
                phaseLabel: phase,
              },
            },
          ]);
        }
        if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
          orderStreamsRef.current.delete(orderId);
        }
      },
      ctrl.signal
    ).finally(() => {
      if (orderStreamsRef.current.get(orderId) === ctrl) {
        orderStreamsRef.current.delete(orderId);
      }
    });
  }

  const mealSuggestions = getMealSuggestions(localHour, user.budget);
  const dishCards = suggestionsData?.suggestions ?? [];
  const topSuggestion = dishCards[0] ?? null;

  async function handleOrderDish(dish: DishSuggestion) {
    setActionError(null);
    setActionNotice(null);
    setBusyDishId(dish.dishId);
    try {
      const order = await api.placeAutopilotOrder(token, {
        dishId: dish.dishId,
        quantity: 1,
      });
      onOrderPlaced(order);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Could not place order."
      );
    } finally {
      setBusyDishId(null);
    }
  }

  async function handleAddDish(dish: DishSuggestion) {
    setActionError(null);
    setActionNotice(null);
    setBusyDishId(dish.dishId);
    try {
      const updated = await api.addToCart(token, dish.dishId, 1);
      onCartUpdated(updated);
      setActionNotice(`Added ${dish.name} to your cart.`);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Could not add dish to cart."
      );
    } finally {
      setBusyDishId(null);
    }
  }

  async function handleSend(textRaw?: string) {
    const text = (textRaw ?? input).trim();
    if (!text || streaming) return;

    setInput("");
    setActionError(null);
    setActionNotice(null);
    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text, traces: [] },
      {
        id: assistantMsgId,
        role: "assistant",
        text: "",
        traces: [],
        pendingTool: null,
      },
    ]);

    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamGenieChat(
        token,
        {
          message: text,
          sessionId,
          localHour: new Date().getHours(),
          autopilot,
        },
        (event) => {
          if (event.type === "tool_call") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, pendingTool: event.name } : m
              )
            );
          } else if (event.type === "tool_result") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      pendingTool: null,
                      traces: [...m.traces, event.trace],
                    }
                  : m
              )
            );
          } else if (event.type === "cart_updated") {
            onCartUpdated(event.cart);
          } else if (event.type === "order_updated") {
            onOrderUpdated(event.order);
            startOrderChatStream(event.order);
          } else if (event.type === "token") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, text: m.text + event.text }
                  : m
              )
            );
          } else if (event.type === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, pendingTool: null, error: event.message }
                  : m
              )
            );
          } else if (event.type === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      pendingTool: null,
                      text: m.text || event.text,
                    }
                  : m
              )
            );
          }
        },
        controller.signal
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const message =
          err instanceof Error ? err.message : "Could not reach Genie.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, pendingTool: null, error: message }
              : m
          )
        );
      }
    } finally {
      setStreaming(false);
    }
  }

  async function handleReset() {
    abortRef.current?.abort();
    for (const ctrl of orderStreamsRef.current.values()) {
      ctrl.abort();
    }
    orderStreamsRef.current.clear();
    orderLastStatusRef.current.clear();
    await api.clearAgentSession(token, sessionId).catch(() => {});
    setSessionId(crypto.randomUUID());
    setMessages([]);
    setStreaming(false);
    setActionError(null);
    setActionNotice(null);
  }

  return (
    <section className="flex h-full min-h-[540px] flex-col rounded-xl border border-ink/10 bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-ink/10 px-5 py-4">
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-ink">Genie</h1>
          <p className="truncate text-xs text-muted tabular-nums">
            {user.city} · {user.diet}
            {user.allergens.length > 0
              ? ` · avoids ${user.allergens.join(", ")}`
              : ""}
            {" · "}₹{user.budget} budget
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleReset()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/15 px-2.5 py-1.5 text-xs font-medium text-muted hover:bg-surface-subtle hover:text-ink whitespace-nowrap transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New chat
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-2xl space-y-5 py-2">
            {/* Autopilot control bar directly above AI suggestions */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/10 bg-canvas px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className={`shrink-0 rounded-lg p-2 transition-colors ${
                    autopilot
                      ? "bg-accent text-white"
                      : "bg-surface-subtle text-muted"
                  }`}
                >
                  <Zap className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-ink">
                      Autopilot ordering
                    </span>
                    <span className="text-xs text-muted">
                      {autopilot ? "On" : "Off"}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {autopilot
                      ? `Genie automatically picks and places safe orders within ₹${user.budget} (prefers Twiggy Wallet).`
                      : "Review suggestions and hover or tap any dish to inspect details and order."}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {autopilot && topSuggestion && (
                  <button
                    type="button"
                    disabled={busyDishId !== null}
                    onClick={() => void handleOrderDish(topSuggestion)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {busyDishId === topSuggestion.dishId
                      ? "Ordering…"
                      : "Order for me now"}
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={autopilot}
                  aria-label="Toggle autopilot ordering"
                  onClick={() => {
                    setAutopilot((prev) => !prev);
                    setActionError(null);
                    setActionNotice(null);
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    autopilot ? "bg-accent" : "bg-track"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      autopilot ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {actionError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200"
              >
                {actionError}
              </div>
            )}
            {actionNotice && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
                {actionNotice}
              </div>
            )}

            <div>
              <p className="text-xs font-medium text-accent">
                {suggestionsData?.label ?? mealSuggestions.label}
              </p>
              <h2 className="mt-1 text-2xl font-semibold tracking-tight text-ink [text-wrap:balance]">
                {suggestionsData?.heading ?? mealSuggestions.heading}
              </h2>
              <p className="mt-1.5 text-sm text-muted">
                {autopilot
                  ? "Autopilot is active — hit “Order for me now” or message Genie to place your meal automatically."
                  : "Every suggestion matches your diet and allergen rules. Hover a card on desktop for full details."}
              </p>
            </div>

            {suggestionsLoading && dishCards.length === 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-28 animate-pulse rounded-xl border border-ink/8 bg-canvas"
                  />
                ))}
              </div>
            ) : dishCards.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {dishCards.map((dish) => (
                  <SuggestionCard
                    key={dish.dishId}
                    dish={dish}
                    walletBalance={walletBalance}
                    busyDishId={busyDishId}
                    onOrderNow={(item) => void handleOrderDish(item)}
                    onAddToCart={(item) => void handleAddDish(item)}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-ink/10 bg-canvas p-5 text-sm text-muted">
                No open-now safe dishes found right now in {user.city}. Ask
                Genie below to explore options.
              </p>
            )}

            <div className="border-t border-ink/10 pt-4">
              <p className="mb-2 text-xs font-medium text-muted">
                {autopilot
                  ? "Or tell Genie what to auto-order"
                  : "Or ask Genie to search for you"}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {mealSuggestions.prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
                    className="rounded-lg border border-ink/10 bg-canvas px-3.5 py-2 text-left text-xs text-ink hover:border-accent/50 hover:bg-surface-subtle transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              {msg.role === "user" ? (
                <div className="max-w-[82%] rounded-xl bg-ink px-4 py-2.5 text-sm text-canvas">
                  {msg.text}
                </div>
              ) : msg.role === "order_update" && msg.orderUpdate ? (
                <div className="flex w-full max-w-[92%] items-center gap-3 rounded-lg border border-ink/10 bg-canvas px-3.5 py-2.5 text-xs">
                  <PackageCheck className="h-4 w-4 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">
                      Order {msg.orderUpdate.orderId} ·{" "}
                      {msg.orderUpdate.status.replace(/_/g, " ")}
                    </p>
                    <p className="truncate text-muted">
                      {msg.orderUpdate.restaurantName} ·{" "}
                      {msg.orderUpdate.phaseLabel}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                    {msg.orderUpdate.status === "DELIVERED"
                      ? "Done"
                      : msg.orderUpdate.status === "CANCELLED"
                        ? "Refunded"
                        : `${msg.orderUpdate.etaMinutes} min`}
                  </span>
                </div>
              ) : (
                <div className="w-full max-w-[92%] space-y-2">
                  {msg.traces.length > 0 && (
                    <div className="space-y-1.5">
                      {msg.traces.map((trace, idx) => (
                        <ToolTraceRow key={`${msg.id}-${idx}`} trace={trace} />
                      ))}
                    </div>
                  )}

                  {msg.pendingTool && (
                    <div className="text-xs text-muted">
                      Calling <span className="font-mono">{msg.pendingTool}</span>…
                    </div>
                  )}

                  {msg.error && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-sm text-red-800 dark:text-red-200"
                    >
                      {msg.error}
                    </div>
                  )}

                  {msg.text && (
                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                      {msg.text}
                    </div>
                  )}

                  {!msg.text && !msg.error && !msg.pendingTool && streaming && (
                    <p className="text-xs text-subtle">Thinking…</p>
                  )}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="flex items-center gap-2 border-t border-ink/10 px-4 py-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming}
          placeholder={
            autopilot
              ? "Autopilot ON — tell Genie what to order automatically"
              : "Ask Genie — e.g. make it two, swap for something milder, yes place it"
          }
          className="flex-1 rounded-lg border border-ink/15 bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-subtle focus:border-accent focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={streaming || !input.trim()}
          aria-label="Send message"
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
        >
          <Send className="h-4 w-4" />
          Send
        </button>
      </form>
    </section>
  );
}
