import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  CheckCheck,
  CheckSquare,
  Clock,
  FileText,
  HelpCircle,
  Layers,
  LayoutGrid,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { CaptionSavePayload } from "@/components/media/CaptionEditor";
import {
  extractMediaGroupDate,
  groupFeedItemsByDay,
} from "@/components/media/feed-dates";
import { FeedScrollFab } from "@/components/media/FeedScrollFab";
import {
  MediaGroupCard,
  TelegramInlineButton,
  TelegramInlineRow,
} from "@/components/media/MediaGroupCard";
import { SelectionActionBar } from "@/components/media/SelectionActionBar";
import { UploadMediaDialog } from "@/components/media/UploadMediaDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/AlertDialog";
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/PageState";
import { Pagination } from "@/components/ui/Pagination";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import { Select, type SelectOption } from "@/components/ui/Select";
import { TelegramDatePill } from "@/components/ui/TelegramInlineKeyboard";
import { useLiveStreamState } from "@/hooks/useLiveStream";
import { useMultiSelect } from "@/hooks/useMultiSelect";
import {
  api,
  type BulkActionResponse,
  type MediaGroup,
  type PostsAgeFilter,
  type PostsFilters,
} from "@/lib/api";
import {
  formatItemCount,
  formatNewPostsLabel,
  type TranslationKey,
} from "@/lib/i18n";
import {
  formatMediaGroupToastPayload,
  getModerationActionToastIntent,
  getModerationActionToastKey,
  getModerationDashboardDeltas,
  getVisibleMediaGroups,
  runOptimisticCaptionUpdate,
  runOptimisticGroupRemoval,
  scaleDashboardDeltas,
  useOptimisticModeration,
} from "@/lib/optimistic-moderation";
import { tgToast } from "@/lib/telegram-toast";
import { cn } from "@/lib/utils";
import { useSession } from "@/providers/SessionProvider";
import { postsRoute } from "@/router";

type ModerationAction = "ok" | "schedule" | "push" | "notok";
type BulkAction = "ok" | "schedule" | "notok";
type FeedViewMode = "chat" | "grid";

const SEARCH_DEBOUNCE_MS = 250;

const KIND_OPTIONS: ReadonlyArray<{
  value: PostsFilters["kind"];
  labelKey: TranslationKey;
}> = [
  { value: "all", labelKey: "allMedia" },
  { value: "image", labelKey: "imageOnly" },
  { value: "video", labelKey: "videoOnly" },
];

const LAYOUT_OPTIONS: ReadonlyArray<{
  value: PostsFilters["layout"];
  labelKey: TranslationKey;
}> = [
  { value: "all", labelKey: "allLayouts" },
  { value: "single", labelKey: "singlePosts" },
  { value: "group", labelKey: "groupedPosts" },
];

const AGE_OPTIONS: ReadonlyArray<{
  value: PostsAgeFilter;
  labelKey: TranslationKey;
}> = [
  { value: "all", labelKey: "ageAll" },
  { value: "24h", labelKey: "age24h" },
  { value: "7d", labelKey: "age7d" },
  { value: "30d", labelKey: "age30d" },
  { value: "older_30d", labelKey: "ageOlder30d" },
];

const STALE_DAY_PRESETS = [7, 14, 30, 60] as const;

const SHORTCUT_ITEMS: ReadonlyArray<{
  keys: string[];
  labelKey: TranslationKey;
}> = [
  { keys: ["j", "↓"], labelKey: "shortcutNextPost" },
  { keys: ["k", "↑"], labelKey: "shortcutPrevPost" },
  { keys: ["b"], labelKey: "shortcutBatch" },
  { keys: ["s"], labelKey: "shortcutSchedule" },
  { keys: ["p"], labelKey: "shortcutPush" },
  { keys: ["d"], labelKey: "shortcutReject" },
  { keys: ["e"], labelKey: "shortcutEditCaption" },
  { keys: ["x"], labelKey: "shortcutToggleSelect" },
  { keys: ["Space"], labelKey: "shortcutPreview" },
  { keys: ["Esc"], labelKey: "shortcutClearFocus" },
];

function getPostGroupKey(group: MediaGroup): string {
  return group.group_id || group.items.map((item) => item.path).join("|");
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(
    target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"]'),
  );
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return Boolean(
    target.closest(
      'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"]',
    ),
  );
}

function hasOpenModalDialog(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  return Boolean(
    document.querySelector('[role="dialog"], [role="alertdialog"]'),
  );
}

