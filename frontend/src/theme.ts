export type ThemeMode = "light" | "dark" | "auto";

const STORAGE_KEY = "twiggy_theme_mode";

export function readStoredThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "auto") {
      return raw;
    }
  } catch {
    // Ignore storage errors (e.g. strict privacy mode)
  }
  return "auto";
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function isDarkForTime(hour: number): boolean {
  // Warm daytime light theme 6:00 AM - 5:59 PM; dark theme 6:00 PM - 5:59 AM.
  return hour >= 18 || hour < 6;
}

export function resolveIsDark(mode: ThemeMode, hour: number): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return isDarkForTime(hour);
}
