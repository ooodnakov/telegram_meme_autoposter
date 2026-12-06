import { useRef, type VideoHTMLAttributes } from "react";

function canDesktopHoverPreview(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  const hasFineHover = window.matchMedia(
    "(hover: hover) and (pointer: fine)",
  ).matches;
  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  return hasFineHover && !prefersReducedMotion;
}

export type HoverPreviewVideoProps = VideoHTMLAttributes<HTMLVideoElement>;

export function HoverPreviewVideo({
  onMouseEnter,
  onMouseLeave,
  onClick,
  onVolumeChange,
  ...props
}: HoverPreviewVideoProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hoverPreviewActiveRef = useRef(false);
  const priorMutedRef = useRef(false);

  return (
    <video
      ref={videoRef}
      {...props}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        const el = videoRef.current;
        if (!el || !canDesktopHoverPreview() || !el.paused) {
          return;
        }
        priorMutedRef.current = el.muted;
        el.muted = true;
        hoverPreviewActiveRef.current = true;
        try {
          const playPromise = el.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => {
              hoverPreviewActiveRef.current = false;
            });
          }
        } catch {
          hoverPreviewActiveRef.current = false;
        }
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event);
        const el = videoRef.current;
        if (!el || !hoverPreviewActiveRef.current) {
          return;
        }
        hoverPreviewActiveRef.current = false;
        try {
          el.pause();
          el.currentTime = 0;
          el.muted = priorMutedRef.current;
        } catch {
          // Ignore media reset errors in environments without full HTMLMediaElement
        }
      }}
      onClick={(event) => {
        // If the user explicitly interacts with playback controls, stop treating it as a hover preview.
        hoverPreviewActiveRef.current = false;
        onClick?.(event);
      }}
      onVolumeChange={(event) => {
        const el = videoRef.current;
        if (el && !el.muted) {
          hoverPreviewActiveRef.current = false;
        }
        onVolumeChange?.(event);
      }}
    />
  );
}
