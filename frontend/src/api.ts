import type {
  CartView,
  DietType,
  McpInfoResponse,
  MenuResponse,
  OrderPreview,
  OrderRecord,
  PaymentMethod,
  RestaurantSummary,
  SuggestionsResponse,
  ToolTrace,
  UserProfile,
  WalletSummary,
  WalletTransaction,
} from "./types";

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data.error === "string" ? data.error : "REQUEST_FAILED",
      typeof data.message === "string"
        ? data.message
        : `Request failed (${res.status})`,
      data.details
    );
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{ status: string; database: string; mcpEndpoint: string }>(
      "/api/health"
    ),

  mcpInfo: () => request<McpInfoResponse>("/api/mcp/info"),

  signup: (payload: {
    name: string;
    email: string;
    password: string;
    city: string;
    address?: string;
    diet: DietType;
    allergens: string[];
    budget: number;
  }) =>
    request<{ user: UserProfile; token: string }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  login: (email: string, password: string) =>
    request<{ user: UserProfile; token: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  googleAuthConfig: () =>
    request<{ enabled: boolean; clientId: string | null }>(
      "/api/auth/google/config"
    ),

  loginWithGoogle: (credential: string) =>
    request<{ user: UserProfile; token: string; isNewUser: boolean }>(
      "/api/auth/google",
      {
        method: "POST",
        body: JSON.stringify({ credential }),
      }
    ),

  logout: (token: string) =>
    request<{ status: string }>("/api/auth/logout", { method: "POST" }, token),

  evalToken: (profile: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget: number;
  }) =>
    request<{ token: string }>("/api/eval/token", {
      method: "POST",
      body: JSON.stringify(profile),
    }),

  getProfile: (token: string) =>
    request<{ user: UserProfile }>("/api/profile", {}, token),

  updateProfile: (
    token: string,
    patch: Partial<{
      name: string;
      city: string;
      address: string;
      lat: number;
      lng: number;
      diet: DietType;
      allergens: string[];
      budget: number;
    }>
  ) =>
    request<{ user: UserProfile }>(
      "/api/profile",
      { method: "PATCH", body: JSON.stringify(patch) },
      token
    ),

  searchRestaurants: (
    params: Record<string, string | number | boolean | undefined>,
    token?: string | null
  ) => {
    const qs = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
      if (val !== undefined && val !== "") qs.set(key, String(val));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{
      count: number;
      totalMatches: number;
      restaurants: RestaurantSummary[];
    }>(`/api/restaurants${suffix}`, {}, token);
  },

  getMenu: (
    restaurantId: string,
    onlySafe: boolean,
    token?: string | null
  ) =>
    request<MenuResponse>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${onlySafe ? "?only_safe=true" : ""}`,
      {},
      token
    ),

  getSuggestions: (token: string, localHour: number, limit = 4) =>
    request<SuggestionsResponse>(
      `/api/suggestions?local_hour=${encodeURIComponent(String(localHour))}&limit=${encodeURIComponent(String(limit))}`,
      {},
      token
    ),

  viewCart: (token: string) => request<CartView>("/api/cart", {}, token),

  addToCart: (token: string, dishId: string, quantity = 1) =>
    request<CartView>(
      "/api/cart/items",
      { method: "POST", body: JSON.stringify({ dishId, quantity }) },
      token
    ),

  updateCartItem: (token: string, dishId: string, quantity: number) =>
    request<CartView>(
      `/api/cart/items/${encodeURIComponent(dishId)}`,
      { method: "PATCH", body: JSON.stringify({ quantity }) },
      token
    ),

  removeCartItem: (token: string, dishId: string) =>
    request<CartView>(
      `/api/cart/items/${encodeURIComponent(dishId)}`,
      { method: "DELETE" },
      token
    ),

  clearCart: (token: string) =>
    request<CartView>("/api/cart", { method: "DELETE" }, token),

  previewOrder: (token: string) =>
    request<OrderPreview>("/api/orders/preview", { method: "POST" }, token),

  placeOrder: (
    token: string,
    confirmationId: string,
    confirmHighValue = false,
    payment?: {
      method: PaymentMethod;
      upiId?: string;
      cardLast4?: string;
      cardBrand?: string;
    }
  ) =>
    request<OrderRecord>(
      "/api/orders",
      {
        method: "POST",
        body: JSON.stringify({
          confirmationId,
          confirmHighValue,
          paymentMethod: payment?.method ?? "UPI",
          paymentDetails: payment
            ? {
                upiId: payment.upiId,
                cardLast4: payment.cardLast4,
                cardBrand: payment.cardBrand,
              }
            : undefined,
        }),
      },
      token
    ),

  placeAutopilotOrder: (
    token: string,
    payload: {
      dishId: string;
      quantity?: number;
      paymentMethod?: PaymentMethod;
    }
  ) =>
    request<OrderRecord>(
      "/api/orders/autopilot",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      token
    ),

  getWallet: (token: string) =>
    request<WalletSummary>("/api/wallet", {}, token),

  topUpWallet: (
    token: string,
    payload: {
      amount: number;
      method: "UPI" | "CARD";
      upiId?: string;
      cardLast4?: string;
      cardBrand?: string;
    }
  ) =>
    request<WalletSummary & { transaction: WalletTransaction }>(
      "/api/wallet/top-up",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
      token
    ),

  listOrders: (token: string) =>
    request<{ count: number; orders: OrderRecord[] }>("/api/orders", {}, token),

  trackOrder: (token: string, orderId: string) =>
    request<OrderRecord>(
      `/api/orders/${encodeURIComponent(orderId)}`,
      {},
      token
    ),

  cancelOrder: (token: string, orderId: string) =>
    request<OrderRecord>(
      `/api/orders/${encodeURIComponent(orderId)}/cancel`,
      { method: "POST" },
      token
    ),

  clearAgentSession: (token: string, sessionId: string) =>
    request<{ status: string }>(
      `/api/agent/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
      token
    ),
};

export type AgentSSEEvent =
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; trace: ToolTrace }
  | { type: "cart_updated"; cart: CartView }
  | { type: "order_updated"; order: OrderRecord }
  | { type: "token"; text: string }
  | { type: "done"; text: string; traces: ToolTrace[]; sessionId: string }
  | { type: "error"; code?: string; message: string };

export async function streamGenieChat(
  token: string,
  payload: {
    message: string;
    sessionId: string;
    localHour?: number;
    autopilot?: boolean;
  },
  onEvent: (event: AgentSSEEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch("/api/agent/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(
      res.status,
      body.error ?? "CHAT_FAILED",
      body.message ?? `Chat failed (${res.status})`
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const part of parts) {
      for (const line of part.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            const parsed = JSON.parse(line.slice(6)) as AgentSSEEvent;
            onEvent(parsed);
          } catch {
            // Skip malformed SSE frame
          }
        }
      }
    }
  }
}

export async function streamOrderUpdates(
  token: string,
  orderId: string,
  onUpdate: (order: OrderRecord) => void,
  signal: AbortSignal
): Promise<void> {
  const res = await fetch(
    `/api/orders/${encodeURIComponent(orderId)}/stream`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    }
  );
  if (!res.ok || !res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (!signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      for (const line of part.split("\n")) {
        if (line.startsWith("data: ")) {
          try {
            onUpdate(JSON.parse(line.slice(6)) as OrderRecord);
          } catch {
            // Skip malformed frame
          }
        }
      }
    }
  }
}
