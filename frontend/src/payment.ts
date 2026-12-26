export function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "Mastercard";
  if (/^(60|65|81|82|508)/.test(digits)) return "RuPay";
  if (/^3[47]/.test(digits)) return "Amex";
  return "Card";
}

export function formatCardNumber(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 16);
  return digits.replace(/(.{4})/g, "$1 ").trim();
}

export function formatExpiry(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function validateUpiHandle(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "Enter your UPI ID (for example, name@okaxis).";
  if (!/^[a-z0-9._-]{2,64}@[a-z0-9]{2,32}$/i.test(clean)) {
    return "Enter a valid UPI ID like name@okaxis or 9876543210@ybl.";
  }
  return null;
}

export function validateCardInputs(
  cardNumber: string,
  expiry: string,
  cvv: string
): { error: string } | { cardLast4: string; cardBrand: string } {
  const digits = cardNumber.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 16) {
    return { error: "Enter a valid 13 to 16-digit card number." };
  }

  const expiryMatch = /^(\d{2})\/(\d{2})$/.exec(expiry.trim());
  if (!expiryMatch) {
    return { error: "Enter expiry date as MM/YY." };
  }
  const month = Number(expiryMatch[1]);
  const year = 2000 + Number(expiryMatch[2]);
  if (month < 1 || month > 12) {
    return { error: "Enter a valid expiry month (01–12)." };
  }
  const now = new Date();
  const endOfExpiryMonth = new Date(year, month, 0, 23, 59, 59);
  if (endOfExpiryMonth < now) {
    return { error: "This card appears to be expired." };
  }

  const cvvDigits = cvv.replace(/\D/g, "");
  if (cvvDigits.length < 3 || cvvDigits.length > 4) {
    return { error: "Enter a 3 or 4-digit CVV." };
  }

  return {
    cardLast4: digits.slice(-4),
    cardBrand: detectCardBrand(digits),
  };
}

export function formatRupees(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}
