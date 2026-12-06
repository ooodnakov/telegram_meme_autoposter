import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Languages, Moon, Send, Sun } from "lucide-react";
import { TelegramAvatar } from "@/components/ui/TelegramAvatar";
import { api } from "@/lib/api";
import { getPublicConfig } from "@/lib/config";
import {
  translations,
  type SupportedLanguage,
  type TranslationKey,
} from "@/lib/i18n";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";

export function LoginPage() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { language: sessionLanguage } = useSession();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [localLanguage, setLocalLanguage] = useState<SupportedLanguage | null>(null);
  const initialConfig = getPublicConfig();

  const activeLanguage = localLanguage ?? sessionLanguage;
  const nextLanguage: SupportedLanguage = activeLanguage === "ru" ? "en" : "ru";
  const tLocal = (key: TranslationKey): string =>
    translations[activeLanguage][key] ?? translations.en[key];

  const configQuery = useQuery({
    queryKey: ["public-config"],
    queryFn: api.getPublicConfig,
    enabled: !initialConfig.botUsername,
    retry: false,
  });

  const botUsername =
    initialConfig.botUsername ||
    configQuery.data?.botUsername?.trim() ||
    configQuery.data?.bot_username?.trim() ||
    undefined;

  useEffect(() => {
    const container = containerRef.current;
    if (!botUsername || !container) {
      return;
    }

    container.innerHTML = "";
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.setAttribute("data-telegram-login", botUsername);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-auth-url", `${window.location.origin}/auth`);
    script.setAttribute("data-request-access", "write");
    container.appendChild(script);

    return () => {
      container.innerHTML = "";
    };
  }, [botUsername]);

  const isLoadingConfig = !botUsername && configQuery.isLoading;
  const isNight = resolvedTheme === "dark";

  return (
    <div className="tg-wallpaper flex min-h-dvh flex-col text-text">
      <div className="flex items-center justify-end gap-2 p-4 sm:p-6">
        <button
          type="button"
          onClick={() => setLocalLanguage(nextLanguage)}
          aria-label={`${tLocal("language")}: ${nextLanguage.toUpperCase()}`}
          className="tg-inline-btn !h-9 px-3 text-xs"
        >
          <Languages className="h-3.5 w-3.5 shrink-0" />
          <span>{activeLanguage.toUpperCase()}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isNight ? tLocal("switchToLight") : tLocal("switchToDark")}
          className="tg-inline-btn !h-9 !w-9 !p-0"
        >
          {isNight ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center justify-center px-4 pb-16">
        <div className="w-full rounded-[18px] border border-border bg-surface px-6 py-8 text-center shadow-[var(--shadow-dialog)] sm:px-8 sm:py-10">
          <div className="flex justify-center">
            <TelegramAvatar
              color="blue"
              size="xl"
              icon={Send}
              iconClassName="-translate-x-0.5 translate-y-0.5"
            />
          </div>

          <h1 className="mt-6 text-[22px] leading-tight font-semibold tracking-[-0.02em] text-text sm:text-[24px]">
            {tLocal("loginTitle")}
          </h1>
          <p className="mt-2 text-[14px] leading-5 text-text-secondary">
            {tLocal("loginSubtitle")}
          </p>

          <div className="mt-7 flex min-h-20 flex-col items-center justify-center rounded-[14px] border border-border bg-surface-2/80 px-4 py-5">
            <div ref={containerRef} className="flex items-center justify-center" />
            {isLoadingConfig ? (
              <p className="text-center text-sm text-text-secondary">
                {tLocal("loading")}
              </p>
            ) : !botUsername ? (
              <p className="text-center text-sm text-danger-ink">
                {tLocal("botUsernameNotConfigured")}
              </p>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}

export default LoginPage;
