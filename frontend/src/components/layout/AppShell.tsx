import { Suspense, useState, type ReactNode } from "react";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Languages,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Search,
  Send,
  Sun,
  X,
} from "lucide-react";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import {
  MOBILE_TAB_ITEMS,
  NAV_GROUPS,
  NAV_ITEMS,
} from "@/components/layout/navigation";
import { LoadingState } from "@/components/ui/PageState";
import { SimpleTooltip } from "@/components/ui/Tooltip";
import { api } from "@/lib/api";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { cn } from "@/lib/utils";

export interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const {
    session,
    language,
    setLanguage,
    logout,
    isUpdatingLanguage,
    isLoggingOut,
    t,
  } = useSession();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const dashboardQuery = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
    staleTime: 30_000,
    retry: false,
  });

  const counts = dashboardQuery.data ?? null;
  const nextLanguage = language === "ru" ? "en" : "ru";
  const currentNav = NAV_ITEMS.find((item) => item.to === pathname);
  const displayName = session?.username
    ? `@${session.username}`
    : `#${session?.user_id ?? ""}`;
  const avatarInitial = (session?.username?.[0] ?? "A").toUpperCase();

  const renderNavList = (onNavigate?: () => void) => (
    <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label={t("navigationGroup")}>
      {NAV_GROUPS.map((group, groupIndex) => {
        const groupItems = NAV_ITEMS.filter((item) => item.group === group.id);
        return (
          <div key={group.id} className={groupIndex > 0 ? "mt-5" : undefined}>
            {group.labelKey ? (
              <div className="mb-1.5 px-2.5 text-xs font-medium text-text-secondary">
                {t(group.labelKey)}
              </div>
            ) : null}
            <ul className="space-y-0.5">
              {groupItems.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.to;
                const count =
                  item.countKey && counts ? counts[item.countKey] : undefined;
                const showBadge = typeof count === "number" && count > 0;

                return (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      onClick={onNavigate}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "flex h-9 items-center justify-between gap-2.5 rounded-[10px] px-2.5 text-sm font-medium transition-colors duration-150",
                        isActive
                          ? "bg-accent-soft text-accent"
                          : "text-text-secondary hover:bg-hover hover:text-text",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </span>
                      {showBadge ? (
                        <span
                          className={cn(
                            "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums",
                            item.countTone === "muted"
                              ? "bg-surface-2 text-text-secondary"
                              : "bg-accent text-accent-fg",
                          )}
                        >
                          {count > 999 ? "999+" : count}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  const renderProfileFooter = () => (
    <div className="space-y-2.5 border-t border-border p-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
          {avatarInitial}
        </div>
        <div className="min-w-0 flex-1">
          <p
            className="truncate text-sm font-medium text-text"
            title={displayName}
          >
            {displayName}
          </p>
          <p className="truncate text-xs text-text-secondary">{t("admin")}</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <SimpleTooltip
          content={
            resolvedTheme === "dark" ? t("switchToLight") : t("switchToDark")
          }
        >
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              resolvedTheme === "dark" ? t("switchToLight") : t("switchToDark")
            }
            className="tap-pressable inline-flex h-8 cursor-pointer items-center justify-center rounded-[8px] border border-border bg-surface-2 text-text-secondary hover:bg-hover hover:text-text"
          >
            {resolvedTheme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </SimpleTooltip>

        <SimpleTooltip content={`${t("language")}: ${nextLanguage.toUpperCase()}`}>
          <button
            type="button"
            disabled={isUpdatingLanguage}
            onClick={() => void setLanguage(nextLanguage).catch(() => undefined)}
            aria-label={`${t("language")}: ${nextLanguage.toUpperCase()}`}
            className="tap-pressable inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-[8px] border border-border bg-surface-2 px-2 text-xs font-medium text-text-secondary hover:bg-hover hover:text-text disabled:pointer-events-none disabled:opacity-45"
          >
            <Languages className="h-3.5 w-3.5 shrink-0" />
            <span>{language.toUpperCase()}</span>
          </button>
        </SimpleTooltip>

        <SimpleTooltip content={t("logout")}>
          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void logout().catch(() => undefined)}
            aria-label={t("logout")}
            className="tap-pressable inline-flex h-8 cursor-pointer items-center justify-center rounded-[8px] border border-border bg-surface-2 text-text-secondary hover:border-danger/25 hover:bg-danger-soft hover:text-danger-ink disabled:pointer-events-none disabled:opacity-45"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </SimpleTooltip>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh bg-bg text-text">
      {/* Desktop 256px left sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-border lg:bg-surface">
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-accent text-accent-fg">
            <Send className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-text">
              Meme Autoposter
            </p>
            <p className="truncate text-xs text-text-secondary">
              {t("adminPanel")}
            </p>
          </div>
        </div>

        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="tap-pressable flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-2 px-2.5 text-xs text-text-secondary hover:bg-hover hover:text-text"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              <span>{t("quickJump")}</span>
            </span>
            <kbd className="rounded-[5px] border border-border-strong bg-surface px-1.5 py-0.5 font-mono text-[10px] text-text-secondary">
              ⌘K
            </kbd>
          </button>
        </div>

        {renderNavList()}
        {renderProfileFooter()}
      </aside>

      {/* Mobile slide-over drawer (Base UI Dialog for role=dialog, aria-modal, Esc, focus trap & slide animation) */}
      <BaseDialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <BaseDialog.Portal>
          <BaseDialog.Backdrop className="tap-dialog-backdrop fixed inset-0 z-40 lg:hidden" />
          <BaseDialog.Popup
            aria-label={t("navigationGroup")}
            className="tap-drawer fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-border bg-surface text-text shadow-[var(--shadow-dialog)] focus-visible:outline-none lg:hidden"
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-accent text-accent-fg">
                  <Send className="h-4 w-4" />
                </div>
                <BaseDialog.Title className="text-sm font-semibold text-text">
                  Meme Autoposter
                </BaseDialog.Title>
              </div>
              <BaseDialog.Close
                aria-label={t("closeSidebar")}
                className="tap-pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-text-secondary hover:bg-hover hover:text-text"
              >
                <X className="h-4 w-4" />
              </BaseDialog.Close>
            </div>
            {renderNavList(() => setDrawerOpen(false))}
            {renderProfileFooter()}
          </BaseDialog.Popup>
        </BaseDialog.Portal>
      </BaseDialog.Root>

      {/* Main content column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-4 lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-label={t("openMenu")}
              onClick={() => setDrawerOpen(true)}
              className="tap-pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-text-secondary hover:bg-hover hover:text-text"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="truncate text-sm font-semibold text-text">
              {currentNav ? t(currentNav.labelKey) : "Meme Autoposter"}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t("commandPalette")}
              onClick={() => setPaletteOpen(true)}
              className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] text-text-secondary hover:bg-hover hover:text-text"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={
                resolvedTheme === "dark" ? t("switchToLight") : t("switchToDark")
              }
              onClick={toggleTheme}
              className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] text-text-secondary hover:bg-hover hover:text-text"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-5 pb-[calc(76px+env(safe-area-inset-bottom))] lg:px-6 lg:py-6 lg:pb-8">
          <div className="mx-auto w-full max-w-[1440px]">
            <ErrorBoundary resetKey={pathname}>
              <Suspense fallback={<LoadingState label={t("loading")} />}>
                {children}
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* Mobile Telegram bottom tab bar */}
      <nav
        aria-label={t("navigationGroup")}
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {MOBILE_TAB_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.to;
          const count = item.countKey && counts ? counts[item.countKey] : 0;

          return (
            <Link
              key={item.to}
              to={item.to}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative flex h-[56px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium",
                isActive ? "text-accent" : "text-text-secondary",
              )}
            >
              <span className="relative">
                <Icon className="h-5 w-5" />
                {count > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 inline-flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-medium leading-4 text-accent-fg tabular-nums">
                    {count > 99 ? "99+" : count}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate">{t(item.labelKey)}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex h-[56px] cursor-pointer flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium text-text-secondary"
        >
          <MoreHorizontal className="h-5 w-5" />
          <span>{t("more")}</span>
        </button>
      </nav>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        counts={counts}
      />
    </div>
  );
}