export function PostsPage() {
  const { language, t } = useSession();
  const queryClient = useQueryClient();
  const optimistic = useOptimisticModeration();
  const { newPostsCount, acknowledgeNewPosts } = useLiveStreamState();
  const search = postsRoute.useSearch();
  const navigate = postsRoute.useNavigate();

  const [searchInput, setSearchInput] = useState(search.q);
  const [viewMode, setViewMode] = useState<FeedViewMode>("chat");
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  const [editingGroupKey, setEditingGroupKey] = useState<string | null>(null);
  const [lightboxGroupKey, setLightboxGroupKey] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [purgeDays, setPurgeDays] = useState<number>(30);
  const lastRefillKeyRef = useRef<string>("");
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());

  // Sync local search input when URL changes externally (e.g., clear filters or history nav)
  useEffect(() => {
    setSearchInput(search.q);
  }, [search.q]);

  // Debounce search text updates into URL search params
  useEffect(() => {
    if (searchInput === search.q) {
      return;
    }
    const timer = window.setTimeout(() => {
      void navigate({
        search: (prev) => ({ ...prev, q: searchInput, page: 1 }),
        replace: true,
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [navigate, search.q, searchInput]);

  const query = useQuery({
    queryKey: [
      "posts",
      search.page,
      search.q,
      search.kind,
      search.layout,
      search.source,
      search.sort,
      search.age,
    ],
    queryFn: () =>
      api.getPosts(search.page, {
        q: search.q,
        kind: search.kind,
        layout: search.layout,
        source: search.source,
        sort: search.sort,
        ...(search.age !== "all" ? { age: search.age } : {}),
      }),
    placeholderData: keepPreviousData,
  });

  const purgeStaleMutation = useMutation({
    mutationFn: (days: number) => api.purgeStalePosts(days),
    onSuccess: async (result) => {
      if (result.trashed_count > 0) {
        tgToast.action(t("purgeStaleSuccess", { count: result.trashed_count }), {
          intent: "reject",
        });
      } else {
        tgToast.info(t("purgeStaleNone", { days: result.older_than_days }));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["posts"] }),
        queryClient.invalidateQueries({ queryKey: ["trash"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["swipe-review"] }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
    },
    onError: (error: Error) => {
      tgToast.error(t("toastActionFailed"), { description: error.message });
    },
  });

  // Sync URL when server clamps page number after filtering or moderating
  useEffect(() => {
    if (
      query.data &&
      !query.isPlaceholderData &&
      query.data.page !== search.page
    ) {
      void navigate({
        search: (prev) => ({ ...prev, page: query.data.page }),
        replace: true,
      });
    }
  }, [navigate, query.data, query.isPlaceholderData, search.page]);

  const visible = useMemo(
    () => getVisibleMediaGroups(query.data, optimistic, "posts"),
    [query.data, optimistic],
  );

  const dayGroups = useMemo(
    () =>
      groupFeedItemsByDay(
        visible.items,
        extractMediaGroupDate,
        language,
        {
          today: t("today"),
          yesterday: t("yesterday"),
        },
      ),
    [language, t, visible.items],
  );

  const multiSelect = useMultiSelect(visible.items, getPostGroupKey, {
    handleEscape: false,
  });

  const settledHiddenCount = optimistic.settledHiddenByScope.posts.size;

  // Keep focusedIndex clamped cleanly as items are moderated away
  useEffect(() => {
    if (focusedIndex < 0) {
      return;
    }
    if (visible.items.length === 0) {
      setFocusedIndex(-1);
    } else if (focusedIndex >= visible.items.length) {
      setFocusedIndex(visible.items.length - 1);
    }
  }, [focusedIndex, visible.items.length]);

  // If the current page empties while more items exist on subsequent pages and nothing is in flight,
  // trigger at most one clean refill without looping on dataUpdatedAt.
  useEffect(() => {
    if (visible.items.length > 0) {
      lastRefillKeyRef.current = "";
      return;
    }
    if (
      query.data &&
      !query.isPlaceholderData &&
      visible.totalItems > 0 &&
      !query.isFetching &&
      optimistic.inFlightCount === 0 &&
      settledHiddenCount === 0
    ) {
      const refillKey = `${search.page}:${visible.totalItems}`;
      if (lastRefillKeyRef.current !== refillKey) {
        lastRefillKeyRef.current = refillKey;
        void query.refetch();
      }
    }
  }, [
    optimistic.inFlightCount,
    query,
    search.page,
    settledHiddenCount,
    visible.items.length,
    visible.totalItems,
  ]);

  const handleModerationAction = useCallback(
    (group: MediaGroup, action: ModerationAction) => {
      const paths = group.items.map((item) => item.path);
      const toastPayload = formatMediaGroupToastPayload(group, paths, {
        photo: t("photo"),
        video: t("video"),
        album: t("album"),
      });
      void runOptimisticGroupRemoval({
        queryClient,
        scope: "posts",
        paths,
        dashboardDeltas: getModerationDashboardDeltas("posts", action),
        request: () =>
          api.postAction({
            action,
            origin: "posts",
            paths,
          }),
        successToast: {
          title: t(getModerationActionToastKey(action)),
          description: toastPayload.description,
          source: toastPayload.source,
          intent: getModerationActionToastIntent(action),
        },
        undo:
          action === "ok" || action === "schedule" || action === "notok"
            ? {
                action,
                label: t("undo"),
                successTitle: t("toastUndone"),
                errorTitle: t("toastUndoFailed"),
                description: toastPayload.description,
                source: toastPayload.source,
              }
            : undefined,
        errorToastTitle: t("toastActionFailed"),
      });
    },
    [queryClient, t],
  );

  const handleBulkAction = useCallback(
    (action: BulkAction) => {
      const selectedGroups = multiSelect.selectedItems;
      if (selectedGroups.length === 0) {
        return;
      }
      const groupsPayload = selectedGroups.map((group) =>
        group.items.map((item) => item.path),
      );
      const allPaths = groupsPayload.flat();
      const count = selectedGroups.length;
      multiSelect.clearSelection();

      void runOptimisticGroupRemoval({
        queryClient,
        scope: "posts",
        paths: allPaths,
        dashboardDeltas: scaleDashboardDeltas(
          getModerationDashboardDeltas("posts", action),
          count,
        ),
        request: () =>
          api.bulkAction({
            action,
            origin: "posts",
            groups: groupsPayload,
          }),
        successToast: {
          title: t(getModerationActionToastKey(action)),
          description: formatItemCount(count, language),
          intent: getModerationActionToastIntent(action),
        },
        resolveSuccessToast: (result) => {
          const bulk = result as BulkActionResponse | undefined;
          if (bulk && typeof bulk.processed === "number") {
            const failed = typeof bulk.failed === "number" ? bulk.failed : 0;
            return {
              description:
                failed > 0
                  ? t("toastBulkPartial", { processed: bulk.processed, failed })
                  : t("toastBulkSuccess", { count: bulk.processed }),
            };
          }
          return undefined;
        },
        undo: {
          action,
          label: t("undo"),
          successTitle: t("toastUndone"),
          errorTitle: t("toastUndoFailed"),
          description: formatItemCount(count, language),
        },
        errorToastTitle: t("toastActionFailed"),
      });
    },
    [language, multiSelect, queryClient, t],
  );

  const handleSaveCaption = useCallback(
    async (group: MediaGroup, payload: CaptionSavePayload) => {
      const paths = group.items.map((item) => item.path);
      await runOptimisticCaptionUpdate({
        queryClient,
        paths,
        caption: payload.caption,
        includeAttribution: payload.include_attribution,
        successToastTitle: t("toastCaptionSaved"),
        errorToastTitle: t("toastCaptionSaveFailed"),
      });
    },
    [queryClient, t],
  );

  const scrollCardIntoView = useCallback((groupKey: string) => {
    const el = cardRefs.current.get(groupKey);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, []);

  // Instant 0ms keyboard navigation in /posts
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        editingGroupKey !== null ||
        lightboxGroupKey !== null ||
        isEditableTarget(event.target) ||
        hasOpenModalDialog()
      ) {
        return;
      }

      if (event.key === "Escape") {
        if (focusedIndex >= 0 || multiSelect.selectionMode) {
          event.preventDefault();
          setFocusedIndex(-1);
          multiSelect.clearSelection();
        }
        return;
      }

      const items = visible.items;
      if (items.length === 0) {
        return;
      }

      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        const nextIndex =
          focusedIndex < 0 ? 0 : Math.min(items.length - 1, focusedIndex + 1);
        setFocusedIndex(nextIndex);
        const nextGroup = items[nextIndex];
        if (nextGroup) {
          scrollCardIntoView(getPostGroupKey(nextGroup));
        }
        return;
      }

      if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        const nextIndex = focusedIndex <= 0 ? 0 : focusedIndex - 1;
        setFocusedIndex(nextIndex);
        const nextGroup = items[nextIndex];
        if (nextGroup) {
          scrollCardIntoView(getPostGroupKey(nextGroup));
        }
        return;
      }

      const focusedGroup = focusedIndex >= 0 ? items[focusedIndex] : undefined;
      if (!focusedGroup) {
        return;
      }
      const focusedKey = getPostGroupKey(focusedGroup);
      const lower = event.key.toLowerCase();

      if (lower === "b") {
        event.preventDefault();
        handleModerationAction(focusedGroup, "ok");
      } else if (lower === "s") {
        event.preventDefault();
        handleModerationAction(focusedGroup, "schedule");
      } else if (lower === "p") {
        event.preventDefault();
        handleModerationAction(focusedGroup, "push");
      } else if (lower === "d") {
        event.preventDefault();
        handleModerationAction(focusedGroup, "notok");
      } else if (lower === "e") {
        event.preventDefault();
        setEditingGroupKey(focusedKey);
      } else if (lower === "x") {
        event.preventDefault();
        multiSelect.toggleSelect(focusedKey, false);
      } else if (
        event.key === " " &&
        !isInteractiveActivationTarget(event.target)
      ) {
        event.preventDefault();
        setLightboxGroupKey(focusedKey);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    editingGroupKey,
    focusedIndex,
    handleModerationAction,
    lightboxGroupKey,
    multiSelect,
    scrollCardIntoView,
    visible.items,
  ]);

  const sourceOptions = useMemo<SelectOption<string>[]>(() => {
    const rawSources = query.data?.filters.sources ?? [];
    const uniqueSources = Array.from(new Set(rawSources));
    if (
      search.source &&
      search.source !== "all" &&
      !uniqueSources.includes(search.source)
    ) {
      uniqueSources.unshift(search.source);
    }
    return [
      { value: "all", label: t("allSources") },
      ...uniqueSources.map((src) => ({ value: src, label: src })),
    ];
  }, [query.data?.filters.sources, search.source, t]);

  const sortOptions = useMemo<SelectOption<PostsFilters["sort"]>[]>(
    () => [
      { value: "newest", label: t("newestFirst") },
      { value: "oldest", label: t("oldestFirst") },
    ],
    [t],
  );

  const hasActiveFilters = Boolean(
    search.q.trim() !== "" ||
      search.kind !== "all" ||
      search.layout !== "all" ||
      search.source !== "all" ||
      search.sort !== "newest" ||
      search.age !== "all",
  );

  const updateFilter = <K extends keyof PostsFilters>(
    key: K,
    value: PostsFilters[K],
  ) => {
    void navigate({
      search: (prev) => ({ ...prev, [key]: value, page: 1 }),
    });
  };

  const clearAllFilters = () => {
    setSearchInput("");
    void navigate({
      search: {
        page: 1,
        q: "",
        kind: "all",
        layout: "all",
        source: "all",
        sort: "newest",
        age: "all",
      },
    });
  };

  const handlePageChange = (nextPage: number) => {
    multiSelect.clearSelection();
    setFocusedIndex(-1);
    void navigate({
      search: (prev) => ({ ...prev, page: nextPage }),
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const handleRefresh = () => {
    acknowledgeNewPosts();
    void query.refetch();
  };

  const handleLoadNewPosts = () => {
    acknowledgeNewPosts();
    void query.refetch();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (query.isLoading && !query.data) {
    return (
      <div>
        <PageHeader title={t("posts")} />
        <div
          className={cn(
            "mx-auto w-full pt-5",
            viewMode === "chat" ? "max-w-[680px]" : "max-w-[1360px]",
          )}
        >
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
    );
  }

  if (query.isError && !query.data) {
    return (
      <div>
        <PageHeader title={t("posts")} />
        <div
          className={cn(
            "mx-auto w-full pt-5",
            viewMode === "chat" ? "max-w-[680px]" : "max-w-[1360px]",
          )}
        >
          <ErrorState
            message={t("errorPrefix", {
              message: query.error?.message ?? t("unexpectedError"),
            })}
            retryLabel={t("retry")}
            onRetry={() => void query.refetch()}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        </div>
      </div>
    );
  }

  const data = query.data!;
  const isWaitingForRefill =
    visible.items.length === 0 &&
    visible.totalItems > 0 &&
    (query.isFetching || optimistic.scopeCounts.posts > 0);

  return (
    <div>
      <PageHeader
        title={t("posts")}
        count={visible.totalItems}
        className={viewMode === "grid" ? "max-w-[1360px]" : undefined}
        description={
          hasActiveFilters
            ? t("filteredItems", { count: visible.totalItems })
            : formatItemCount(visible.totalItems, language)
        }
        actions={
          <>
            {/* View mode toggle: Telegram Web A pill switcher */}
            <div
              role="group"
              aria-label={t("layout")}
              className="inline-flex items-center rounded-full bg-black/[0.05] p-0.5 dark:bg-white/[0.08]"
            >
              <button
                type="button"
                aria-label={t("chatView")}
                aria-pressed={viewMode === "chat"}
                onClick={() => setViewMode("chat")}
                className={cn(
                  "tap-pressable inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors duration-150",
                  viewMode === "chat"
                    ? "bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:bg-white/[0.14] dark:text-white"
                    : "text-text/75 hover:text-text",
                )}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{t("chatView")}</span>
              </button>
              <button
                type="button"
                aria-label={t("gridView")}
                aria-pressed={viewMode === "grid"}
                onClick={() => setViewMode("grid")}
                className={cn(
                  "tap-pressable inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors duration-150",
                  viewMode === "grid"
                    ? "bg-surface text-tg-link shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:bg-white/[0.14] dark:text-white"
                    : "text-text/75 hover:text-text",
                )}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{t("gridView")}</span>
              </button>
            </div>

            <Button
              type="button"
              variant={multiSelect.selectionMode ? "primary" : "secondary"}
              size="sm"
              disabled={visible.items.length === 0 && !multiSelect.selectionMode}
              onClick={multiSelect.toggleSelectionMode}
              aria-pressed={multiSelect.selectionMode}
            >
              <CheckSquare className="h-4 w-4" aria-hidden="true" />
              <span>{t("select")}</span>
            </Button>

            {multiSelect.selectionMode && visible.items.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="header-select-all-button"
                onClick={multiSelect.toggleSelectAll}
                className="bg-accent-soft/80 text-tg-link hover:bg-accent-soft hover:text-tg-link"
              >
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  {multiSelect.allSelected ? t("deselectAll") : t("selectAll")}
                </span>
              </Button>
            ) : null}

            <Popover>
              <PopoverTrigger
                aria-label={t("keyboardShortcuts")}
                title={t("keyboardShortcuts")}
                className="tap-pressable inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-text-secondary transition-colors duration-150 hover:bg-black/[0.09] hover:text-text dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </PopoverTrigger>
              <PopoverContent align="end" side="bottom" className="w-[260px] p-3">
                <p className="mb-2 text-xs font-semibold text-text">
                  {t("keyboardShortcuts")}
                </p>
                <ul className="space-y-1.5 text-xs">
                  {SHORTCUT_ITEMS.map((item) => (
                    <li
                      key={item.labelKey}
                      className="flex items-center justify-between gap-2 text-text-secondary"
                    >
                      <span>{t(item.labelKey)}</span>
                      <span className="flex items-center gap-1">
                        {item.keys.map((key) => (
                          <kbd
                            key={key}
                            className="rounded-[5px] border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] leading-none text-text"
                          >
                            {key}
                          </kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>

            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setUploadOpen(true)}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{t("uploadMedia")}</span>
            </Button>

            <AlertDialog>
              <AlertDialogTrigger
                disabled={purgeStaleMutation.isPending}
                className={buttonClasses({ variant: "secondary", size: "sm" })}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>{t("purgeStale")}</span>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("purgeStaleTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("purgeStaleDescription")}
                  </AlertDialogDescription>
                </AlertDialogHeader>

                <div className="mt-4 space-y-3">
                  <div
                    role="group"
                    aria-label={t("purgeStaleDaysLabel")}
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {STALE_DAY_PRESETS.map((days) => {
                      const active = purgeDays === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setPurgeDays(days)}
                          className={cn(
                            "tap-pressable inline-flex h-8 cursor-pointer items-center justify-center rounded-full px-3 text-xs font-semibold tabular-nums transition-colors duration-150",
                            active
                              ? "bg-[#3390EC] text-white dark:bg-[#8774E1]"
                              : "bg-black/[0.06] text-text hover:bg-black/[0.1] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]",
                          )}
                        >
                          {t("purgeStaleDaysOption", { days })}
                        </button>
                      );
                    })}
                  </div>

                  <label className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-text-secondary">
                      {t("purgeStaleDaysLabel")}
                    </span>
                    <Input
                      type="number"
                      min={1}
                      max={3650}
                      aria-label={t("purgeStaleDaysLabel")}
                      value={purgeDays}
                      onChange={(event) => {
                        const val = Number(event.target.value);
                        if (!Number.isNaN(val)) {
                          setPurgeDays(Math.max(1, Math.min(3650, Math.round(val))));
                        }
                      }}
                      className="h-8 w-24 text-center font-mono text-xs tabular-nums"
                    />
                  </label>
                </div>

                <AlertDialogFooter>
                  <AlertDialogCancel disabled={purgeStaleMutation.isPending}>
                    {t("cancel")}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    variant="danger"
                    disabled={purgeStaleMutation.isPending || purgeDays < 1}
                    onClick={() => purgeStaleMutation.mutate(purgeDays)}
                  >
                    {t("purgeStaleConfirm")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <Button
              variant="secondary"
              size="sm"
              disabled={query.isFetching}
              onClick={handleRefresh}
            >
              <RefreshCw
                className={cn(
                  "h-4 w-4",
                  query.isFetching && "animate-spin motion-reduce:animate-none",
                )}
              />
              <span>{t("refresh")}</span>
            </Button>
          </>
        }
      />

      {/* Floating Liquid Glass Selection Bar (replaces filter island when items are selected) */}
      {multiSelect.selectedCount > 0 ? (
        <SelectionActionBar
          selectedCount={multiSelect.selectedCount}
          allSelected={multiSelect.allSelected}
          onClear={multiSelect.clearSelection}
          onToggleSelectAll={multiSelect.toggleSelectAll}
          maxWidthClassName={
            viewMode === "chat" ? "max-w-[680px]" : "max-w-[1360px]"
          }
          actions={
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleBulkAction("ok")}
                className="rounded-full bg-success-soft/80 text-success-ink hover:bg-success-soft hover:text-success-ink"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("sendToBatch")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleBulkAction("schedule")}
                className="rounded-full bg-scheduled-soft/80 text-scheduled-ink hover:bg-scheduled-soft hover:text-scheduled-ink"
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("schedule")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => handleBulkAction("notok")}
                className="rounded-full bg-danger-soft/80 text-danger-ink hover:bg-danger-soft hover:text-danger-ink"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("moveToTrash")}</span>
              </Button>
            </>
          }
        />
      ) : (
        /* Floating Telegram Web A Liquid Glass Filter Island */
        <section
          aria-label={t("search")}
          className={cn(
            "weba-glass-island mx-auto mt-2.5 flex w-full min-w-0 flex-col gap-2 rounded-[20px] p-3 sm:rounded-[22px] sm:p-3.5",
            viewMode === "chat" ? "max-w-[680px]" : "max-w-[1360px]",
          )}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {/* Debounced Telegram rounded-full search input */}
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
              <Input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={t("searchPostsPlaceholder")}
                aria-label={t("search")}
                className="h-9 rounded-full border-transparent bg-black/[0.05] pl-9 pr-8 text-[13.5px] focus-visible:border-accent focus-visible:bg-surface dark:bg-white/[0.07] dark:focus-visible:bg-surface"
              />
              {searchInput ? (
                <button
                  type="button"
                  aria-label={t("clear")}
                  onClick={() => {
                    setSearchInput("");
                    void navigate({
                      search: (prev) => ({ ...prev, q: "", page: 1 }),
                      replace: true,
                    });
                  }}
                  className="tap-pressable absolute top-1/2 right-2 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-text-secondary hover:bg-black/[0.06] hover:text-text dark:hover:bg-white/[0.1]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            {/* Media kind pill toggle */}
            <div
              role="group"
              aria-label={t("mediaType")}
              className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[16px] bg-black/[0.05] p-0.5 sm:shrink-0 sm:rounded-full dark:bg-white/[0.07]"
            >
              {KIND_OPTIONS.map((option) => {
                const active = search.kind === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateFilter("kind", option.value)}
                    className={cn(
                      "tap-pressable inline-flex h-8 cursor-pointer items-center justify-center rounded-full px-3 text-xs font-medium transition-colors duration-150",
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

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* Layout filter pills */}
            <div
              role="group"
              aria-label={t("layout")}
              className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[16px] bg-black/[0.05] p-0.5 sm:rounded-full dark:bg-white/[0.07]"
            >
              {LAYOUT_OPTIONS.map((option) => {
                const active = search.layout === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateFilter("layout", option.value)}
                    className={cn(
                      "tap-pressable inline-flex h-7 cursor-pointer items-center justify-center rounded-full px-2.5 text-xs font-medium transition-colors duration-150",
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

            {/* Source filter pill dropdown */}
            <div className="min-w-[132px] flex-1 sm:max-w-[220px]">
              <Select
                value={search.source}
                onValueChange={(value) => updateFilter("source", value)}
                options={sourceOptions}
                aria-label={t("source")}
                placeholder={t("allSources")}
                className="h-8 rounded-full border-transparent bg-black/[0.05] px-3 text-xs hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
              />
            </div>

            {/* Sort pill dropdown */}
            <div className="min-w-[132px] flex-1 sm:w-[152px] sm:flex-initial">
              <Select
                value={search.sort}
                onValueChange={(value) => updateFilter("sort", value)}
                options={sortOptions}
                aria-label={t("sortOrder")}
                className="h-8 rounded-full border-transparent bg-black/[0.05] px-3 text-xs hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
              />
            </div>

            {/* Age filter pills */}
            <div
              role="group"
              aria-label={t("ageFilter")}
              className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[16px] bg-black/[0.05] p-0.5 sm:rounded-full dark:bg-white/[0.07]"
            >
              {AGE_OPTIONS.map((option) => {
                const active = search.age === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateFilter("age", option.value)}
                    className={cn(
                      "tap-pressable inline-flex h-7 cursor-pointer items-center justify-center rounded-full px-2.5 text-xs font-medium transition-colors duration-150",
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

            {hasActiveFilters ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearAllFilters}
                className="ml-auto h-8 rounded-full px-3 text-xs text-tg-link hover:bg-accent-soft hover:text-tg-link"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{t("clearFilters")}</span>
              </Button>
            ) : null}
          </div>
        </section>
      )}

      {/* Posts media bubbles over Telegram wallpaper */}
      <div
        className={cn(
          "mx-auto w-full space-y-4 pt-3.5 sm:pt-4",
          viewMode === "chat" ? "max-w-[680px]" : "max-w-[1360px]",
        )}
      >
        {newPostsCount > 0 ? (
          <div
            className={cn(
              "sticky z-10 flex justify-center",
              multiSelect.selectedCount > 0
                ? "top-[8rem] lg:top-[8.5rem]"
                : "top-[4.25rem] lg:top-[5rem]",
            )}
          >
            <button
              type="button"
              data-testid="new-posts-pill"
              onClick={handleLoadNewPosts}
              className="weba-glass-accent tap-pressable inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold text-white tabular-nums transition-[transform,filter] duration-150 hover:brightness-105"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full bg-white/90"
              />
              <span>{formatNewPostsLabel(newPostsCount, language)}</span>
            </button>
          </div>
        ) : null}

        {isWaitingForRefill ? (
          <LoadingState
            label={t("loading")}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
          />
        ) : visible.items.length === 0 ? (
          <EmptyState
            title={hasActiveFilters ? t("noPostsMatchFilters") : t("noPosts")}
            icon={<FileText className="h-5 w-5" />}
            className="weba-glass-island rounded-[24px] border-transparent bg-surface/72"
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                  <RotateCcw className="h-4 w-4" />
                  <span>{t("clearFilters")}</span>
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={query.isFetching}
                  onClick={handleRefresh}
                >
                  <RefreshCw
                    className={cn(
                      "h-4 w-4",
                      query.isFetching && "animate-spin motion-reduce:animate-none",
                    )}
                  />
                  <span>{t("refresh")}</span>
                </Button>
              )
            }
          />
        ) : viewMode === "chat" ? (
          <div
            data-testid="posts-grid"
            data-view={viewMode}
            className={cn(
              "flex flex-col gap-3.5 transition-opacity duration-150",
              query.isPlaceholderData && query.isFetching
                ? "opacity-65"
                : "opacity-100",
            )}
          >
            {dayGroups.map((dayGroup) => (
              <div key={dayGroup.key} className="flex flex-col gap-3.5">
                {dayGroup.label ? (
                  <TelegramDatePill
                    sticky
                    data-testid="posts-day-divider"
                    stickyOffsetClassName={
                      multiSelect.selectedCount > 0
                        ? "top-[8rem] lg:top-[8.5rem]"
                        : undefined
                    }
                  >
                    {dayGroup.label}
                  </TelegramDatePill>
                ) : null}

                {dayGroup.items.map(({ item: group, index: idx }) => {
                  const groupKey = getPostGroupKey(group);
                  const isFocused = idx === focusedIndex;
                  const isSelected = multiSelect.isSelected(groupKey);
                  return (
                    <MediaGroupCard
                      key={groupKey}
                      group={group}
                      viewMode={viewMode}
                      cardRef={(el) => {
                        if (el) {
                          cardRefs.current.set(groupKey, el);
                        } else {
                          cardRefs.current.delete(groupKey);
                        }
                      }}
                      focused={isFocused}
                      selectable
                      selected={isSelected}
                      selectionMode={multiSelect.selectionMode}
                      onToggleSelect={(shiftKey) =>
                        multiSelect.toggleSelect(groupKey, shiftKey)
                      }
                      onSaveCaption={(payload) =>
                        handleSaveCaption(group, payload)
                      }
                      editingCaption={editingGroupKey === groupKey}
                      onEditingCaptionChange={(editing) =>
                        setEditingGroupKey(editing ? groupKey : null)
                      }
                      lightboxOpen={lightboxGroupKey === groupKey}
                      onLightboxOpenChange={(open) =>
                        setLightboxGroupKey(open ? groupKey : null)
                      }
                      actionsColumns={1}
                      actions={
                        <>
                          <TelegramInlineRow columns={2}>
                            <TelegramInlineButton
                              tone="success"
                              onClick={() => handleModerationAction(group, "ok")}
                            >
                              <Layers />
                              <span className="truncate">{t("sendToBatch")}</span>
                            </TelegramInlineButton>
                            <TelegramInlineButton
                              tone="scheduled"
                              onClick={() =>
                                handleModerationAction(group, "schedule")
                              }
                            >
                              <Clock />
                              <span className="truncate">{t("schedule")}</span>
                            </TelegramInlineButton>
                          </TelegramInlineRow>
                          <TelegramInlineRow columns={2}>
                            <TelegramInlineButton
                              tone="accent"
                              externalGlyph
                              onClick={() =>
                                handleModerationAction(group, "push")
                              }
                            >
                              <Send />
                              <span className="truncate">{t("pushNow")}</span>
                            </TelegramInlineButton>
                            <TelegramInlineButton
                              tone="danger"
                              onClick={() =>
                                handleModerationAction(group, "notok")
                              }
                            >
                              <X />
                              <span className="truncate">{t("reject")}</span>
                            </TelegramInlineButton>
                          </TelegramInlineRow>
                        </>
                      }
                    />
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          <div
            data-testid="posts-grid"
            data-view={viewMode}
            className={cn(
              "grid grid-cols-1 gap-3.5 transition-opacity duration-150 sm:grid-cols-2 lg:grid-cols-3",
              query.isPlaceholderData && query.isFetching
                ? "opacity-65"
                : "opacity-100",
            )}
          >
            {visible.items.map((group, idx) => {
              const groupKey = getPostGroupKey(group);
              const isFocused = idx === focusedIndex;
              const isSelected = multiSelect.isSelected(groupKey);
              return (
                <MediaGroupCard
                  key={groupKey}
                  group={group}
                  viewMode={viewMode}
                  cardRef={(el) => {
                    if (el) {
                      cardRefs.current.set(groupKey, el);
                    } else {
                      cardRefs.current.delete(groupKey);
                    }
                  }}
                  focused={isFocused}
                  selectable
                  selected={isSelected}
                  selectionMode={multiSelect.selectionMode}
                  onToggleSelect={(shiftKey) =>
                    multiSelect.toggleSelect(groupKey, shiftKey)
                  }
                  onSaveCaption={(payload) => handleSaveCaption(group, payload)}
                  editingCaption={editingGroupKey === groupKey}
                  onEditingCaptionChange={(editing) =>
                    setEditingGroupKey(editing ? groupKey : null)
                  }
                  lightboxOpen={lightboxGroupKey === groupKey}
                  onLightboxOpenChange={(open) =>
                    setLightboxGroupKey(open ? groupKey : null)
                  }
                  actionsColumns={1}
                  actions={
                    <>
                      <TelegramInlineRow columns={2}>
                        <TelegramInlineButton
                          tone="success"
                          onClick={() => handleModerationAction(group, "ok")}
                        >
                          <Layers />
                          <span className="truncate">{t("sendToBatch")}</span>
                        </TelegramInlineButton>
                        <TelegramInlineButton
                          tone="scheduled"
                          onClick={() => handleModerationAction(group, "schedule")}
                        >
                          <Clock />
                          <span className="truncate">{t("schedule")}</span>
                        </TelegramInlineButton>
                      </TelegramInlineRow>
                      <TelegramInlineRow columns={2}>
                        <TelegramInlineButton
                          tone="accent"
                          externalGlyph
                          onClick={() => handleModerationAction(group, "push")}
                        >
                          <Send />
                          <span className="truncate">{t("pushNow")}</span>
                        </TelegramInlineButton>
                        <TelegramInlineButton
                          tone="danger"
                          onClick={() => handleModerationAction(group, "notok")}
                        >
                          <X />
                          <span className="truncate">{t("reject")}</span>
                        </TelegramInlineButton>
                      </TelegramInlineRow>
                    </>
                  }
                />
              );
            })}
          </div>
        )}

        <Pagination
          page={data.page}
          totalPages={data.total_pages}
          onPageChange={handlePageChange}
          className="weba-glass rounded-[22px] px-4 py-2.5"
        />
      </div>

      <FeedScrollFab
        newCount={newPostsCount}
        onAction={newPostsCount > 0 ? handleLoadNewPosts : undefined}
      />

      <UploadMediaDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        defaultDestination="posts"
      />
    </div>
  );
}

export default PostsPage;
