import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export const MAX_CAPTION_LENGTH = 1024;

export interface CaptionSavePayload {
  caption: string | null;
  include_attribution?: boolean;
}

export interface CaptionEditorProps {
  initialCaption: string;
  initialIncludeAttribution?: boolean | null;
  showAttributionToggle?: boolean;
  onSave: (payload: CaptionSavePayload) => void | Promise<void>;
  onCancel: () => void;
  className?: string;
}

export function CaptionEditor({
  initialCaption,
  initialIncludeAttribution,
  showAttributionToggle = false,
  onSave,
  onCancel,
  className,
}: CaptionEditorProps) {
  const { t } = useSession();
  const [caption, setCaption] = useState(() =>
    initialCaption.slice(0, MAX_CAPTION_LENGTH),
  );
  const [includeAttribution, setIncludeAttribution] = useState<boolean>(
    initialIncludeAttribution ?? true,
  );
  const [isSaving, setIsSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mountedRef = useRef(true);
  const switchId = useId();

  useEffect(() => {
    mountedRef.current = true;
    const el = textareaRef.current;
    if (el) {
      el.focus();
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        // Ignore selection range errors on unsupported inputs
      }
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleSave = async () => {
    if (isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      const trimmed = caption.trim();
      await Promise.resolve(
        onSave({
          caption: trimmed.length > 0 ? trimmed : null,
          ...(showAttributionToggle
            ? { include_attribution: includeAttribution }
            : {}),
        }),
      );
    } finally {
      if (mountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!isSaving) {
        onCancel();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void handleSave();
    }
  };

  const charCount = caption.length;
  const isNearLimit = charCount >= 900 && charCount < MAX_CAPTION_LENGTH;
  const isAtLimit = charCount >= MAX_CAPTION_LENGTH;

  return (
    <div
      data-testid="caption-editor"
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "space-y-2 rounded-[12px] border border-border bg-surface-2/85 p-2.5 dark:bg-[#191919]/85",
        className,
      )}
    >
      <div className="space-y-1">
        <Textarea
          ref={textareaRef}
          value={caption}
          onChange={(event) =>
            setCaption(event.target.value.slice(0, MAX_CAPTION_LENGTH))
          }
          onKeyDown={handleKeyDown}
          maxLength={MAX_CAPTION_LENGTH}
          rows={3}
          disabled={isSaving}
          aria-label={t("caption")}
          placeholder={t("captionPlaceholder")}
          className="min-h-[76px] resize-y rounded-[10px] bg-surface text-[13.5px] leading-[1.4] dark:bg-[#212121]"
        />
        <div className="flex items-center justify-between gap-2 text-[11px] leading-4 text-text-secondary">
          <span className="truncate">{t("captionShortcutHint")}</span>
          <span
            data-testid="caption-char-counter"
            className={cn(
              "shrink-0 font-medium tabular-nums",
              isAtLimit
                ? "text-danger-ink"
                : isNearLimit
                  ? "text-warning-ink"
                  : "text-text-secondary",
            )}
          >
            {charCount}/{MAX_CAPTION_LENGTH}
          </span>
        </div>
      </div>

      {showAttributionToggle ? (
        <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface px-3 py-2 dark:bg-[#212121]">
          <label
            htmlFor={switchId}
            className="cursor-pointer text-[12.5px] font-medium text-text select-none"
          >
            {t("showSubmitterAttribution")}
          </label>
          <Switch
            id={switchId}
            checked={includeAttribution}
            disabled={isSaving}
            onCheckedChange={(checked) => setIncludeAttribution(Boolean(checked))}
            aria-label={t("showSubmitterAttribution")}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isSaving}
            onClick={onCancel}
            className="h-8 rounded-full px-3 text-xs"
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={isSaving}
            onClick={() => void handleSave()}
            className="h-8 rounded-full px-3 text-xs"
          >
            {isSaving ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : null}
            <span>{t("save")}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
