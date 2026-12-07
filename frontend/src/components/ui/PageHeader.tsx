import type { ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { getNavItemByPath } from "@/components/layout/navigation";
import {
  TelegramAvatar,
  type TelegramPeerColor,
} from "@/components/ui/TelegramAvatar";
import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  count?: number | string;
  actions?: ReactNode;
  avatar?: ReactNode;
  icon?: LucideIcon;
  peerColor?: TelegramPeerColor;
  className?: string;
}

export function PageHeader({
  title,
  description,
  count,
  actions,
  avatar,
  icon,
  peerColor,
  className,
}: PageHeaderProps) {
  const router = useRouter({ warn: false }) as
    | { state?: { location?: { pathname?: string } } }
    | undefined;
  const pathname = router?.state?.location?.pathname;
  const routeNav = getNavItemByPath(pathname);

  const resolvedIcon = icon ?? routeNav?.icon;
  const resolvedPeerColor = peerColor ?? routeNav?.peerColor ?? "blue";
  const resolvedAvatar =
    avatar ??
    (resolvedIcon ? (
      <TelegramAvatar
        icon={resolvedIcon}
        color={resolvedPeerColor}
        size="sm"
        className="h-10 w-10"
      />
    ) : null);

  return (
    <header
      className={cn(
        "relative z-20 -mx-4 flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border/70 bg-surface/92 px-4 py-2 shadow-[0_1px_2px_rgba(0,0,0,0.06)] backdrop-blur-md dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)] lg:sticky lg:top-0 lg:-mx-6 lg:px-6",
        className,
      )}
    >
      <div className="flex min-w-[min(160px,100%)] flex-1 items-center gap-3">
        {resolvedAvatar ? (
          <div className="hidden shrink-0 sm:block">{resolvedAvatar}</div>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-[16px] leading-tight font-semibold text-text">
              {title}
            </h1>
            {count !== undefined && count !== null ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-soft px-2 text-[11.5px] leading-none font-semibold text-tg-link tabular-nums">
                {count}
              </span>
            ) : null}
          </div>
          {description ? (
            <p className="mt-0.5 truncate text-[13px] leading-4 text-text-secondary">
              {description}
            </p>
          ) : null}
        </div>
      </div>

      {actions ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
