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
  maxWidthClassName = "max-w-[680px]",
}: SelectionActionBarProps) {
  const { t } = useSession();

  return (
    <section
      role="toolbar"
      aria-label={t("selectedCount", { count: selectedCount })}
      data-testid="selection-action-bar"
      className={cn(
        "weba-glass sticky top-[4rem] z-[19] mx-auto mt-2.5 flex w-full min-w-0 max-w-full flex-wrap items-center justify-between gap-2 rounded-[20px] px-3 py-2 sm:rounded-[24px] sm:px-4 sm:py-2.5 lg:top-[4.75rem]",
        maxWidthClassName,
      )}
    >
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onClear}
          aria-label={t("clearSelection")}
          className="tap-pressable inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-text-secondary transition-colors duration-150 hover:bg-black/[0.06] hover:text-text dark:hover:bg-white/[0.1] sm:h-9 sm:w-9"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <span
          data-testid="selection-count"
          className="truncate text-[13.5px] font-semibold text-text tabular-nums sm:text-[14px]"
        >
          {t("selectedCount", { count: selectedCount })}
        </span>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onToggleSelectAll}
          className="h-8 shrink-0 rounded-full bg-accent-soft/85 px-3 text-xs font-semibold text-tg-link hover:bg-accent/20 hover:text-tg-link"
        >
          <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{allSelected ? t("deselectAll") : t("selectAll")}</span>
        </Button>
      </div>

      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        {actions}
      </div>
    </section>
  );
}
