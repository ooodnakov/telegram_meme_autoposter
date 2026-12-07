import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import type { MediaAsset } from "@/lib/api";
import { useSession } from "@/providers/SessionProvider";
import { cn } from "@/lib/utils";

export interface MediaLightboxProps {
  items: ReadonlyArray<MediaAsset>;
  initialIndex?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupCaption?: string | null;
  groupSource?: string | null;
}

export function MediaLightbox({
  items,
  initialIndex = 0,
  open,
  onOpenChange,
  groupCaption,
  groupSource,
}: MediaLightboxProps) {
  const { t } = useSession();
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    if (open) {
      setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
    }
  }, [open, initialIndex, items.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onOpenChange(false);
      } else if (event.key === "ArrowLeft" && items.length > 1) {
        event.preventDefault();
        setIndex((current) => (current - 1 + items.length) % items.length);
      } else if (event.key === "ArrowRight" && items.length > 1) {
        event.preventDefault();
        setIndex((current) => (current + 1) % items.length);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, items.length, onOpenChange]);

  if (!open || typeof document === "undefined" || items.length === 0) {
    return null;
  }

  const activeItem = items[index] ?? items[0];
  const caption = activeItem.caption || groupCaption || activeItem.name;
  const source = activeItem.source || groupSource;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("fullscreenPreviewDescription")}
      className="tg-lightbox-backdrop fixed inset-0 z-50 flex flex-col bg-[#0a0a0a]/94 text-white backdrop-blur-md"
      onClick={() => onOpenChange(false)}
    >
      {/* Top toolbar */}
      <div
        className="flex items-center justify-between gap-4 bg-gradient-to-b from-black/60 to-transparent px-4 py-3 sm:px-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-3 text-xs text-white/85 tabular-nums">
          {items.length > 1 ? (
            <span className="shrink-0 rounded-full border border-white/12 bg-white/12 px-2.5 py-1 font-medium backdrop-blur-md">
              {index + 1} / {items.length}
            </span>
          ) : null}
          {source ? (
            <span className="max-w-[240px] truncate text-white/90 sm:max-w-md">
              {t("submittedVia", { source })}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={t("close")}
          onClick={() => onOpenChange(false)}
          className="tap-pressable inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/12 text-white backdrop-blur-md transition-colors duration-150 hover:bg-white/22"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Center viewport */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 sm:px-14">
        {items.length > 1 ? (
          <button
            type="button"
            aria-label={t("previousMedia")}
            onClick={(event) => {
              event.stopPropagation();
              setIndex((current) => (current - 1 + items.length) % items.length);
            }}
            className="tap-pressable absolute left-3 z-10 inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-black/45 text-white backdrop-blur-md transition-colors duration-150 hover:bg-black/68 sm:left-5"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        ) : null}

        <div
          key={activeItem.path}
          className="tg-lightbox-content flex max-h-full max-w-full items-center justify-center"
          onClick={(event) => event.stopPropagation()}
        >
          {activeItem.kind === "image" ? (
            activeItem.url?.trim() ? (
              <img
                src={activeItem.url}
                alt={caption}
                decoding="async"
                className="max-h-[76dvh] max-w-[90vw] rounded-[12px] object-contain shadow-[0_12px_40px_rgba(0,0,0,0.55)] select-none"
              />
            ) : null
          ) : (
            <video
              src={activeItem.url}
              poster={activeItem.poster_url ?? undefined}
              controls
              autoPlay
              playsInline
              className="max-h-[76dvh] max-w-[90vw] rounded-[12px] bg-black object-contain shadow-[0_12px_40px_rgba(0,0,0,0.55)]"
            />
          )}
        </div>

        {items.length > 1 ? (
          <button
            type="button"
            aria-label={t("nextMedia")}
            onClick={(event) => {
              event.stopPropagation();
              setIndex((current) => (current + 1) % items.length);
            }}
            className="tap-pressable absolute right-3 z-10 inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-black/45 text-white backdrop-blur-md transition-colors duration-150 hover:bg-black/68 sm:right-5"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        ) : null}
      </div>

      {/* Caption & album strip footer */}
      <div
        className="flex flex-col items-center gap-3 bg-gradient-to-t from-black/65 to-transparent px-4 py-4 sm:px-6"
        onClick={(event) => event.stopPropagation()}
      >
        {caption ? (
          <p className="max-w-2xl text-center text-[14px] leading-5 text-white/95">
            {caption}
          </p>
        ) : null}

        {items.length > 1 ? (
          <div className="flex max-w-full items-center gap-2 overflow-x-auto pb-1">
            {items.map((item, itemIdx) => {
              const isActive = itemIdx === index;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => setIndex(itemIdx)}
                  aria-label={`${item.name} (${itemIdx + 1}/${items.length})`}
                  className={cn(
                    "tap-pressable relative h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border-2 transition-[opacity,border-color] duration-150",
                    isActive
                      ? "border-[#3390EC] opacity-100 ring-2 ring-white/25 dark:border-[#8774E1]"
                      : "border-white/15 opacity-55 hover:opacity-90",
                  )}
                >
                  {item.kind === "image" ? (
                    item.url?.trim() ? (
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : null
                  ) : (
                    <video
                      src={item.url}
                      poster={item.poster_url ?? undefined}
                      muted
                      preload={item.poster_url ? "none" : "metadata"}
                      className="h-full w-full object-cover"
                    />
                  )}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
