import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChartPalette } from "@/components/charts/EChart";
import {
  applyThemeToDocument,
  THEME_STORAGE_KEY,
  THEME_SWITCHING_CLASS,
} from "@/lib/theme";
import { ThemedToaster, ThemeProvider, useTheme } from "@/providers/ThemeProvider";

const toasterSpy = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  Toaster: (props: Record<string, unknown>) => {
    toasterSpy(props);
    return null;
  },
}));

function ThemeProbe() {
  const { theme, resolvedTheme, setTheme, toggleTheme } = useTheme();
  return (
    <div>
      <span data-testid="pref">{theme}</span>
      <span data-testid="resolved">{resolvedTheme}</span>
      <button type="button" onClick={() => setTheme("dark")}>
        Set dark
      </button>
      <button type="button" onClick={() => setTheme("light")}>
        Set light
      </button>
      <button type="button" onClick={() => setTheme("system")}>
        Set system
      </button>
      <button type="button" onClick={toggleTheme}>
        Toggle
      </button>
    </div>
  );
}

describe("ThemeProvider and Day/Night persistence", () => {
  let mediaListeners: Array<(event: MediaQueryListEvent) => void> = [];
  let systemPrefersDark = false;

  beforeEach(() => {
    toasterSpy.mockReset();
    window.localStorage.clear();
    document.documentElement.classList.remove("dark", THEME_SWITCHING_CLASS);
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.colorScheme = "";
    mediaListeners = [];
    systemPrefersDark = false;

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: query.includes("dark") ? systemPrefersDark : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
          mediaListeners.push(listener);
        },
        removeEventListener: (_event: string, listener: (e: MediaQueryListEvent) => void) => {
          mediaListeners = mediaListeners.filter((item) => item !== listener);
        },
        dispatchEvent: () => false,
      }),
    });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("reads persisted preference and syncs DOM classes, attributes, and colorScheme", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("pref")).toHaveTextContent("dark");
    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));

    expect(screen.getByTestId("pref")).toHaveTextContent("light");
    expect(screen.getByTestId("resolved")).toHaveTextContent("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("tracks OS color scheme changes when preference is system", () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("pref")).toHaveTextContent("system");
    expect(screen.getByTestId("resolved")).toHaveTextContent("light");

    act(() => {
      systemPrefersDark = true;
      for (const listener of mediaListeners) {
        listener({ matches: true } as MediaQueryListEvent);
      }
    });

    expect(screen.getByTestId("resolved")).toHaveTextContent("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("provides authentic Telegram Day and Night palettes for ECharts", () => {
    expect(getChartPalette("light").accent).toBe("#3390EC");
    expect(getChartPalette("dark").accent).toBe("#4EA4F6");
  });

  it("applies tap-theme-switching synchronously and clears it after two animation frames", () => {
    const queuedFrames: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback: FrameRequestCallback) => {
        queuedFrames.push(callback);
        return queuedFrames.length;
      });
    const cafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});

    try {
      applyThemeToDocument("dark");

      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
      expect(
        document.documentElement.classList.contains(THEME_SWITCHING_CLASS),
      ).toBe(true);
      expect(queuedFrames).toHaveLength(1);

      // First rAF schedules second rAF; guard stays active during paint frame
      queuedFrames.shift()?.(16);
      expect(
        document.documentElement.classList.contains(THEME_SWITCHING_CLASS),
      ).toBe(true);
      expect(queuedFrames).toHaveLength(1);

      // Second rAF removes guard so normal interactions animate again
      queuedFrames.shift()?.(32);
      expect(
        document.documentElement.classList.contains(THEME_SWITCHING_CLASS),
      ).toBe(false);
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });

  it("renders ThemedToaster with partygames richColors configuration and resolved theme", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");

    render(
      <ThemeProvider>
        <ThemeProbe />
        <ThemedToaster />
      </ThemeProvider>,
    );

    expect(toasterSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        position: "bottom-right",
        mobileOffset: { bottom: "5rem" },
        richColors: true,
        theme: "dark",
        toastOptions: { className: "font-sans" },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));

    expect(toasterSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        position: "bottom-right",
        mobileOffset: { bottom: "5rem" },
        richColors: true,
        theme: "light",
        toastOptions: { className: "font-sans" },
      }),
    );
  });
});
