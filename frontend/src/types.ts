export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  walletBalance?: number;
  createdAt?: string;
}

export type PaymentMethod = "WALLET" | "UPI" | "CARD";
export type PaymentStatus = "PAID" | "REFUNDED";
export type WalletTxnType = "TOP_UP" | "ORDER_PAYMENT" | "ORDER_REFUND";

export interface WalletTransaction {
  id: string;
  type: WalletTxnType;
  amount: number;
  balanceAfter: number;
  source: string;
  description: string;
  orderId: string | null;
  createdAt: string;
}

export interface WalletSummary {
  balance: number;
  transactions: WalletTransaction[];
}

export interface SampleDish {
  id: string;
  name: string;
  price: number;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  etaMinutes: number;
  rating: number;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm: number;
  travelMinutes: number;
  estimatedEtaMinutes: number;
  minDishPrice: number | null;
  matchingDishCount: number;
  sampleDishes: SampleDish[];
}

export interface MenuDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  etaMinutes: number;
  rating: number;
  isSafe: boolean;
  safetyReasons: string[];
}

export interface MenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    rating: number;
    openHours: string;
    isOpen: boolean;
    priceBand: number;
    distanceKm: number;
    travelMinutes: number;
  };
  dishCount: number;
  dishes: MenuDish[];
}

export interface CartItem {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  vegType: string;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  prepMinutes: number;
}

export interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    distanceKm: number;
    travelMinutes: number;
  } | null;
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  etaMinutes: number | null;
  exceedsUserBudget: boolean;
  requiresHighValueConfirm: boolean;
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  restaurant: CartView["restaurant"];
  deliveryAddress: string;
  items: CartItem[];
  itemCount: number;
  totalAmount: number;
  etaMinutes: number;
  exceedsUserBudget: boolean;
  requiresHighValueConfirm: boolean;
  warnings: string[];
}

export type TrafficLevel = "CLEAR" | "MODERATE" | "HEAVY";

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface OrderTracking {
  progress: number;
  riderLocation: LatLngPoint;
  trafficLevel: TrafficLevel;
  trafficDelayMinutes: number;
  trafficMessage: string;
  adjustedEtaMinutes: number;
  phaseLabel: string;
}

export interface OrderRecord {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  elapsedSeconds?: number;
  totalAmount: number;
  etaMinutes: number;
  deliveryAddress: string;
  paymentMethod?: PaymentMethod;
  paymentLabel?: string;
  paymentStatus?: PaymentStatus;
  restaurantLocation?: LatLngPoint;
  deliveryLocation?: LatLngPoint;
  tracking?: OrderTracking;
  canCancel?: boolean;
  createdAt: string;
  cancelledAt: string | null;
  items: {
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }[];
}

export interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  errorCode?: string;
  durationMs: number;
  summary: string;
  resultPreview?: unknown;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "order_update";
  text: string;
  traces: ToolTrace[];
  pendingTool?: string | null;
  error?: string | null;
  orderUpdate?: {
    orderId: string;
    restaurantName: string;
    status: OrderStatus;
    etaMinutes: number;
    phaseLabel: string;
  };
}

export interface McpToolInfo {
  name: string;
  title: string;
  description: string;
  guardrail: string;
  inputs: string[];
}

export interface McpInfoResponse {
  endpoint: string;
  transport: string;
  auth: string;
  tools: McpToolInfo[];
}

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export const COMMON_ALLERGENS = [
  "peanut",
  "dairy",
  "gluten",
  "tree_nut",
  "shellfish",
  "soy",
  "egg",
  "sesame",
  "fish",
] as const;

export interface DishSuggestion {
  dishId: string;
  name: string;
  restaurantId: string;
  restaurantName: string;
  cuisine: string;
  price: number;
  prepMinutes: number;
  etaMinutes: number;
  distanceKm: number;
  rating: number;
  restaurantRating: number;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  openHours: string;
}

export interface SuggestionsResponse {
  period: "breakfast" | "lunch" | "evening_snack" | "dinner" | "late_night";
  label: string;
  heading: string;
  hour: number;
  suggestions: DishSuggestion[];
}
