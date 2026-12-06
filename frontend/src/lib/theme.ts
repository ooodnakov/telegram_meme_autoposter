export const THEME_STORAGE_KEY = "tap-theme";
export const THEME_SWITCHING_CLASS = "tap-theme-switching";
export const THEME_COLOR_LIGHT = "#FFFFFF";
export const THEME_COLOR_DARK = "#17212B";

let pendingThemeSwitchOuterFrame: number | null = null;
let pendingThemeSwitchInnerFrame: number | null = null;

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function readStoredTheme(): ThemePreference {
  if (typeof window === "undefined") {
    return "system";
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function persistTheme(theme: ThemePreference): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private-mode access errors.
  }
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function resolveTheme(
  preference: ThemePreference,
  systemTheme: ResolvedTheme = getSystemTheme(),
): ResolvedTheme {
  return preference === "system" ? systemTheme : preference;
}

export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  const hasRaf =
    typeof window !== "undefined" &&
    typeof window.requestAnimationFrame === "function";

  if (hasRaf && typeof window.cancelAnimationFrame === "function") {
    if (pendingThemeSwitchOuterFrame !== null) {
      window.cancelAnimationFrame(pendingThemeSwitchOuterFrame);
      pendingThemeSwitchOuterFrame = null;
    }
    if (pendingThemeSwitchInnerFrame !== null) {
      window.cancelAnimationFrame(pendingThemeSwitchInnerFrame);
      pendingThemeSwitchInnerFrame = null;
    }
  }

  root.classList.add(THEME_SWITCHING_CLASS);
  root.classList.toggle("dark", resolved === "dark");
  root.setAttribute("data-theme", resolved);
  root.style.colorScheme = resolved;

  const themeColor = resolved === "dark" ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
  let themeColorMeta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (!themeColorMeta && document.head) {
    themeColorMeta = document.createElement("meta");
    themeColorMeta.name = "theme-color";
    document.head.appendChild(themeColorMeta);
  }
  if (themeColorMeta) {
    themeColorMeta.removeAttribute("media");
    themeColorMeta.setAttribute("content", themeColor);
  }

  // Force a synchronous layout flush while transitions are suspended.
  void root.offsetHeight;

  if (hasRaf) {
    pendingThemeSwitchOuterFrame = window.requestAnimationFrame(() => {
      pendingThemeSwitchOuterFrame = null;
      pendingThemeSwitchInnerFrame = window.requestAnimationFrame(() => {
        pendingThemeSwitchInnerFrame = null;
        root.classList.remove(THEME_SWITCHING_CLASS);
      });
    });
  } else {
    root.classList.remove(THEME_SWITCHING_CLASS);
  }
}
