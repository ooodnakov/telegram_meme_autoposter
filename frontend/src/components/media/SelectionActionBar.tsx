import type { ReactNode } from "react";
import { CheckSquare, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export interface SelectionActionBarProps {
  selectedCount: number;
  allSelected: boolean;
  onClear: () => void;
  onToggleSelectAll: () => void;
  actions: ReactNode;
  maxWidthClassName?: string;
}

export function SelectionActionBar({
  selectedCount,
  allSelected,
  onClear,
  onToggleSelectAll,
  actions,
  maxWidthClassName = "max-w-[1360px]",
}: SelectionActionBarProps) {
  const { t } = useSession();

  return (
    <section
      role="toolbar"
      aria-label={t("selectedCount", { count: selectedCount })}
      data-testid="selection-action-bar"
      className="sticky top-14 z-[19] -mx-4 border-b border-border/80 bg-surface/92 px-3 py-2 shadow-[0_2px_10px_rgba(0,0,0,0.12)] backdrop-blur-xl sm:mx-0 sm:rounded-[16px] sm:border sm:px-4 dark:bg-[#212121]/92 dark:shadow-[0_4px_18px_rgba(0,0,0,0.42)]"
    >
      <div
        className={cn(
          "mx-auto flex w-full min-w-0 flex-wrap items-center justify-between gap-2",
          maxWidthClassName,
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClear}
            aria-label={t("clearSelection")}
            className="tap-pressable inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors duration-150 hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>

          <span
            data-testid="selection-count"
            className="truncate text-[14px] font-semibold text-text tabular-nums"
          >
            {t("selectedCount", { count: selectedCount })}
          </span>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onToggleSelectAll}
            className="h-8 shrink-0 rounded-full bg-accent-soft px-3 text-xs font-semibold text-tg-link hover:bg-accent/20 hover:text-tg-link"
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{allSelected ? t("deselectAll") : t("selectAll")}</span>
          </Button>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {actions}
        </div>
      </div>
    </section>
  );
}
