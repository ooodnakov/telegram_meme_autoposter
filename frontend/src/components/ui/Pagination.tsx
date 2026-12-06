import { Fragment } from "react";
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useSession } from "@/providers/SessionProvider";
import { cn } from "@/lib/utils";

export interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  className?: string;
}

function buildVisiblePages(page: number, totalPages: number): number[] {
  const pages = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  for (
    let current = Math.max(1, page - 2);
    current <= Math.min(totalPages, page + 2);
    current += 1
  ) {
    pages.add(current);
  }
  return Array.from(pages)
    .filter((value) => value >= 1 && value <= totalPages)
    .sort((left, right) => left - right);
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  className,
}: PaginationProps) {
  const { t } = useSession();

  if (totalPages <= 1) {
    return null;
  }

  const visiblePages = buildVisiblePages(page, totalPages);

  return (
    <nav
      aria-label="Pagination"
      className={cn(
        "flex flex-col items-center justify-between gap-3 pt-2 sm:flex-row",
        className,
      )}
    >
      <p className="text-xs text-text-secondary tabular-nums">
        {t("pageOf", { page, total: totalPages })}
      </p>

      <div className="flex flex-wrap items-center justify-center gap-1">
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-4 w-4" />
          <span>{t("previous")}</span>
        </Button>

        {visiblePages.map((visiblePage, index) => {
          const previousPage = visiblePages[index - 1];
          const showGap = previousPage != null && visiblePage - previousPage > 1;
          const isCurrent = visiblePage === page;

          return (
            <Fragment key={visiblePage}>
              {showGap ? (
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 items-center justify-center text-text-muted"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </span>
              ) : null}
              <Button
                variant={isCurrent ? "primary" : "ghost"}
                size="sm"
                aria-current={isCurrent ? "page" : undefined}
                className="min-w-8 px-2 tabular-nums"
                onClick={() => {
                  if (!isCurrent) {
                    onPageChange(visiblePage);
                  }
                }}
              >
                {visiblePage}
              </Button>
            </Fragment>
          );
        })}

        <Button
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <span>{t("next")}</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </nav>
  );
}
