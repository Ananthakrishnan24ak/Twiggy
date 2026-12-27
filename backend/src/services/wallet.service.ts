import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users, walletTransactions } from "../db/schema.js";
import { AppError } from "../lib/errors.js";

export const MIN_TOP_UP_AMOUNT = 100;
export const MAX_TOP_UP_AMOUNT = 50_000;
export const MAX_WALLET_BALANCE = 200_000;

export interface WalletTransactionDTO {
  id: string;
  type: "TOP_UP" | "ORDER_PAYMENT" | "ORDER_REFUND";
  amount: number;
  balanceAfter: number;
  source: string;
  description: string;
  orderId: string | null;
  createdAt: string;
}

export interface WalletSummary {
  balance: number;
  transactions: WalletTransactionDTO[];
}

export type TopUpSourceInput = {
  amount: number;
  method: "UPI" | "CARD";
  upiId?: string;
  cardLast4?: string;
  cardBrand?: string;
};

type DbExecutor = Pick<typeof db, "select" | "insert" | "update">;

function toTxnDTO(row: typeof walletTransactions.$inferSelect): WalletTransactionDTO {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    source: row.source,
    description: row.description,
    orderId: row.orderId ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function maskUpiId(raw: string): string {
  const clean = raw.trim().toLowerCase();
  const atIndex = clean.indexOf("@");
  if (atIndex <= 0) return "***";
  const local = clean.slice(0, atIndex);
  const handle = clean.slice(atIndex + 1);
  const visiblePrefix = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visiblePrefix}***@${handle}`;
}

export function formatFundingSource(input: {
  method: "UPI" | "CARD";
  upiId?: string;
  cardLast4?: string;
  cardBrand?: string;
}): string {
  if (input.method === "UPI") {
    const clean = input.upiId?.trim().toLowerCase();
    return clean ? `UPI · ${maskUpiId(clean)}` : "UPI";
  }
  const brand = (input.cardBrand?.trim() || "Card").slice(0, 20);
  const last4 = input.cardLast4?.trim();
  return last4 ? `${brand} •••• ${last4}` : brand;
}

export function validateUpiId(raw?: string): string {
  const clean = (raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,64}@[a-z0-9]{2,32}$/i.test(clean)) {
    throw new AppError(
      400,
      "INVALID_UPI_ID",
      "Enter a valid UPI ID (for example, name@okaxis)."
    );
  }
  return clean;
}

export function validateCardLast4(raw?: string): string {
  const clean = (raw ?? "").trim();
  if (!/^\d{4}$/.test(clean)) {
    throw new AppError(
      400,
      "INVALID_CARD_DETAILS",
      "Valid card details are required."
    );
  }
  return clean;
}

export async function getWalletSummary(userId: string): Promise<WalletSummary> {
  const [userRow] = await db
    .select({ walletBalance: users.walletBalance })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!userRow) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found.");
  }

  const rows = await db
    .select()
    .from(walletTransactions)
    .where(eq(walletTransactions.userId, userId))
    .orderBy(desc(walletTransactions.createdAt))
    .limit(30);

  return {
    balance: userRow.walletBalance ?? 0,
    transactions: rows.map(toTxnDTO),
  };
}

export async function topUpWallet(
  userId: string,
  input: TopUpSourceInput
): Promise<WalletSummary & { transaction: WalletTransactionDTO }> {
  const amount = Math.round(input.amount);
  if (amount < MIN_TOP_UP_AMOUNT || amount > MAX_TOP_UP_AMOUNT) {
    throw new AppError(
      400,
      "INVALID_TOP_UP_AMOUNT",
      `Top-up amount must be between ₹${MIN_TOP_UP_AMOUNT} and ₹${MAX_TOP_UP_AMOUNT}.`
    );
  }

  const source =
    input.method === "UPI"
      ? formatFundingSource({
          method: "UPI",
          upiId: validateUpiId(input.upiId),
        })
      : formatFundingSource({
          method: "CARD",
          cardBrand: input.cardBrand,
          cardLast4: validateCardLast4(input.cardLast4),
        });

  const { updatedBalance, createdTxn } = await db.transaction(async (tx) => {
    const [userRow] = await tx
      .select({ walletBalance: users.walletBalance })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!userRow) {
      throw new AppError(404, "USER_NOT_FOUND", "User not found.");
    }

    const currentBalance = userRow.walletBalance ?? 0;
    const nextBalance = currentBalance + amount;

    if (nextBalance > MAX_WALLET_BALANCE) {
      throw new AppError(
        400,
        "WALLET_LIMIT_EXCEEDED",
        `Wallet balance cannot exceed ₹${MAX_WALLET_BALANCE.toLocaleString("en-IN")}.`
      );
    }

    const updated = await tx
      .update(users)
      .set({ walletBalance: nextBalance })
      .where(
        and(eq(users.id, userId), eq(users.walletBalance, currentBalance))
      )
      .returning({ walletBalance: users.walletBalance });

    if (updated.length === 0) {
      throw new AppError(
        409,
        "WALLET_CONFLICT",
        "Wallet balance changed. Please retry adding money."
      );
    }

    const [txn] = await tx
      .insert(walletTransactions)
      .values({
        userId,
        type: "TOP_UP",
        amount,
        balanceAfter: nextBalance,
        source,
        description: `Added money via ${source}`,
        orderId: null,
      })
      .returning();

    return { updatedBalance: nextBalance, createdTxn: txn };
  });

  const summary = await getWalletSummary(userId);
  return {
    balance: updatedBalance,
    transactions: summary.transactions,
    transaction: toTxnDTO(createdTxn),
  };
}

export async function chargeWalletTx(
  tx: DbExecutor,
  userId: string,
  amount: number,
  orderId: string,
  restaurantName: string
): Promise<number> {
  const [userRow] = await tx
    .select({ walletBalance: users.walletBalance })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!userRow) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found.");
  }

  const currentBalance = userRow.walletBalance ?? 0;
  if (currentBalance < amount) {
    const shortfall = amount - currentBalance;
    throw new AppError(
      409,
      "INSUFFICIENT_WALLET_BALANCE",
      `Insufficient Twiggy Wallet balance (₹${currentBalance} available, ₹${shortfall} short). Add money to your wallet or pick UPI / Card.`,
      { balance: currentBalance, required: amount, shortfall }
    );
  }

  const nextBalance = currentBalance - amount;
  const updated = await tx
    .update(users)
    .set({ walletBalance: nextBalance })
    .where(and(eq(users.id, userId), eq(users.walletBalance, currentBalance)))
    .returning({ walletBalance: users.walletBalance });

  if (updated.length === 0) {
    throw new AppError(
      409,
      "WALLET_CONFLICT",
      "Your wallet balance changed while placing the order. Please try again."
    );
  }

  await tx.insert(walletTransactions).values({
    userId,
    type: "ORDER_PAYMENT",
    amount,
    balanceAfter: nextBalance,
    source: "Twiggy Wallet",
    description: `Paid for order at ${restaurantName}`,
    orderId,
  });

  return nextBalance;
}

export async function refundWalletTx(
  tx: DbExecutor,
  userId: string,
  amount: number,
  orderId: string,
  restaurantName: string
): Promise<number> {
  const [userRow] = await tx
    .select({ walletBalance: users.walletBalance })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!userRow) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found.");
  }

  const currentBalance = userRow.walletBalance ?? 0;
  const nextBalance = currentBalance + amount;

  const updated = await tx
    .update(users)
    .set({ walletBalance: nextBalance })
    .where(and(eq(users.id, userId), eq(users.walletBalance, currentBalance)))
    .returning({ walletBalance: users.walletBalance });

  if (updated.length === 0) {
    throw new AppError(
      409,
      "WALLET_CONFLICT",
      "Wallet balance changed during refund. Please retry cancelling."
    );
  }

  await tx.insert(walletTransactions).values({
    userId,
    type: "ORDER_REFUND",
    amount,
    balanceAfter: nextBalance,
    source: "Twiggy Wallet",
    description: `Refund for cancelled order at ${restaurantName}`,
    orderId,
  });

  return nextBalance;
}
