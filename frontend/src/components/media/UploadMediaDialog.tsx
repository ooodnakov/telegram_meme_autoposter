import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Film, Image as ImageIcon, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import { api } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import { tgToast } from "@/lib/telegram-toast";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

export type UploadDestination = "posts" | "batch" | "schedule";

export interface UploadMediaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDestination?: UploadDestination;
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const ALLOWED_VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv"]);

const DESTINATION_OPTIONS: ReadonlyArray<{
  value: UploadDestination;
  labelKey: TranslationKey;
}> = [
  { value: "posts", labelKey: "uploadDestPosts" },
  { value: "batch", labelKey: "uploadDestBatch" },
  { value: "schedule", labelKey: "uploadDestQueue" },
];

function classifyMediaFile(file: File): "image" | "video" | null {
  const name = file.name.toLowerCase();
  const dotIdx = name.lastIndexOf(".");
  const ext = dotIdx >= 0 ? name.slice(dotIdx) : "";
  if (ALLOWED_IMAGE_EXTS.has(ext) || file.type.startsWith("image/")) {
    if (ext && !ALLOWED_IMAGE_EXTS.has(ext)) {
      return null;
    }
    return "image";
  }
  if (ALLOWED_VIDEO_EXTS.has(ext) || file.type.startsWith("video/")) {
    if (ext && !ALLOWED_VIDEO_EXTS.has(ext)) {
      return null;
    }
    return "video";
  }
  return null;
}

