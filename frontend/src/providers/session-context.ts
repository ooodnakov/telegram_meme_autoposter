import { createContext, use } from "react";
import type { SessionPayload } from "@/lib/api";
import type { SupportedLanguage, TranslationKey } from "@/lib/i18n";

export interface SessionContextValue {
  session: SessionPayload | null;
  isLoading: boolean;
  error: Error | null;
  isAuthenticated: boolean;
  language: SupportedLanguage;
  isUpdatingLanguage: boolean;
  isLoggingOut: boolean;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  setLanguage: (language: SupportedLanguage) => Promise<void>;
  logout: () => Promise<void>;
  retrySession: () => Promise<void>;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function useSession(): SessionContextValue {
  const context = use(SessionContext);
  if (!context) {
    throw new Error("useSession must be used within SessionProvider");
  }
  return context;
}
