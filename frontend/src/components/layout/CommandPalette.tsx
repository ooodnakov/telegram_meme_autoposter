import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { Languages, LogOut, Monitor, Moon, Search, Sun, type LucideIcon } from "lucide-react";
import { NAV_ITEMS } from "@/components/layout/navigation";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import type { DashboardSummary } from "@/lib/api";
import { useSession } from "@/providers/SessionProvider";
import { useTheme } from "@/providers/theme-context";
import { cn } from "@/lib/utils";

interface PaletteCommand {
  id: string;
  label: string;
  keywords: string;
  group: string;
  icon: LucideIcon;
  peerColor?: TelegramPeerColor;
  badge?: number;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  counts?: DashboardSummary | null;
}

export function CommandPalette({
  open,
  onOpenChange,
  counts,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { t, language, setLanguage, logout, isUpdatingLanguage, isLoggingOut } =
    useSession();
  const { setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleGlobalKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      inputRef.current?.focus();
    }
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const navCommands: PaletteCommand[] = NAV_ITEMS.map((item) => {
      const label = t(item.labelKey);
      const count = item.countKey && counts ? counts[item.countKey] : undefined;
      return {
        id: `nav:${item.to}`,
        label,
        keywords: `${label} ${item.to}`,
        group: t("navigationGroup"),
        icon: item.icon,
        peerColor: item.peerColor,
        badge: typeof count === "number" && count > 0 ? count : undefined,
        run: () => {
          void navigate({ to: item.to });
          onOpenChange(false);
        },
      };
    });

    const nextLang = language === "ru" ? "en" : "ru";
    const actionCommands: PaletteCommand[] = [
      {
        id: "theme:light",
        label: `${t("theme")}: ${t("themeLight")}`,
        keywords: "theme light day bright",
        group: t("actionsGroup"),
        icon: Sun,
        run: () => {
          setTheme("light");
          onOpenChange(false);
        },
      },
      {
        id: "theme:dark",
        label: `${t("theme")}: ${t("themeDark")}`,
        keywords: "theme dark night",
        group: t("actionsGroup"),
        icon: Moon,
        run: () => {
          setTheme("dark");
          onOpenChange(false);
        },
      },
      {
        id: "theme:system",
        label: `${t("theme")}: ${t("themeSystem")}`,
        keywords: "theme system auto",
        group: t("actionsGroup"),
        icon: Monitor,
        run: () => {
          setTheme("system");
          onOpenChange(false);
        },
      },
      {
        id: "lang:toggle",
        label: `${t("language")}: ${nextLang.toUpperCase()}`,
        keywords: "language english russian en ru",
        group: t("actionsGroup"),
        icon: Languages,
        run: () => {
          if (isUpdatingLanguage) {
            return;
          }
          void setLanguage(nextLang).catch(() => undefined);
          onOpenChange(false);
        },
      },
      {
        id: "auth:logout",
        label: t("logout"),
        keywords: "logout sign out exit",
        group: t("actionsGroup"),
        icon: LogOut,
        run: () => {
          if (isLoggingOut) {
            return;
          }
          onOpenChange(false);
          void logout().catch(() => undefined);
        },
      },
    ];

    return [...navCommands, ...actionCommands];
  }, [
    counts,
    isLoggingOut,
    isUpdatingLanguage,
    language,
    logout,
    navigate,
    onOpenChange,
    setLanguage,
    setTheme,
    t,
  ]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return commands;
    }
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(normalized) ||
        cmd.keywords.toLowerCase().includes(normalized),
    );
  }, [commands, query]);

  const safeSelected = Math.min(selectedIndex, Math.max(0, filtered.length - 1));

  useEffect(() => {
    if (!open) {
      return;
    }
    const activeElement = listRef.current?.querySelector<HTMLElement>(
      '[data-selected="true"]',
    );
    activeElement?.scrollIntoView?.({ block: "nearest" });
  }, [open, safeSelected, filtered.length]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  // Zero animation by design: Cmd+K is a high-frequency keyboard action.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("commandPalette")}
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--overlay-backdrop)] px-4 pt-[12vh]"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="weba-glass w-full max-w-lg overflow-hidden rounded-[20px] text-text shadow-[var(--shadow-dialog)]"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onOpenChange(false);
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setSelectedIndex((current) =>
              filtered.length === 0 ? 0 : (current + 1) % filtered.length,
            );
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setSelectedIndex((current) =>
              filtered.length === 0
                ? 0
                : (current - 1 + filtered.length) % filtered.length,
            );
          } else if (event.key === "Enter") {
            event.preventDefault();
            filtered[safeSelected]?.run();
          }
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3">
          <Search className="h-[18px] w-[18px] shrink-0 text-text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            placeholder={t("commandPalettePlaceholder")}
            className="w-full bg-transparent text-[14.5px] text-text placeholder:text-text-secondary focus:outline-none"
          />
          <kbd className="hidden rounded-full border border-border/80 bg-surface-2/85 px-2 py-0.5 font-mono text-[10.5px] text-text-secondary sm:inline-block">
            Esc
          </kbd>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label={t("commandPalette")}
          className="weba-scroll max-h-80 overflow-y-auto p-1.5"
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-text-secondary">
              {t("commandPaletteEmpty")}
            </p>
          ) : (
            filtered.map((cmd, idx) => {
              const Icon = cmd.icon;
              const isSelected = idx === safeSelected;
              const prevGroup = filtered[idx - 1]?.group;
              const showGroupLabel = cmd.group !== prevGroup;
              const needsActiveRing =
                isSelected &&
                (cmd.peerColor === "blue" ||
                  cmd.peerColor === "sky" ||
                  cmd.peerColor === "violet" ||
                  cmd.peerColor === "indigo");

              return (
                <div key={cmd.id}>
                  {showGroupLabel ? (
                    <div className="px-2.5 pt-2.5 pb-1 text-[12px] font-semibold text-text-secondary">
                      {cmd.group}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-selected={isSelected ? "true" : undefined}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={cmd.run}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-3 rounded-[12px] px-2.5 py-2 text-left text-[14.5px] transition-colors duration-100",
                      isSelected
                        ? "bg-[#3390EC] font-medium text-white dark:bg-[#766AC8]"
                        : "text-text hover:bg-hover/80",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      {cmd.peerColor ? (
                        <TelegramAvatar
                          icon={Icon}
                          color={cmd.peerColor}
                          size="xs"
                          activeRing={needsActiveRing}
                        />
                      ) : (
                        <span
                          className={cn(
                            "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                            isSelected
                              ? "bg-white/18 text-white"
                              : "bg-surface-2 text-text-secondary",
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                      )}
                      <span className="truncate">{cmd.label}</span>
                    </span>
                    {cmd.badge !== undefined ? (
                      <span
                        className={cn(
                          "inline-flex h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-full px-1.5 text-[11.5px] leading-none font-semibold tabular-nums",
                          isSelected
                            ? "bg-white text-[#3390EC] dark:text-[#766AC8]"
                            : "bg-[#3390EC] text-white dark:bg-[#8774E1]",
                        )}
                      >
                        {cmd.badge > 999 ? "999+" : cmd.badge}
                      </span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
