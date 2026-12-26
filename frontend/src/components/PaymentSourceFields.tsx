import React from "react";
import { detectCardBrand, formatCardNumber, formatExpiry } from "../payment";

const UPI_HANDLES = ["@okaxis", "@okhdfcbank", "@ybl", "@ibl"] as const;

interface UpiFieldsProps {
  upiId: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function UpiFields({
  upiId,
  onChange,
  disabled = false,
  compact = false,
}: UpiFieldsProps) {
  function applyHandle(suffix: string) {
    const local = upiId.split("@")[0].replace(/[^a-zA-Z0-9._-]/g, "");
    const base = local || "foodie";
    onChange(`${base}${suffix}`);
  }

  return (
    <div className="space-y-2">
      <div>
        <label className="block text-[11px] font-medium text-muted">
          UPI ID
        </label>
        <input
          type="text"
          inputMode="email"
          disabled={disabled}
          value={upiId}
          onChange={(e) => onChange(e.target.value)}
          placeholder="name@okaxis"
          autoComplete="off"
          className={`mt-1 w-full rounded-lg border border-ink/15 bg-surface px-3 ${
            compact ? "py-1.5 text-xs" : "py-2 text-sm"
          } font-mono text-ink placeholder:text-subtle focus:border-accent focus:outline-none disabled:opacity-50`}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {UPI_HANDLES.map((suffix) => (
          <button
            key={suffix}
            type="button"
            disabled={disabled}
            onClick={() => applyHandle(suffix)}
            className="rounded-md border border-ink/12 bg-surface px-2 py-1 font-mono text-[11px] text-muted hover:border-ink/30 hover:text-ink whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
          >
            {suffix}
          </button>
        ))}
      </div>
    </div>
  );
}

interface CardFieldsProps {
  cardNumber: string;
  expiry: string;
  cvv: string;
  cardHolder?: string;
  showHolder?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onCardNumberChange: (value: string) => void;
  onExpiryChange: (value: string) => void;
  onCvvChange: (value: string) => void;
  onCardHolderChange?: (value: string) => void;
}

export function CardFields({
  cardNumber,
  expiry,
  cvv,
  cardHolder = "",
  showHolder = false,
  disabled = false,
  compact = false,
  onCardNumberChange,
  onExpiryChange,
  onCvvChange,
  onCardHolderChange,
}: CardFieldsProps) {
  const digits = cardNumber.replace(/\D/g, "");
  const brand = digits.length >= 2 ? detectCardBrand(digits) : null;
  const inputCls = `mt-1 w-full rounded-lg border border-ink/15 bg-surface px-3 ${
    compact ? "py-1.5 text-xs" : "py-2 text-sm"
  } text-ink placeholder:text-subtle focus:border-accent focus:outline-none disabled:opacity-50`;

  return (
    <div className="space-y-2.5">
      <div>
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-medium text-muted">
            Card number
          </label>
          {brand && (
            <span className="text-[11px] font-medium text-muted">{brand}</span>
          )}
        </div>
        <input
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={cardNumber}
          onChange={(e) => onCardNumberChange(formatCardNumber(e.target.value))}
          placeholder="4242 4242 4242 4242"
          autoComplete="off"
          className={`${inputCls} font-mono tabular-nums`}
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-medium text-muted">
            Expiry (MM/YY)
          </label>
          <input
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={expiry}
            onChange={(e) => onExpiryChange(formatExpiry(e.target.value))}
            placeholder="09/29"
            autoComplete="off"
            className={`${inputCls} font-mono tabular-nums`}
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-muted">
            CVV
          </label>
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            disabled={disabled}
            value={cvv}
            onChange={(e) => onCvvChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="•••"
            autoComplete="off"
            className={`${inputCls} font-mono tabular-nums`}
          />
        </div>
      </div>

      {showHolder && onCardHolderChange && (
        <div>
          <label className="block text-[11px] font-medium text-muted">
            Name on card
          </label>
          <input
            type="text"
            disabled={disabled}
            value={cardHolder}
            onChange={(e) => onCardHolderChange(e.target.value)}
            placeholder="Cardholder name"
            autoComplete="off"
            className={inputCls}
          />
        </div>
      )}
    </div>
  );
}
