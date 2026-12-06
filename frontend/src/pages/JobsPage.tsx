import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Pause, Play, RefreshCw, Workflow } from "lucide-react";
import { toast } from "sonner";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { api, type JobRecord } from "@/lib/api";
import { formatDisplayDate } from "@/lib/datetime";
import type { TranslationKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";

const statLabels: Partial<Record<string, TranslationKey>> = {
  images_total: "imagesTotal",
  images_checked: "imagesChecked",
  images_missing_ocr: "imagesMissingOcr",
  images_skipped: "imagesSkipped",
  images_ocred: "imagesOcred",
  images_with_text: "imagesWithText",
  images_without_text: "imagesWithoutText",
  images_failed: "errors",
  objects_total: "objectsTotal",
  objects_checked: "objectsChecked",
  objects_indexed: "objectsIndexed",
  objects_changed: "objectsChanged",
  objects_without_metadata: "objectsWithoutMetadata",
  scheduled_total: "scheduledQueue",
  items_checked: "itemsChecked",
  kept_valid: "keptValid",
  overdue_items: "overdueItems",
  missing_objects: "missingObjects",
  removed_stale: "removedStale",
  trash_objects_before: "trashObjectsBefore",
  trash_objects_after: "trashObjectsAfter",
  removed: "removedItems",
  trash_objects: "trashObjects",
  registry_synced: "registrySynced",
  missing_metadata: "missingMetadata",
  invalid_expiration: "invalidExpiration",
  already_expired: "alreadyExpired",
  stored_count: "storedCount",
  actual_count: "actualCount",
  delta: "delta",
  updated: "updatedItems",
  media_objects: "mediaObjects",
  hashes_from_metadata: "hashesFromMetadata",
  hashes_computed: "hashesComputed",
  hashes_added: "hashesAdded",
  objects_skipped: "objectsSkipped",
  refresh_requested: "refreshRequested",
  wait_seconds: "waitSeconds",
  channels_total: "channelsTotal",
  channels_with_errors: "channelsWithErrors",
  reset_performed: "resetPerformed",
  message_length: "messageLength",
  failed: "errors",
};

type TranslateFn = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;

function sentenceCase(value: string): string {
  const cleaned = value.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "—";
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function formatDuration(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds)) {
    return "—";
  }
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  if (seconds < 3600) {
    return `${(seconds / 60).toFixed(1)}m`;
  }
  return `${(seconds / 3600).toFixed(1)}h`;
}

function formatMetric(value: number | string | undefined): string {
  if (typeof value === "number") {
    return new Intl.NumberFormat().format(value);
  }
  if (typeof value === "string") {
    return value;
  }
  return "0";
}

function formatDetailValue(
  value: string | number | boolean | null | undefined,
): string {
  if (typeof value === "number") {
    return new Intl.NumberFormat().format(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "string" && value.trim()) {
    return value;
  }
  return "—";
}

function metricLabel(key: string, t: TranslateFn): string {
  const translationKey = statLabels[key];
  if (translationKey) {
    return t(translationKey);
  }
  return sentenceCase(key);
}

function runtimeLabel(
  labelKey: TranslationKey | null | undefined,
  fallback: string | null | undefined,
  t: TranslateFn,
): string {
  if (labelKey) {
    return t(labelKey);
  }
  return fallback?.trim() || "—";
}

function statusVariant(status: JobRecord["status"]): BadgeVariant {
  switch (status) {
    case "running":
      return "primary";
    case "paused":
      return "warning";
    case "succeeded":
      return "success";
    case "failed":
      return "danger";
    default:
      return "muted";
  }
}

function statusLabelKey(status: JobRecord["status"]): TranslationKey {
  switch (status) {
    case "running":
      return "jobRunning";
    case "paused":
      return "jobPausedStatus";
    case "succeeded":
      return "jobSucceeded";
    case "failed":
      return "jobFailed";
    default:
      return "jobIdle";
  }
}

function resolveProgress(
  job: JobRecord,
  stats: Record<string, number | string>,
) {
  const progress = job.runtime.progress;
  if (!progress) {
    return null;
  }

  const total = Number(stats[progress.total_key] ?? 0);
  const current = Number(stats[progress.current_key] ?? 0);
  if (!Number.isFinite(total) || !Number.isFinite(current) || total <= 0) {
    return null;
  }

  const clampedRatio = Math.max(0, Math.min(1, current / total));
  return {
    labelKey: progress.label_key,
    label: progress.label ?? null,
    current,
    total,
    ratio: clampedRatio,
    percent: Math.round(clampedRatio * 100),
  };
}

function buildRuntimeDiagnosticRows(
  job: JobRecord,
  t: TranslateFn,
): Array<{ id: string; label: string; value: string }> {
  const rows: Array<{ id: string; label: string; value: string }> = [];
  const details = job.runtime.details ?? [];

  let hasTesseractDetail = false;
  let hasOcrLanguagesDetail = false;

  details.forEach((detail, index) => {
    const label = runtimeLabel(detail.label_key, detail.label, t);
    const normalizedLabel = label.toLowerCase();
    if (
      detail.label_key === "jobDetailTesseract" ||
      normalizedLabel.includes("tesseract")
    ) {
      hasTesseractDetail = true;
    }
    if (
      detail.label_key === "jobDetailOcrLanguages" ||
      normalizedLabel.includes("ocr")
    ) {
      hasOcrLanguagesDetail = true;
    }

    rows.push({
      id: `${detail.label_key ?? detail.label}-${index}`,
      label,
      value: detail.value_key
        ? t(detail.value_key)
        : formatDetailValue(detail.value),
    });
  });

  if (!hasTesseractDetail && job.runtime.tesseract_available !== undefined) {
    const tesseractValue = job.runtime.tesseract_available
      ? job.runtime.tesseract_version?.trim() || "OK"
      : job.runtime.tesseract_error?.trim() || t("unavailable");
    rows.push({
      id: "runtime-tesseract",
      label: t("tesseract"),
      value: tesseractValue,
    });
  }

  if (!hasOcrLanguagesDetail && job.runtime.languages) {
    rows.push({
      id: "runtime-ocr-languages",
      label: t("ocrLanguages"),
      value: job.runtime.languages,
    });
  } else if (
    !hasOcrLanguagesDetail &&
    !hasTesseractDetail &&
    job.runtime.ocr_enabled === false
  ) {
    rows.push({
      id: "runtime-ocr-disabled",
      label: t("ocrLanguages"),
      value: t("unavailable"),
    });
  }

  return rows;
}

function MetadataRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-xs">
      <span className="shrink-0 text-text-secondary">{label}</span>
      <span className="min-w-0 text-right font-medium text-text tabular-nums break-words">
        {value}
      </span>
    </div>
  );
}

