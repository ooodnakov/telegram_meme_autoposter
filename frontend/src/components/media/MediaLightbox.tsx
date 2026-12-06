import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
  const reduceMotion = useReducedMotion();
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

  if (typeof document === "undefined" || items.length === 0) {
    return null;
  }

  const activeItem = items[index] ?? items[0];
  const caption = activeItem.caption || groupCaption || activeItem.name;
  const source = activeItem.source || groupSource;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={t("fullscreenPreviewDescription")}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
          className="fixed inset-0 z-50 flex flex-col bg-black/90 text-white"
          onClick={() => onOpenChange(false)}
        >
          {/* Top toolbar */}
          <div
            className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-3 text-xs text-white/80 tabular-nums">
              {items.length > 1 ? (
                <span className="rounded-full bg-white/12 px-2.5 py-1 font-medium">
                  {index + 1} / {items.length}
                </span>
              ) : null}
              {source ? (
                <span className="truncate max-w-[240px] sm:max-w-md">
                  {t("submittedVia", { source })}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={t("close")}
              onClick={() => onOpenChange(false)}
              className="tap-pressable inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/20"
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
                className="tap-pressable absolute left-3 z-10 inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/14 text-white hover:bg-white/24 sm:left-5"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            ) : null}

            <motion.div
              key={activeItem.path}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
              className="flex max-h-full max-w-full items-center justify-center"
              onClick={(event) => event.stopPropagation()}
            >
              {activeItem.kind === "image" ? (
                activeItem.url?.trim() ? (
                  <img
                    src={activeItem.url}
                    alt={caption}
                    className="max-h-[76dvh] max-w-[90vw] rounded-[12px] object-contain select-none"
                  />
                ) : null
              ) : (
                <video
                  src={activeItem.url}
                  controls
                  autoPlay
                  playsInline
                  className="max-h-[76dvh] max-w-[90vw] rounded-[12px] bg-black object-contain"
                />
              )}
            </motion.div>

            {items.length > 1 ? (
              <button
                type="button"
                aria-label={t("nextMedia")}
                onClick={(event) => {
                  event.stopPropagation();
                  setIndex((current) => (current + 1) % items.length);
                }}
                className="tap-pressable absolute right-3 z-10 inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/14 text-white hover:bg-white/24 sm:right-5"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            ) : null}
          </div>

          {/* Caption & album strip footer */}
          <div
            className="flex flex-col items-center gap-3 px-4 py-4 sm:px-6"
            onClick={(event) => event.stopPropagation()}
          >
            {caption ? (
              <p className="max-w-2xl text-center text-sm leading-5 text-white/90">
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
                        "tap-pressable relative h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border-2",
                        isActive
                          ? "border-accent opacity-100"
                          : "border-transparent opacity-55 hover:opacity-85",
                      )}
                    >
                      {item.kind === "image" ? (
                        item.url?.trim() ? (
                          <img
                            src={item.url}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : null
                      ) : (
                        <video
                          src={item.url}
                          muted
                          preload="metadata"
                          className="h-full w-full object-cover"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
