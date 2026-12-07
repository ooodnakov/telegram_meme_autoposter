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
  maxWidthClassName?: string;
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
  maxWidthClassName = "max-w-[760px]",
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
        "pointer-events-none sticky top-[64px] z-20 mx-auto w-full lg:top-3",
        maxWidthClassName,
        className,
      )}
    >
      <div className="weba-glass pointer-events-auto flex min-h-[52px] w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[26px] px-3 py-1.5 sm:px-4">
        <div className="flex min-w-[min(150px,100%)] flex-1 items-center gap-3">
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
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
            {actions}
          </div>
        ) : null}
      </div>
    </header>
  );
}
