import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Moon, Send, Sun } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { api } from "@/lib/api";
import { getPublicConfig } from "@/lib/config";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";

export function LoginPage() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { t } = useSession();
  const { resolvedTheme, toggleTheme } = useTheme();
  const initialConfig = getPublicConfig();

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

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-text">
      <div className="flex items-center justify-end p-4 sm:p-6">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={
            resolvedTheme === "dark" ? t("switchToLight") : t("switchToDark")
          }
        >
          {resolvedTheme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </Button>
      </div>

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-16">
        <Card>
          <CardContent className="space-y-6 p-6 sm:p-8">
            <div className="space-y-3 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] bg-accent text-accent-fg">
                <Send className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-2xl font-semibold tracking-[-0.02em] text-text">
                  {t("loginTitle")}
                </h1>
                <p className="text-sm leading-5 text-text-secondary">
                  {t("loginSubtitle")}
                </p>
              </div>
            </div>

            <div className="flex min-h-24 flex-col items-center justify-center rounded-[12px] border border-border bg-surface-2 px-4 py-6">
              <div ref={containerRef} />
              {isLoadingConfig ? (
                <p className="text-center text-sm text-text-secondary">
                  {t("loading")}
                </p>
              ) : !botUsername ? (
                <p className="text-center text-sm text-danger-ink">
                  {t("botUsernameNotConfigured")}
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default LoginPage;
