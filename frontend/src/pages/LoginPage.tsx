import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Languages, Moon, Sun } from "lucide-react";
import { api } from "@/lib/api";
import { getPublicConfig } from "@/lib/config";
import {
  translations,
  type SupportedLanguage,
  type TranslationKey,
} from "@/lib/i18n";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";

function TelegramPaperPlaneLogo() {
  return (
    <div
      aria-hidden="true"
      className="flex h-[120px] w-[120px] shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#4AA5F5] to-[#3390EC] shadow-[0_14px_32px_-10px_rgba(51,144,236,0.48)] dark:from-[#9D8CF0] dark:to-[#8774E1] dark:shadow-[0_14px_32px_-10px_rgba(135,116,225,0.45)]"
    >
      <svg
        viewBox="0 0 240 240"
        className="h-[120px] w-[120px]"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          fill="#FFFFFF"
          d="M54.9 118.4c35-15.2 58.3-25.3 70-30.2 33.3-13.9 40.3-16.3 44.8-16.4 1 0 3.2.2 4.7 1.4 1.2 1 1.5 2.3 1.7 3.3.2 1 .4 3.1.2 4.8-1.8 19-9.6 65.1-13.6 86.3-1.7 9-5 12-8.2 12.3-7 .6-12.3-4.6-19-9-10.6-6.9-16.5-11.2-26.8-18-11.9-7.8-4.2-12.1 2.6-19.1 1.8-1.8 32.5-29.8 33.1-32.3.1-.3.1-1.5-.6-2.1-.7-.6-1.7-.4-2.5-.2-1.1.2-17.9 11.4-50.6 33.5-4.8 3.3-9.1 4.9-13 4.8-4.3-.1-12.5-2.4-18.7-4.4-7.5-2.4-13.5-3.7-13-7.9.3-2.2 3.3-4.4 9.1-6.7z"
        />
      </svg>
    </div>
  );
}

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
    <div className="flex min-h-dvh flex-col bg-white text-text dark:bg-[#212121]">
      <header className="flex items-center justify-end gap-2 p-4 sm:p-6">
        <button
          type="button"
          onClick={() => setLocalLanguage(nextLanguage)}
          aria-label={`${tLocal("language")}: ${nextLanguage.toUpperCase()}`}
          className="tap-pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface-2 px-3.5 text-xs font-medium text-text transition-colors duration-150 hover:bg-hover"
        >
          <Languages className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
          <span>{activeLanguage.toUpperCase()}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isNight ? tLocal("switchToLight") : tLocal("switchToDark")}
          className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-border bg-surface-2 text-text transition-colors duration-150 hover:bg-hover"
        >
          {isNight ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </header>

      <main className="mx-auto flex w-full max-w-[408px] flex-1 flex-col items-center justify-center px-6 pb-20 text-center">
        <TelegramPaperPlaneLogo />

        <h1 className="mt-8 text-[28px] leading-[1.2] font-semibold tracking-[-0.02em] text-text sm:text-[32px]">
          {tLocal("loginTitle")}
        </h1>

        <p className="mt-3 max-w-[340px] text-[15px] leading-[1.45] text-text-secondary">
          {tLocal("loginSubtitle")}
        </p>

        <div className="mt-8 flex min-h-16 w-full flex-col items-center justify-center">
          <div
            ref={containerRef}
            className="flex min-h-[44px] items-center justify-center"
          />
          {isLoadingConfig ? (
            <p className="text-center text-sm text-text-secondary">
              {tLocal("loading")}
            </p>
          ) : !botUsername ? (
            <p
              role="alert"
              className="rounded-[14px] border border-danger/25 bg-danger-soft px-4 py-3 text-center text-[13.5px] font-medium text-danger-ink"
            >
              {tLocal("botUsernameNotConfigured")}
            </p>
          ) : null}
        </div>
      </main>
    </div>
  );
}

export default LoginPage;