export function UploadMediaDialog({
  open,
  onOpenChange,
  defaultDestination = "posts",
}: UploadMediaDialogProps) {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileKind, setFileKind] = useState<"image" | "video" | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [destination, setDestination] =
    useState<UploadDestination>(defaultDestination);
  const [applyWatermark, setApplyWatermark] = useState(true);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDestination(defaultDestination);
  }, [defaultDestination, open]);

  useEffect(() => {
    if (!selectedFile || typeof URL.createObjectURL !== "function") {
      setPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(selectedFile);
    setPreviewUrl(objectUrl);
    return () => {
      if (typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [selectedFile]);

  const resetForm = () => {
    setSelectedFile(null);
    setFileKind(null);
    setCaption("");
    setApplyWatermark(true);
    setDestination(defaultDestination);
    setIsDraggingOver(false);
    setValidationError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const uploadMutation = useMutation({
    mutationFn: (formData: FormData) => api.uploadMedia(formData),
    onSuccess: async () => {
      tgToast.success(t("uploadSuccess"));
      resetForm();
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["posts"] }),
        queryClient.invalidateQueries({ queryKey: ["batch"] }),
        queryClient.invalidateQueries({ queryKey: ["queue"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["swipe-review"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error) => {
      tgToast.error(t("toastActionFailed"), { description: error.message });
    },
  });

  const handlePickedFile = (file: File | undefined | null) => {
    if (!file) {
      return;
    }
    const detected = classifyMediaFile(file);
    if (!detected) {
      setValidationError(t("uploadInvalidFileType"));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setValidationError(t("uploadFileTooLarge"));
      return;
    }
    setValidationError(null);
    setSelectedFile(file);
    setFileKind(detected);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    handlePickedFile(event.target.files?.[0]);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDraggingOver(false);
    handlePickedFile(event.dataTransfer.files?.[0]);
  };

  const handleSubmit = () => {
    if (!selectedFile || uploadMutation.isPending) {
      return;
    }
    const formData = new FormData();
    formData.append("file", selectedFile);
    formData.append("destination", destination);
    formData.append("caption", caption.trim());
    formData.append("apply_watermark", applyWatermark ? "true" : "false");
    uploadMutation.mutate(formData);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !uploadMutation.isPending) {
          resetForm();
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent closeLabel={t("close")} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("uploadMediaTitle")}</DialogTitle>
          <DialogDescription>{t("uploadMediaSubtitle")}</DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            data-testid="upload-media-file-input"
            accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm,.mkv,image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,video/x-matroska"
            onChange={handleFileChange}
            className="sr-only"
          />

          {/* Drop zone / live preview */}
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={handleDrop}
            className={cn(
              "relative overflow-hidden rounded-[20px] border border-dashed transition-colors duration-150",
              isDraggingOver
                ? "border-accent bg-accent-soft/60"
                : "border-border-strong bg-surface-2/60 dark:bg-white/[0.05]",
            )}
          >
            {selectedFile ? (
              <div className="space-y-3 p-3">
                <div className="relative flex max-h-[240px] min-h-[140px] items-center justify-center overflow-hidden rounded-[14px] bg-black/10 dark:bg-black/35">
                  {previewUrl && fileKind === "image" ? (
                    <img
                      src={previewUrl}
                      alt={selectedFile.name}
                      className="max-h-[240px] w-full object-contain"
                    />
                  ) : previewUrl && fileKind === "video" ? (
                    <video
                      src={previewUrl}
                      controls
                      playsInline
                      className="max-h-[240px] w-full bg-black object-contain"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-8 text-text-secondary">
                      {fileKind === "video" ? (
                        <Film className="h-8 w-8" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-8 w-8" aria-hidden="true" />
                      )}
                      <span className="max-w-[260px] truncate text-xs font-medium text-text">
                        {selectedFile.name}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-text">
                      {selectedFile.name}
                    </p>
                    <p className="text-[11px] text-text-secondary tabular-nums">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={uploadMutation.isPending}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {t("uploadChangeFile")}
                    </Button>
                    <button
                      type="button"
                      aria-label={t("uploadRemoveFile")}
                      disabled={uploadMutation.isPending}
                      onClick={() => {
                        setSelectedFile(null);
                        setFileKind(null);
                        if (fileInputRef.current) {
                          fileInputRef.current.value = "";
                        }
                      }}
                      className="tap-pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-danger-soft hover:text-danger-ink disabled:opacity-45"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full cursor-pointer flex-col items-center justify-center gap-2 px-4 py-8 text-center transition-colors hover:bg-hover/40 focus-visible:outline-none"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-tg-link">
                  <Upload className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="text-sm font-medium text-text">
                  {t("uploadDropHint")}
                </span>
                <span className="text-xs text-text-secondary">
                  {t("uploadDropSubhint")}
                </span>
              </button>
            )}
          </div>

          {validationError ? (
            <p role="alert" className="text-xs font-medium text-danger-ink">
              {validationError}
            </p>
          ) : null}

          {/* Destination selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">
              {t("uploadDestination")}
            </span>
            <div
              role="group"
              aria-label={t("uploadDestination")}
              className="inline-flex w-full items-center gap-1 rounded-full bg-black/[0.05] p-1 dark:bg-white/[0.08]"
            >
              {DESTINATION_OPTIONS.map((option) => {
                const active = destination === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    disabled={uploadMutation.isPending}
                    onClick={() => setDestination(option.value)}
                    className={cn(
                      "tap-pressable flex-1 cursor-pointer rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150",
                      active
                        ? "bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:bg-white/[0.14] dark:text-white"
                        : "text-text/75 hover:text-text",
                    )}
                  >
                    {t(option.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional caption */}
          <label className="block space-y-1.5">
            <span className="block text-xs font-medium text-text-secondary">
              {t("caption")}
            </span>
            <Input
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
              placeholder={t("captionPlaceholder")}
              disabled={uploadMutation.isPending}
              className="rounded-[14px]"
            />
          </label>

          {/* Watermark toggle */}
          <div className="flex items-center justify-between gap-3 rounded-[16px] bg-black/[0.04] px-3.5 py-2.5 dark:bg-white/[0.06]">
            <span className="text-sm font-medium text-text">
              {t("uploadApplyWatermark")}
            </span>
            <Switch
              checked={applyWatermark}
              disabled={uploadMutation.isPending}
              aria-label={t("uploadApplyWatermark")}
              onCheckedChange={setApplyWatermark}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={uploadMutation.isPending}
            onClick={() => {
              resetForm();
              onOpenChange(false);
            }}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!selectedFile || uploadMutation.isPending}
            onClick={handleSubmit}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>
              {uploadMutation.isPending
                ? t("uploadUploading")
                : t("uploadSubmit")}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
