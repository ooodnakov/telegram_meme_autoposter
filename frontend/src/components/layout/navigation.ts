import {
  Activity,
  BarChart3,
  Clock,
  FileText,
  Hand,
  LayoutDashboard,
  Layers,
  Lightbulb,
  Settings2,
  Trash2,
  Trophy,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { TelegramPeerColor } from "@/components/ui/TelegramAvatar";
import type { DashboardSummary } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";

export type AppRoutePath =
  | "/"
  | "/swipe-review"
  | "/suggestions"
  | "/posts"
  | "/batch"
  | "/queue"
  | "/trash"
  | "/stats"
  | "/leaderboard"
  | "/jobs"
  | "/events"
  | "/settings";

export type DashboardCountKey = keyof Pick<
  DashboardSummary,
  "suggestions_count" | "posts_count" | "batch_count" | "scheduled_count" | "trash_count"
>;

export interface NavItemConfig {
  to: AppRoutePath;
  labelKey: TranslationKey;
  previewKey: TranslationKey;
  icon: LucideIcon;
  peerColor: TelegramPeerColor;
  group: "overview" | "moderation" | "operations" | "analytics";
  countKey?: DashboardCountKey;
  countTone?: "accent" | "muted";
}

export const NAV_ITEMS: ReadonlyArray<NavItemConfig> = [
  {
    to: "/",
    labelKey: "dashboard",
    previewKey: "navPreviewDashboard",
    icon: LayoutDashboard,
    peerColor: "sky",
    group: "overview",
  },
  {
    to: "/swipe-review",
    labelKey: "swipeReview",
    previewKey: "navPreviewSwipe",
    icon: Hand,
    peerColor: "orange",
    group: "moderation",
  },
  {
    to: "/suggestions",
    labelKey: "suggestions",
    previewKey: "noSuggestions",
    icon: Lightbulb,
    peerColor: "green",
    group: "moderation",
    countKey: "suggestions_count",
    countTone: "accent",
  },
  {
    to: "/posts",
    labelKey: "posts",
    previewKey: "allReviewed",
    icon: FileText,
    peerColor: "blue",
    group: "moderation",
    countKey: "posts_count",
    countTone: "accent",
  },
  {
    to: "/batch",
    labelKey: "batch",
    previewKey: "noBatch",
    icon: Layers,
    peerColor: "teal",
    group: "operations",
    countKey: "batch_count",
    countTone: "accent",
  },
  {
    to: "/queue",
    labelKey: "queue",
    previewKey: "scheduledMessages",
    icon: Clock,
    peerColor: "violet",
    group: "operations",
    countKey: "scheduled_count",
    countTone: "accent",
  },
  {
    to: "/trash",
    labelKey: "trash",
    previewKey: "noTrash",
    icon: Trash2,
    peerColor: "rose",
    group: "operations",
    countKey: "trash_count",
    countTone: "muted",
  },
  {
    to: "/stats",
    labelKey: "analytics",
    previewKey: "navPreviewStats",
    icon: BarChart3,
    peerColor: "indigo",
    group: "analytics",
  },
  {
    to: "/leaderboard",
    labelKey: "leaderboard",
    previewKey: "navPreviewLeaderboard",
    icon: Trophy,
    peerColor: "amber",
    group: "analytics",
  },
  {
    to: "/jobs",
    labelKey: "jobs",
    previewKey: "navPreviewJobs",
    icon: Workflow,
    peerColor: "slate",
    group: "analytics",
  },
  {
    to: "/events",
    labelKey: "events",
    previewKey: "navPreviewEvents",
    icon: Activity,
    peerColor: "slate",
    group: "analytics",
  },
  {
    to: "/settings",
    labelKey: "settings",
    previewKey: "navPreviewSettings",
    icon: Settings2,
    peerColor: "slate",
    group: "analytics",
  },
];

export const NAV_GROUPS: ReadonlyArray<{
  id: NavItemConfig["group"];
  labelKey?: TranslationKey;
}> = [
  { id: "overview" },
  { id: "moderation", labelKey: "moderationGroup" },
  { id: "operations", labelKey: "operationsGroup" },
  { id: "analytics", labelKey: "analyticsGroup" },
];

export const MOBILE_TAB_ITEMS: ReadonlyArray<{
  to: AppRoutePath;
  labelKey: TranslationKey;
  icon: LucideIcon;
  countKey?: DashboardCountKey;
}> = [
  { to: "/swipe-review", labelKey: "swipeReviewShort", icon: Hand },
  { to: "/posts", labelKey: "posts", icon: FileText, countKey: "posts_count" },
  {
    to: "/suggestions",
    labelKey: "suggestions",
    icon: Lightbulb,
    countKey: "suggestions_count",
  },
  { to: "/queue", labelKey: "queue", icon: Clock, countKey: "scheduled_count" },
];

export function getNavItemByPath(pathname?: string | null): NavItemConfig | undefined {
  if (!pathname) {
    return undefined;
  }
  return NAV_ITEMS.find((item) => item.to === pathname);
}
