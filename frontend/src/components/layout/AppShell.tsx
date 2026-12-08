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
  Settings2,
  Sun,
  X,
} from "lucide-react";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import {
  getNavItemByPath,
  MOBILE_TAB_ITEMS,
  NAV_ITEMS,
  type NavItemConfig,
} from "@/components/layout/navigation";
import { LoadingState } from "@/components/ui/PageState";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import { Switch } from "@/components/ui/Switch";
import { TelegramAvatar } from "@/components/ui/TelegramAvatar";
import { api, type DashboardSummary } from "@/lib/api";
import { useLiveStream } from "@/hooks/useLiveStream";
import { parseDateTimeValue } from "@/lib/datetime";
import type { TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/theme-context";

export interface AppShellProps {
  children: ReactNode;
}

type ChatFolderId = "all" | "moderation" | "operations" | "analytics";

function formatShortTime(value?: string | null): string | null {
  const parsed = parseDateTimeValue(value);
  if (!parsed) {
    return null;
  }
  const hours = String(parsed.getHours()).padStart(2, "0");
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function getChatPreview(
  item: NavItemConfig,
  counts: DashboardSummary | null,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): { subtitle: string; timeHint?: string } {
  if (counts) {
    switch (item.to) {
      case "/": {
        const publishedToday = counts.daily?.publish_events;
        if (typeof publishedToday === "number" && publishedToday > 0) {
          return {
            subtitle: t("navPreviewDashboardToday", { count: publishedToday }),
          };
        }
        return { subtitle: t(item.previewKey) };
      }
      case "/suggestions":
        return {
          subtitle:
            counts.suggestions_count > 0
              ? t("navPreviewSuggestionsCount", { count: counts.suggestions_count })
              : t("noSuggestions"),
        };
      case "/posts":
        return {
          subtitle:
            counts.posts_count > 0
              ? t("navPreviewPostsCount", { count: counts.posts_count })
              : t("allReviewed"),
        };
      case "/batch":
        return {
          subtitle:
            counts.batch_count > 0
              ? t("navPreviewBatchCount", { count: counts.batch_count })
              : t("noBatch"),
        };
      case "/queue": {
        const nextTime = formatShortTime(counts.next_scheduled_at);
        return {
          subtitle: nextTime
            ? t("navPreviewQueueNext", { time: nextTime })
            : t("scheduledMessages"),
          timeHint: nextTime ?? undefined,
        };
      }
      case "/trash":
        return {
          subtitle:
            counts.trash_count > 0
              ? t("navPreviewTrashCount", { count: counts.trash_count })
              : t("noTrash"),
        };
      default:
        break;
    }
  }

  return { subtitle: t(item.previewKey) };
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
  const { resolvedTheme, setTheme, toggleTheme } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeFolder, setActiveFolder] = useState<ChatFolderId>("all");

  const dashboardQuery = useQuery({
    queryKey: ["dashboard"],
    queryFn: api.getDashboard,
    staleTime: 30_000,
    retry: false,
  });

  useLiveStream(Boolean(session), { isOnPostsPage: pathname === "/posts" });

  const counts = dashboardQuery.data ?? null;
  const nextLanguage = language === "ru" ? "en" : "ru";
  const currentNav = getNavItemByPath(pathname);
  const currentPreview = currentNav ? getChatPreview(currentNav, counts, t) : null;
  const displayName = session?.username
    ? `@${session.username}`
    : `#${session?.user_id ?? ""}`;
  const avatarInitial = (session?.username?.[0] ?? "A").toUpperCase();
  const isNight = resolvedTheme === "dark";

  const moderationUnread =
    (counts?.suggestions_count ?? 0) + (counts?.posts_count ?? 0);
  const publishingUnread =
    (counts?.batch_count ?? 0) + (counts?.scheduled_count ?? 0);

  const chatFolders: ReadonlyArray<{
    id: ChatFolderId;
    label: string;
    unread?: number;
  }> = [
    { id: "all", label: language === "ru" ? "Все" : "All" },
    {
      id: "moderation",
      label: t("moderationGroup"),
      unread: moderationUnread > 0 ? moderationUnread : undefined,
    },
    {
      id: "operations",
      label: language === "ru" ? "Публикация" : "Publishing",
      unread: publishingUnread > 0 ? publishingUnread : undefined,
    },
    { id: "analytics", label: t("analytics") },
  ];

  const visibleNavItems =
    activeFolder === "all"
      ? NAV_ITEMS
      : NAV_ITEMS.filter((item) => item.group === activeFolder);

  const folderTabsLabel = language === "ru" ? "Папки чатов" : "Chat folders";

  const renderFolderTabs = () => (
    <div
      role="group"
      aria-label={folderTabsLabel}
      className="flex h-[44px] shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-border px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {chatFolders.map((folder) => {
        const isSelected = activeFolder === folder.id;
        return (
          <button
            key={folder.id}
            type="button"
            aria-pressed={isSelected}
            onClick={() => setActiveFolder(folder.id)}
            className={cn(
              "relative flex h-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-t-[10px] px-3 text-[14px] leading-none whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/45",
              isSelected
                ? "font-semibold text-[#3390EC] dark:text-[#8774E1]"
                : "font-medium text-text-secondary hover:bg-hover/75 hover:text-text",
            )}
          >
            <span>{folder.label}</span>
            {folder.unread !== undefined ? (
              <span
                className={cn(
                  "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] leading-none font-semibold tabular-nums",
                  isSelected
                    ? "bg-[#3390EC] text-white dark:bg-[#8774E1]"
                    : "bg-[var(--tg-unread-muted-bg)] text-[var(--tg-unread-muted-fg)]",
                )}
              >
                {folder.unread > 99 ? "99+" : folder.unread}
              </span>
            ) : null}
            {isSelected ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 bottom-0 left-2.5 h-[3px] rounded-t-[3px] bg-[#3390EC] dark:bg-[#8774E1]"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );

  const renderChatList = (onNavigate?: () => void) => (
    <nav
      className="weba-scroll flex-1 overflow-y-auto py-1.5"
      aria-label={t("navigationGroup")}
    >
      <ul className="space-y-0.5">
        {visibleNavItems.map((item) => {
          const isActive = pathname === item.to;
          const count =
            item.countKey && counts ? counts[item.countKey] : undefined;
          const showBadge = typeof count === "number" && count > 0;
          const preview = getChatPreview(item, counts, t);
          const needsActiveRing =
            isActive &&
            (item.peerColor === "blue" ||
              item.peerColor === "sky" ||
              item.peerColor === "violet" ||
              item.peerColor === "indigo");

          return (
            <li key={item.to}>
              <Link
                to={item.to}
                onClick={onNavigate}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "weba-chat-row mx-2 flex min-h-[72px] items-center gap-3 rounded-[12px] px-2.5 py-2",
                  isActive
                    ? "bg-[#3390EC] text-white dark:bg-[#766AC8]"
                    : "text-text",
                )}
              >
                <TelegramAvatar
                  icon={item.icon}
                  color={item.peerColor}
                  size="chat"
                  activeRing={needsActiveRing}
                  className="h-[54px] w-[54px]"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "truncate text-[15.5px] leading-[1.3] font-semibold",
                        isActive ? "text-white" : "text-text",
                      )}
                    >
                      {t(item.labelKey)}
                    </span>
                    {preview.timeHint ? (
                      <span
                        className={cn(
                          "shrink-0 text-[12px] leading-4 tabular-nums",
                          isActive ? "text-white/85" : "text-text-secondary",
                        )}
                      >
                        {preview.timeHint}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "truncate text-[14.5px] leading-[1.35]",
                        isActive ? "text-white/85" : "text-text-secondary",
                      )}
                    >
                      {preview.subtitle}
                    </span>

                    {showBadge ? (
                      <span
                        className={cn(
                          "inline-flex h-[24px] min-w-[24px] shrink-0 items-center justify-center rounded-full px-1.5 text-[12.5px] leading-none font-semibold tabular-nums",
                          isActive
                            ? "bg-white text-[#3390EC] dark:text-[#766AC8]"
                            : item.countTone === "muted"
                              ? "bg-[var(--tg-unread-muted-bg)] text-[var(--tg-unread-muted-fg)]"
                              : "bg-[#3390EC] text-white dark:bg-[#8774E1]",
                        )}
                      >
                        {count > 999 ? "999+" : count}
                      </span>
                    ) : null}
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <div className="relative flex min-h-dvh w-full max-w-full overflow-x-clip bg-bg text-text">
      {/* Viewport-Fixed Vivid Telegram Web A Wallpaper */}
      <div
        aria-hidden="true"
        className="weba-wallpaper-bg pointer-events-none fixed inset-0 z-0 lg:left-[340px]"
      />

      {/* Desktop Telegram Web A Left Column (340px, solid surface, crisp 1px border, no shadow) */}
      <aside className="hidden lg:sticky lg:top-0 lg:z-20 lg:flex lg:h-dvh lg:w-[340px] lg:shrink-0 lg:flex-col lg:border-r lg:border-border lg:bg-[#ffffff] lg:shadow-none dark:lg:bg-[#212121]">
        {/* Top 56px Telegram Web A LeftMainHeader: 40x40 circular Menu + 42px SearchInput Pill */}
        <div className="flex h-[56px] shrink-0 items-center gap-2.5 px-[13px]">
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger
              aria-label={t("telegramMenu")}
              aria-haspopup="menu"
              className={cn(
                "tap-pressable inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45",
                menuOpen && "bg-hover text-text",
              )}
            >
              <Menu className="h-5 w-5" />
            </PopoverTrigger>
            <PopoverContent
              align="start"
              side="bottom"
              sideOffset={8}
              className="w-[272px] overflow-hidden p-0"
            >
              {/* Telegram Web A Profile Banner */}
              <div className="flex items-center gap-3 border-b border-border/70 bg-surface-2/45 px-4 py-3.5">
                <TelegramAvatar color="blue" size="lg" label={avatarInitial} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] leading-5 font-semibold text-text">
                    {displayName}
                  </p>
                  <p className="truncate text-[12px] leading-4 text-text-secondary tabular-nums">
                    {session?.user_id
                      ? `ID ${session.user_id} · ${t("admin")}`
                      : t("adminPanel")}
                  </p>
                </div>
              </div>

              {/* Telegram Web A Menu Items */}
              <div className="p-1.5">
                <div className="flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 text-sm text-text hover:bg-hover/80">
                  <span className="flex items-center gap-2.5 font-medium">
                    <Moon className="h-4 w-4 text-text-secondary" />
                    <span>{t("nightMode")}</span>
                  </span>
                  <Switch
                    checked={isNight}
                    onCheckedChange={(checked) =>
                      setTheme(checked ? "dark" : "light")
                    }
                    aria-label={t("nightMode")}
                  />
                </div>

                <button
                  type="button"
                  disabled={isUpdatingLanguage}
                  onClick={() => {
                    void setLanguage(nextLanguage).catch(() => undefined);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-text hover:bg-hover/80 disabled:pointer-events-none disabled:opacity-45"
                >
                  <span className="flex items-center gap-2.5">
                    <Languages className="h-4 w-4 text-text-secondary" />
                    <span>{t("language")}</span>
                  </span>
                  <span className="rounded-full bg-surface-2/90 px-2 py-0.5 text-xs font-semibold text-tg-link">
                    {language.toUpperCase()}
                  </span>
                </button>

                <Link
                  to="/settings"
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-sm font-medium text-text hover:bg-hover/80"
                >
                  <Settings2 className="h-4 w-4 text-text-secondary" />
                  <span>{t("settings")}</span>
                </Link>

                <div className="my-1.5 border-t border-border/70" />

                <button
                  type="button"
                  disabled={isLoggingOut}
                  onClick={() => {
                    setMenuOpen(false);
                    void logout().catch(() => undefined);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-sm font-medium text-danger-ink hover:bg-danger-soft disabled:pointer-events-none disabled:opacity-45"
                >
                  <LogOut className="h-4 w-4" />
                  <span>{t("logout")}</span>
                </button>
              </div>
            </PopoverContent>
          </Popover>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label={t("quickJump")}
            className="group tap-pressable flex h-[42px] min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-full border-2 border-transparent bg-surface-2 px-3.5 text-[14.5px] text-text-secondary transition-[border-color,background-color,box-shadow] duration-150 hover:bg-hover hover:text-text focus-visible:border-[#3390EC] focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-[#3390EC]/20 focus-visible:outline-none dark:focus-visible:border-[#8774E1] dark:focus-visible:ring-[#8774E1]/25"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Search className="h-[18px] w-[18px] shrink-0 text-text-muted transition-colors duration-150 group-hover:text-text-secondary group-focus-visible:text-[#3390EC] dark:group-focus-visible:text-[#8774E1]" />
              <span className="truncate">{t("search")}</span>
            </span>
            <kbd className="hidden shrink-0 items-center rounded-full border border-border/80 bg-surface/85 px-1.5 py-0.5 font-mono text-[10px] leading-none text-text-muted xl:inline-flex">
              ⌘K
            </kbd>
          </button>
        </div>

        {renderFolderTabs()}
        {renderChatList()}
      </aside>

      {/* Mobile slide-over Telegram Web A Drawer */}
      <BaseDialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <BaseDialog.Portal>
          <BaseDialog.Backdrop className="tap-dialog-backdrop fixed inset-0 z-40 lg:hidden" />
          <BaseDialog.Popup
            aria-label={t("navigationGroup")}
            className="tap-drawer fixed inset-y-0 left-0 z-50 flex w-[320px] max-w-[86vw] flex-col border-r border-border bg-[#ffffff] text-text shadow-[var(--shadow-dialog)] focus-visible:outline-none dark:bg-[#212121] lg:hidden"
          >
            {/* Mobile Telegram Profile Banner */}
            <div className="border-b border-border bg-surface-2/60 px-4 py-3.5">
              <div className="flex items-start justify-between gap-2">
                <TelegramAvatar color="blue" size="lg" label={avatarInitial} />
                <BaseDialog.Close
                  aria-label={t("closeSidebar")}
                  className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover hover:text-text"
                >
                  <X className="h-4 w-4" />
                </BaseDialog.Close>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <BaseDialog.Title className="truncate text-[15px] leading-5 font-semibold text-text">
                    {displayName}
                  </BaseDialog.Title>
                  <p className="truncate text-[12px] leading-4 text-text-secondary">
                    Meme Autoposter · {t("admin")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Moon className="h-3.5 w-3.5 text-text-secondary" />
                  <Switch
                    checked={isNight}
                    onCheckedChange={(checked) =>
                      setTheme(checked ? "dark" : "light")
                    }
                    aria-label={t("nightMode")}
                  />
                </div>
              </div>
            </div>

            {renderFolderTabs()}
            {renderChatList(() => setDrawerOpen(false))}

            {/* Compact Mobile Drawer Utility Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
              <button
                type="button"
                disabled={isUpdatingLanguage}
                onClick={() =>
                  void setLanguage(nextLanguage).catch(() => undefined)
                }
                aria-label={`${t("language")}: ${nextLanguage.toUpperCase()}`}
                className="tap-pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-text-secondary hover:bg-hover hover:text-text disabled:pointer-events-none disabled:opacity-45"
              >
                <Languages className="h-4 w-4 shrink-0" />
                <span>
                  {t("language")}: {language.toUpperCase()}
                </span>
              </button>

              <button
                type="button"
                disabled={isLoggingOut}
                onClick={() => {
                  setDrawerOpen(false);
                  void logout().catch(() => undefined);
                }}
                aria-label={t("logout")}
                className="tap-pressable inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-danger-ink hover:bg-danger-soft disabled:pointer-events-none disabled:opacity-45"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>{t("logout")}</span>
              </button>
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Portal>
      </BaseDialog.Root>

      {/* Main Content Workspace over Viewport-Fixed Telegram Web A Wallpaper */}
      <div className="relative z-[1] flex min-w-0 flex-1 flex-col overflow-x-clip">
        {/* Mobile Floating Liquid Glass Top Capsule */}
        <header className="weba-glass-pill sticky top-2 z-30 mx-2.5 mt-2 flex h-[52px] max-w-[calc(100%-1.25rem)] items-center justify-between gap-2 px-2 lg:hidden">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              aria-label={t("openMenu")}
              onClick={() => setDrawerOpen(true)}
              className="tap-pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover/80 hover:text-text"
            >
              <Menu className="h-5 w-5" />
            </button>

            <TelegramAvatar
              icon={currentNav?.icon ?? Send}
              color={currentNav?.peerColor ?? "blue"}
              size="sm"
              className="h-[34px] w-[34px]"
            />

            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] leading-tight font-semibold text-text">
                {currentNav ? t(currentNav.labelKey) : "Meme Autoposter"}
              </p>
              {currentPreview ? (
                <p className="truncate text-[12px] leading-3.5 text-text-secondary">
                  {currentPreview.subtitle}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label={t("commandPalette")}
              onClick={() => setPaletteOpen(true)}
              className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover/80 hover:text-text"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={isNight ? t("switchToLight") : t("switchToDark")}
              onClick={toggleTheme}
              className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover/80 hover:text-text"
            >
              {isNight ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-3 pt-2.5 pb-[calc(84px+env(safe-area-inset-bottom))] sm:px-4 lg:px-6 lg:pt-3 lg:pb-8">
          <div className="w-full">
            <ErrorBoundary resetKey={pathname}>
              <Suspense
                fallback={
                  <div className="pt-6">
                    <LoadingState label={t("loading")} />
                  </div>
                }
              >
                {children}
              </Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      {/* Mobile Floating Liquid Glass Bottom Navigation Capsule */}
      <nav
        aria-label={t("navigationGroup")}
        className="weba-glass-pill fixed inset-x-2.5 bottom-[max(0.5rem,env(safe-area-inset-bottom))] z-30 grid h-[58px] grid-cols-5 items-center px-1.5 lg:hidden"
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
                "relative flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[10.5px] leading-tight font-medium transition-colors duration-150",
                isActive
                  ? "bg-[#3390EC]/14 text-[#3390EC] dark:bg-[#8774E1]/24 dark:text-[#cfc5ff]"
                  : "text-text-secondary hover:text-text",
              )}
            >
              <span className="relative">
                <Icon className="h-[19px] w-[19px]" />
                {count > 0 ? (
                  <span className="absolute -top-1.5 -right-2.5 inline-flex min-w-4 items-center justify-center rounded-full bg-[#3390EC] px-1 text-[10px] leading-4 font-semibold text-white tabular-nums dark:bg-[#8774E1]">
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
          className="flex h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[10.5px] leading-tight font-medium text-text-secondary transition-colors duration-150 hover:text-text"
        >
          <MoreHorizontal className="h-[19px] w-[19px]" />
          <span className="max-w-full truncate">{t("more")}</span>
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
