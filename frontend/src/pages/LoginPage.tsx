import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useSession } from "@/components/SessionProvider";
import { api } from "@/lib/api";
import { getPublicConfig } from "@/lib/config";

const LoginPage = () => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { t } = useSession();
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
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex min-h-screen max-w-5xl items-center px-6 py-12">
        <div className="grid w-full gap-10 rounded-[32px] border border-border/60 bg-card/80 p-8 shadow-2xl backdrop-blur-xl lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-6">
            <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15">
              <Send className="h-6 w-6 text-primary" />
            </div>
            <div className="space-y-3">
              <h1 className="text-4xl font-semibold tracking-tight">
                {t("loginTitle")}
              </h1>
              <p className="max-w-lg text-sm text-muted-foreground">
                {t("loginSubtitle")}
              </p>
            </div>
          </div>

          <div className="glass-card flex min-h-[320px] flex-col items-center justify-center gap-5 p-8">
            <div ref={containerRef} />
            {isLoadingConfig ? (
              <p className="text-center text-sm text-muted-foreground">
                {t("loading")}
              </p>
            ) : !botUsername ? (
              <p className="text-center text-sm text-destructive">
                {t("botUsernameNotConfigured")}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
