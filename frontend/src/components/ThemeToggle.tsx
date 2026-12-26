import React from "react";
import { Clock, Moon, Sun } from "lucide-react";
import type { ThemeMode } from "../theme";

interface ThemeToggleProps {
  mode: ThemeMode;
  resolvedDark: boolean;
  onChange: (next: ThemeMode) => void;
}

export function ThemeToggle({
  mode,
  resolvedDark,
  onChange,
}: ThemeToggleProps) {
  const options: Array<{
    id: ThemeMode;
    label: string;
    title: string;
    icon: React.ReactNode;
  }> = [
    {
      id: "light",
      label: "Light",
      title: "Light mode",
      icon: <Sun className="h-3.5 w-3.5" />,
    },
    {
      id: "dark",
      label: "Dark",
      title: "Dark mode",
      icon: <Moon className="h-3.5 w-3.5" />,
    },
    {
      id: "auto",
      label: "Auto",
      title: `Auto by time (currently ${resolvedDark ? "dark" : "light"} · Light 6 AM–6 PM, Dark 6 PM–6 AM)`,
      icon: <Clock className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <div
      role="group"
      aria-label="Theme mode"
      className="inline-flex items-center rounded-lg border border-ink/12 bg-surface-subtle p-0.5 shrink-0"
    >
      {options.map((opt) => {
        const active = mode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            aria-label={opt.title}
            title={opt.title}
            onClick={() => onChange(opt.id)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
              active
                ? "bg-surface text-ink shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            {opt.icon}
            <span className="hidden sm:inline">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
