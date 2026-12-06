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
      className="sticky top-14 z-[19] -mx-4 border-b border-border bg-surface/95 px-4 py-2.5 backdrop-blur-sm lg:-mx-6 lg:px-6"
    >
      <div
        className={cn(
          "mx-auto flex w-full flex-wrap items-center justify-between gap-2.5",
          maxWidthClassName,
        )}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClear}
            aria-label={t("clearSelection")}
            className="tap-pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>

          <span
            data-testid="selection-count"
            className="text-sm font-semibold text-text tabular-nums"
          >
            {t("selectedCount", { count: selectedCount })}
          </span>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onToggleSelectAll}
            className="h-8 rounded-full px-2.5 text-xs font-semibold text-tg-link hover:bg-accent-soft hover:text-tg-link"
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{allSelected ? t("deselectAll") : t("selectAll")}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">{actions}</div>
      </div>
    </section>
  );
}