export function JobsPage() {
  const queryClient = useQueryClient();
  const { t } = useSession();

  const invalidateAfterJobAction = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["jobs"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
      queryClient.invalidateQueries({ queryKey: ["stats"] }),
      queryClient.invalidateQueries({ queryKey: ["queue"] }),
      queryClient.invalidateQueries({ queryKey: ["trash"] }),
      queryClient.invalidateQueries({ queryKey: ["posts"] }),
      queryClient.invalidateQueries({ queryKey: ["batch"] }),
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] }),
    ]);
  };

  const query = useQuery({
    queryKey: ["jobs"],
    queryFn: api.getJobs,
    refetchInterval: (queryState) => {
      if (queryState.state.error) {
        return false;
      }
      return queryState.state.data?.items.some(
        (item) => item.status === "running" || item.status === "paused",
      )
        ? 3_000
        : 15_000;
    },
  });

  const runMutation = useMutation({
    mutationFn: (jobName: string) => api.runJob(jobName),
    onSuccess: async () => {
      toast.success(t("jobStarted"));
      await invalidateAfterJobAction();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const pauseMutation = useMutation({
    mutationFn: (jobName: string) => api.pauseJob(jobName),
    onSuccess: async () => {
      toast.success(t("jobPaused"));
      await invalidateAfterJobAction();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const resumeMutation = useMutation({
    mutationFn: (jobName: string) => api.resumeJob(jobName),
    onSuccess: async () => {
      toast.success(t("jobResumed"));
      await invalidateAfterJobAction();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (query.isLoading) {
    return <LoadingState label={t("loading")} />;
  }

  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={t("errorPrefix", { message: query.error?.message ?? t("unknown") })}
        retryLabel={t("retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const isMutating =
    runMutation.isPending || pauseMutation.isPending || resumeMutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("jobs")}
        count={query.data.items.length}
        description={t("jobsLiveHint")}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                query.isFetching && "animate-spin motion-reduce:animate-none",
              )}
            />
            <span>{t("refresh")}</span>
          </Button>
        }
      />

      {query.data.items.length === 0 ? (
        <EmptyState title={t("noJobs")} icon={<Workflow className="h-5 w-5" />} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {query.data.items.map((job) => {
            const isActiveRun = job.status === "running" || job.status === "paused";
            const stats =
              isActiveRun && Object.keys(job.current_stats).length > 0
                ? job.current_stats
                : job.last_run_stats;
            const progress = resolveProgress(job, stats);
            const diagnosticRows = buildRuntimeDiagnosticRows(job, t);
            const statEntries = Object.entries(stats);

            const isThisJobRunningAction =
              (runMutation.isPending && runMutation.variables === job.name) ||
              (pauseMutation.isPending && pauseMutation.variables === job.name) ||
              (resumeMutation.isPending && resumeMutation.variables === job.name);

            const disabledReason =
              !job.can_run && job.runtime.reason ? job.runtime.reason : undefined;

            return (
              <Card key={job.name} className="flex flex-col gap-4 p-4 sm:p-5">
                {/* Job title, status, and primary action */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold tracking-[-0.01em] text-text">
                        {job.title}
                      </h2>
                      <Badge variant={statusVariant(job.status)}>
                        {job.status === "running" ? (
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 rounded-full bg-accent motion-safe:animate-pulse"
                          />
                        ) : null}
                        <span>{t(statusLabelKey(job.status))}</span>
                      </Badge>
                    </div>
                    {job.description ? (
                      <p className="text-xs leading-5 text-text-secondary">
                        {job.description}
                      </p>
                    ) : null}
                  </div>

                  <div className="shrink-0">
                    {job.can_pause ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isMutating}
                        onClick={() => pauseMutation.mutate(job.name)}
                      >
                        <Pause className="h-4 w-4" />
                        <span>
                          {isThisJobRunningAction ? t("loading") : t("pauseJob")}
                        </span>
                      </Button>
                    ) : job.can_resume ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={isMutating}
                        onClick={() => resumeMutation.mutate(job.name)}
                      >
                        <Play className="h-4 w-4" />
                        <span>
                          {isThisJobRunningAction ? t("loading") : t("resumeJob")}
                        </span>
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        title={disabledReason}
                        disabled={!job.can_run || isMutating}
                        onClick={() => runMutation.mutate(job.name)}
                      >
                        <Play className="h-4 w-4" />
                        <span>
                          {isThisJobRunningAction ? t("loading") : t("runJob")}
                        </span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Runtime reason notice */}
                {job.runtime.reason ? (
                  <div className="flex items-start gap-2 rounded-[10px] bg-warning-soft px-3 py-2 text-xs leading-5 text-warning-ink">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{job.runtime.reason}</span>
                  </div>
                ) : null}

                {/* Live progress bar */}
                {isActiveRun && progress ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-text-secondary">
                        {runtimeLabel(progress.labelKey, progress.label, t)}
                      </span>
                      <span className="font-medium text-text tabular-nums">
                        {new Intl.NumberFormat().format(progress.current)} /{" "}
                        {new Intl.NumberFormat().format(progress.total)} (
                        {progress.percent}%)
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={runtimeLabel(progress.labelKey, progress.label, t)}
                      aria-valuenow={progress.percent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
                    >
                      <div
                        className={cn(
                          "h-full w-full origin-left rounded-full transition-transform duration-300 ease-out motion-reduce:transition-none",
                          job.status === "paused" ? "bg-warning" : "bg-accent",
                        )}
                        style={{ transform: `scaleX(${progress.ratio})` }}
                      />
                    </div>
                  </div>
                ) : null}

                {/* Status detail */}
                {job.status_detail ? (
                  <div className="rounded-[10px] bg-surface-2 px-3 py-2 text-xs leading-5 text-text-secondary">
                    {job.status_detail}
                  </div>
                ) : null}

                {/* Run timing & runtime diagnostics */}
                <div className="rounded-[10px] bg-surface-2 px-3.5 py-1 divide-y divide-border">
                  <MetadataRow
                    label={t("currentRun")}
                    value={
                      job.current_run_started_at
                        ? formatDisplayDate(job.current_run_started_at)
                        : "—"
                    }
                  />
                  <MetadataRow
                    label={t("runningNow")}
                    value={formatDuration(job.current_run_duration_seconds)}
                  />
                  <MetadataRow
                    label={t("lastRun")}
                    value={
                      job.last_run_finished_at
                        ? formatDisplayDate(job.last_run_finished_at)
                        : t("neverRun")
                    }
                  />
                  <MetadataRow
                    label={t("lastDuration")}
                    value={formatDuration(job.last_run_duration_seconds)}
                  />
                  {diagnosticRows.map((row) => (
                    <MetadataRow
                      key={row.id}
                      label={row.label}
                      value={row.value}
                    />
                  ))}
                </div>

                {/* Stats grid */}
                {statEntries.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-text-secondary">
                      {t("jobStats")}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {statEntries.map(([key, value]) => (
                        <div
                          key={key}
                          className="rounded-[10px] bg-surface-2 px-3 py-2.5"
                        >
                          <div className="truncate text-xs text-text-secondary">
                            {metricLabel(key, t)}
                          </div>
                          <div className="mt-1 text-base font-semibold text-text tabular-nums">
                            {formatMetric(value)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Last error callout */}
                {job.last_error ? (
                  <div
                    role="alert"
                    className="rounded-[10px] bg-danger-soft px-3.5 py-3 text-xs text-danger-ink"
                  >
                    <div className="font-medium">{t("lastError")}</div>
                    <p className="mt-1 font-mono leading-5 break-words">
                      {job.last_error}
                    </p>
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default JobsPage;
