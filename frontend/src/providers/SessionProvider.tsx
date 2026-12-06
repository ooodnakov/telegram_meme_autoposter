import {
  createContext,
  use,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SessionPayload } from "@/lib/api";
import { getPublicConfig } from "@/lib/config";
import {
  normalizeLanguage,
  translations,
  type SupportedLanguage,
  type TranslationKey,
} from "@/lib/i18n";
import { tgToast } from "@/lib/telegram-toast";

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

const SessionContext = createContext<SessionContextValue | null>(null);

function formatMessage(
  language: SupportedLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dictionary = translations[language] ?? translations.en;
  const template: string = dictionary[key] ?? translations.en[key];
  if (!params) {
    return template;
  }
  return Object.entries(params).reduce<string>(
    (message, [name, value]) => message.replace(`{${name}}`, String(value)),
    template,
  );
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const publicConfig = getPublicConfig();
  const [languageOverride, setLanguageOverride] = useState<SupportedLanguage | null>(null);

  const sessionQuery = useQuery<SessionPayload | null>({
    queryKey: ["session"],
    queryFn: api.getSession,
    retry: false,
  });

  const setLanguageMutation = useMutation({
    mutationFn: async (language: SupportedLanguage) => {
      await api.setLanguage(language);
      return language;
    },
    onSuccess: async (language) => {
      setLanguageOverride(language);
      await queryClient.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (err: Error) => {
      tgToast.error(err.message);
    },
  });

  const logoutMutation = useMutation({
    mutationFn: api.logout,
    onSuccess: async () => {
      setLanguageOverride(null);
      await queryClient.cancelQueries();
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== "session",
      });
      queryClient.setQueryData(["session"], null);
    },
    onError: (err: Error) => {
      tgToast.error(err.message);
    },
  });

  const session = sessionQuery.isError ? null : (sessionQuery.data ?? null);
  const error = useMemo<Error | null>(() => {
    if (sessionQuery.error instanceof Error) {
      return sessionQuery.error;
    }
    return sessionQuery.isError ? new Error("Unknown error") : null;
  }, [sessionQuery.error, sessionQuery.isError]);

  const language = normalizeLanguage(
    languageOverride ?? session?.language ?? publicConfig.defaultLanguage,
  );

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = language;
    }
  }, [language]);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      isLoading: sessionQuery.isLoading,
      error,
      isAuthenticated: Boolean(session),
      language,
      isUpdatingLanguage: setLanguageMutation.isPending,
      isLoggingOut: logoutMutation.isPending,
      t: (key, params) => formatMessage(language, key, params),
      setLanguage: async (nextLanguage) => {
        await setLanguageMutation.mutateAsync(nextLanguage);
      },
      logout: async () => {
        await logoutMutation.mutateAsync();
      },
      retrySession: async () => {
        await sessionQuery.refetch();
      },
    }),
    [error, language, logoutMutation, session, sessionQuery, setLanguageMutation],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionContextValue {
  const context = use(SessionContext);
  if (!context) {
    throw new Error("useSession must be used within SessionProvider");
  }
  return context;
}
