import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { formatNewPostsLabel } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export interface FeedScrollFabProps {
  newCount?: number;
  thresholdPx?: number;
  direction?: "up" | "down";
  label?: string;
  onAction?: () => void;
  className?: string;
}

export function FeedScrollFab({
  newCount = 0,
  thresholdPx = 420,
  direction = "up",
  label,
  onAction,
  className,
}: FeedScrollFabProps) {
  const { language } = useSession();
  const [isScrolled, setIsScrolled] = useState(() =>
    typeof window !== "undefined" ? window.scrollY > thresholdPx : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const updateScroll = () => {
      setIsScrolled(window.scrollY > thresholdPx);
    };

    updateScroll();
    window.addEventListener("scroll", updateScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateScroll);
    };
  }, [thresholdPx]);

  const isVisible = isScrolled || newCount > 0;
  if (!isVisible) {
    return null;
  }

  const defaultLabel =
    newCount > 0
      ? formatNewPostsLabel(newCount, language)
      : direction === "down"
        ? language === "ru"
          ? "Вниз"
          : "Scroll to bottom"
        : language === "ru"
          ? "Наверх"
          : "Scroll to top";

  const accessibleLabel = label ?? defaultLabel;

  const handleClick = () => {
    if (onAction) {
      onAction();
      return;
    }
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  const Icon = direction === "down" ? ChevronDown : ChevronUp;

  return (
    <button
      type="button"
      data-testid="feed-scroll-fab"
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={handleClick}
      className={cn(
        "weba-glass-pill tap-pressable fixed right-4 bottom-[84px] z-20 inline-flex h-12 w-12 cursor-pointer items-center justify-center text-text-secondary transition-[transform,opacity,background-color,color] duration-150 hover:text-text active:scale-95 motion-reduce:transition-none lg:right-8 lg:bottom-8",
        className,
      )}
    >
      <Icon className="h-5 w-5" aria-hidden="true" />
      {newCount > 0 ? (
        <span
          data-testid="feed-scroll-fab-badge"
          className="pointer-events-none absolute -top-2 right-0 inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#3390EC] px-1.5 text-[12px] leading-none font-semibold text-white shadow-[0_2px_6px_rgba(51,144,236,0.38)] tabular-nums dark:bg-[#8774E1] dark:shadow-[0_2px_6px_rgba(135,116,225,0.45)]"
        >
          {newCount > 99 ? "99+" : newCount}
        </span>
      ) : null}
    </button>
  );
}
