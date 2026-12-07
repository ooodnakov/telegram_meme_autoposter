import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChartPalette } from "@/components/charts/chartPalette";
import {
  applyThemeToDocument,
  THEME_STORAGE_KEY,
  THEME_SWITCHING_CLASS,
} from "@/lib/theme";
import { ThemedToaster, ThemeProvider } from "@/providers/ThemeProvider";
import { useTheme } from "@/providers/theme-context";
import { tgToast } from "@/lib/telegram-toast";

const toasterSpy = vi.hoisted(() => vi.fn());
const toastCustomSpy = vi.hoisted(() => vi.fn());
const toastDismissSpy = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  Toaster: (props: Record<string, unknown>) => {
    toasterSpy(props);
    return null;
  },
  toast: {
    custom: toastCustomSpy,
    dismiss: toastDismissSpy,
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
    toastCustomSpy.mockReset();
    toastDismissSpy.mockReset();
    window.localStorage.clear();
    document.documentElement.classList.remove("dark", THEME_SWITCHING_CLASS);
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.lang = "en";
    document.documentElement.style.colorScheme = "";
    document.querySelectorAll('meta[name="theme-color"]').forEach((el) => el.remove());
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
    expect(getChartPalette("dark").accent).toBe("#8774E1");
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

  it("renders ThemedToaster with Telegram custom-toast configuration and resolved theme", () => {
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
        theme: "dark",
        toastOptions: { className: "font-sans" },
      }),
    );
    expect(toasterSpy.mock.calls.at(-1)?.[0]).not.toHaveProperty("richColors");

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));

    expect(toasterSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        position: "bottom-right",
        mobileOffset: { bottom: "5rem" },
        theme: "light",
        toastOptions: { className: "font-sans" },
      }),
    );
  });

  it("renders authentic Telegram-message notification toasts via toast.custom with avatar, title, HH:MM timestamp, and preview", () => {
    toastCustomSpy.mockReturnValue("toast-42");

    tgToast.action("Опубликовано", {
      source: "rand2ch",
      description: "Видео",
      intent: "publish",
    });

    expect(toastCustomSpy).toHaveBeenCalledTimes(1);
    const renderToast = toastCustomSpy.mock.calls[0][0] as (
      id: string | number,
    ) => React.ReactElement;

    const { container, unmount } = render(renderToast("toast-42"));

    const card = screen.getByTestId("tg-toast");
    expect(card).toHaveAttribute("data-intent", "publish");
    expect(card).toHaveAttribute("role", "status");
    expect(screen.getByText("Опубликовано")).toBeInTheDocument();
    expect(screen.getByText("rand2ch")).toHaveClass("text-tg-link");
    expect(screen.getByText("Видео")).toBeInTheDocument();

    const timeEl = container.querySelector("time");
    expect(timeEl?.textContent).toMatch(/^\d{2}:\d{2}$/);
    expect(container.querySelector(".h-10.w-10.rounded-full")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(toastDismissSpy).toHaveBeenCalledWith("toast-42");
    unmount();

    // Error toast renders assertive alert role with error intent & honors document.lang for dismiss aria-label
    document.documentElement.lang = "ru";
    tgToast.error("Action failed", { description: "Storage offline" });
    const renderErrorToast = toastCustomSpy.mock.calls[1][0] as (
      id: string | number,
    ) => React.ReactElement;
    render(renderErrorToast("toast-err"));

    const errorCard = screen.getByTestId("tg-toast");
    expect(errorCard).toHaveAttribute("data-intent", "error");
    expect(errorCard).toHaveAttribute("role", "alert");
    expect(screen.getByText("Action failed")).toBeInTheDocument();
    expect(screen.getByText("Storage offline")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Закрыть уведомление" }),
    ).toBeInTheDocument();
  });

  it("dynamically syncs meta[name='theme-color'] between #FFFFFF (Day) and #212121 (Night)", () => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = "#212121";
    document.head.appendChild(meta);

    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(
      document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    ).toBe("#212121");

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));

    expect(
      document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    ).toBe("#FFFFFF");

    fireEvent.click(screen.getByRole("button", { name: "Set dark" }));

    expect(
      document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    ).toBe("#212121");
  });

  it("renders Telegram toast action button, dismisses on click, and guards against double clicks", () => {
    toastCustomSpy.mockReturnValue("toast-undo-1");
    const onUndo = vi.fn();

    tgToast.action("Sent to batch", {
      source: "@memes",
      description: "Funny pic",
      intent: "batch",
      duration: 6000,
      action: {
        label: "Undo",
        onClick: onUndo,
      },
    });

    expect(toastCustomSpy).toHaveBeenCalledWith(expect.any(Function), {
      duration: 6000,
    });
    const renderToast = toastCustomSpy.mock.calls[0][0] as (
      id: string | number,
    ) => React.ReactElement;
    render(renderToast("toast-undo-1"));

    const undoButton = screen.getByRole("button", { name: "Undo" });
    expect(undoButton).toHaveClass("text-tg-link", "font-semibold");

    fireEvent.click(undoButton);
    fireEvent.click(undoButton);

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(toastDismissSpy).toHaveBeenCalledWith("toast-undo-1");
  });
});
