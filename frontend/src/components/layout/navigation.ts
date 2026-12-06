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
  icon: LucideIcon;
  group: "overview" | "moderation" | "operations" | "analytics";
  countKey?: DashboardCountKey;
  countTone?: "accent" | "muted";
}

export const NAV_ITEMS: ReadonlyArray<NavItemConfig> = [
  {
    to: "/",
    labelKey: "dashboard",
    icon: LayoutDashboard,
    group: "overview",
  },
  {
    to: "/swipe-review",
    labelKey: "swipeReview",
    icon: Hand,
    group: "moderation",
  },
  {
    to: "/suggestions",
    labelKey: "suggestions",
    icon: Lightbulb,
    group: "moderation",
    countKey: "suggestions_count",
    countTone: "accent",
  },
  {
    to: "/posts",
    labelKey: "posts",
    icon: FileText,
    group: "moderation",
    countKey: "posts_count",
    countTone: "accent",
  },
  {
    to: "/batch",
    labelKey: "batch",
    icon: Layers,
    group: "operations",
    countKey: "batch_count",
    countTone: "accent",
  },
  {
    to: "/queue",
    labelKey: "queue",
    icon: Clock,
    group: "operations",
    countKey: "scheduled_count",
    countTone: "accent",
  },
  {
    to: "/trash",
    labelKey: "trash",
    icon: Trash2,
    group: "operations",
    countKey: "trash_count",
    countTone: "muted",
  },
  {
    to: "/stats",
    labelKey: "analytics",
    icon: BarChart3,
    group: "analytics",
  },
  {
    to: "/leaderboard",
    labelKey: "leaderboard",
    icon: Trophy,
    group: "analytics",
  },
  {
    to: "/jobs",
    labelKey: "jobs",
    icon: Workflow,
    group: "analytics",
  },
  {
    to: "/events",
    labelKey: "events",
    icon: Activity,
    group: "analytics",
  },
  {
    to: "/settings",
    labelKey: "settings",
    icon: Settings2,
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
