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
        size="md"
        className="h-10 w-10"
      />
    ) : null);

  const hasActions =
    actions !== undefined && actions !== null && actions !== false;

  const identityBlock = (
    <div className="flex min-w-0 items-center gap-3">
      {resolvedAvatar ? <div className="shrink-0">{resolvedAvatar}</div> : null}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-[16px] leading-[1.25] font-semibold text-text">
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
  );

  if (!hasActions) {
    return (
      <header
        className={cn(
          "pointer-events-none relative z-20 mx-auto w-full lg:sticky lg:top-3",
          maxWidthClassName,
          className,
        )}
      >
        {/* Mobile (< lg): zero duplicate card; keep <h1> accessible via sr-only */}
        <div className="sr-only lg:not-sr-only">
          <div className="weba-glass pointer-events-auto flex min-h-[56px] w-full items-center justify-between gap-3 rounded-[28px] px-4 py-2">
            <div className="min-w-0 flex-1">{identityBlock}</div>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header
      className={cn(
        "pointer-events-none relative z-20 mx-auto w-full lg:sticky lg:top-3",
        maxWidthClassName,
        className,
      )}
    >
      <div className="weba-glass pointer-events-auto flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[20px] px-3 py-2 lg:min-h-[56px] lg:rounded-[28px] lg:px-4 lg:py-2">
        {/* Mobile (< lg): keep <h1> accessible via sr-only without repeating the top capsule */}
        <div className="sr-only lg:not-sr-only lg:min-w-[min(160px,100%)] lg:flex-1">
          {identityBlock}
        </div>

        <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:gap-2 lg:w-auto lg:justify-end">
          {actions}
        </div>
      </div>
    </header>
  );
}
