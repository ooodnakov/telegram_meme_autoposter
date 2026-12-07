import "@testing-library/jest-dom";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

configure({ asyncUtilTimeout: 4000 });

afterEach(async () => {
  cleanup();
  const { resetOptimisticModerationStore } = await import(
    "@/lib/optimistic-moderation"
  );
  const { resetLiveStreamStore } = await import("@/hooks/useLiveStream");
  resetOptimisticModerationStore();
  resetLiveStreamStore();
});

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

if (
  typeof window.localStorage === "undefined" ||
  typeof window.localStorage.clear !== "function"
) {
  Object.defineProperty(window, "localStorage", {
    writable: true,
    configurable: true,
    value: createMemoryStorage(),
  });
}

Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});

if (typeof globalThis.ResizeObserver === "undefined") {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub;
}

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  Object.defineProperty(window, "PointerEvent", {
    writable: true,
    configurable: true,
    value: window.MouseEvent,
  });
}

window.scrollTo = () => {};
