# Telegram Meme Autoposter — WebUI Design System (`DESIGN.md`)

> Single source of truth for Wave 1 foundation and Wave 2 page builders (`webui-moderation`, `webui-queue-ops`, `webui-analytics`).
> **Mode:** Operate · **Visual World:** Telegram Web (Day & Night)

---

## 1. Direction

- **Product:** Moderation and publishing console for Telegram meme channel administrators — triaging submissions, curating albums, scheduling batches, and monitoring channel telemetry.
- **Character:** Utilitarian, brisk, Telegram-native.
- **World:** Telegram Web Desktop & Mobile (Day paper-white surfaces on cool light-gray canvas; Night deep blue-slate surfaces). Content (memes, videos, charts) carries the color; chrome stays quiet.
- **Moments:**
  1. Tactile spring-driven swipe moderation deck & fullscreen media lightbox.
  2. Crisp Apache ECharts trend and activity graphs.
- **Signature:** Telegram-style unread count pills on sidebar links + quiet keyboard shortcut keycaps (`⌘K`, arrows) for high-tempo triage.

### Hard Anti-Slop Bans (Enforced Across All Pages)
- **NO** purple/violet/rainbow gradients, gradient text, radial color washes, neon glows, or glossy glassmorphism cards (`glass-card` is deleted).
- **NO** eyebrow/kicker badges stacked above page headings. The page heading speaks for itself.
- **NO** uppercase wide-tracked micro-labels (`uppercase tracking-widest`). Use sentence case (`Search`, `Media type`, `Source`).
- **NO** emoji as UI icons or labels. Use `lucide-react` exclusively (`16px` or `18px`, consistent stroke).
- **NO** `transition-all`, `animate-pulse` on non-live elements, `scale(0)` enter animations, or animations on `Cmd+K` / keyboard shortcuts.
- **NO** nested cards inside cards. Use hairline dividers (`border-border`) or subtle surface wells (`bg-surface-2`).
- **NO** decorative mini-icons, sparklines, or progress rings stuffed into stat cards. A stat tile is label + tabular figure + optional comparison delta.

---

## 2. Color Tokens (`src/styles/theme.css`)

All semantic colors are exposed as Tailwind v4 `@theme inline` tokens (`bg-bg`, `bg-surface`, `bg-surface-2`, `hover:bg-hover`, `border-border`, `text-text`, `text-text-secondary`, `text-text-muted`, `bg-accent`, `text-accent`, etc.). Never hardcode hex values inside components (except inside `getChartPalette()` in `src/components/charts/EChart.tsx`).

| Token | Day (Light) | Night (Dark) | Role |
|---|---|---|---|
| `--bg` (`bg-bg`) | `#F4F4F5` | `#0E1621` | App viewport canvas |
| `--surface` (`bg-surface`) | `#FFFFFF` | `#17212B` | Primary cards, sidebar, topbar, modals |
| `--surface-2` (`bg-surface-2`) | `#F0F2F5` | `#202B36` | Input fills, recessed wells, segmented tracks |
| `--hover` (`bg-hover`) | `#E8ECEF` | `#232E3C` | Interactive row/button hover fill |
| `--border` (`border-border`) | `rgba(15, 20, 25, 0.08)` | `rgba(255, 255, 255, 0.075)` | Default 1px hairline border |
| `--border-strong` (`border-border-strong`) | `rgba(15, 20, 25, 0.15)` | `rgba(255, 255, 255, 0.16)` | Input focus/hover & elevated edges |
| `--accent` (`bg-accent` / `text-accent`) | `#3390EC` | `#4EA4F6` | Primary CTA, active nav indicator, focus ring |
| `--accent-hover` | `#2780D8` | `#64B1FA` | Primary CTA hover |
| `--accent-soft` (`bg-accent-soft`) | `rgba(51, 144, 236, 0.11)` | `rgba(78, 164, 246, 0.14)` | Active nav pill, selection tint |
| `--accent-fg` (`text-accent-fg`) | `#FFFFFF` | `#0E1621` | High-contrast ink on `--accent` fill (≥4.5:1) |
| `--text` (`text-text`) | `#0F1419` | `#F5F5F5` | Primary headings & body copy |
| `--text-secondary` (`text-text-secondary`) | `#707579` | `#8D9AA8` | Metadata, captions, placeholders (≥4.5:1) |
| `--text-muted` (`text-text-muted`) | `#9BA1A6` | `#6C7883` | Disabled hints, dividers, subtle icons only |
| `--success` / `--success-ink` / `--success-solid` + `--success-fg` | `#31B545` / `#1D7A2C` / `#1D7A2C` + `#FFFFFF` (5.42:1) | `#4CC764` / `#5FD475` / `#4CC764` + `#0E1621` (8.36:1) | Approved, published, healthy job & solid action button |
| `--warning` / `--warning-ink` | `#D9820B` / `#9A5A04` | `#F0B429` / `#F2C14E` | Paused, overdue, scheduled warnings |
| `--danger` / `--danger-ink` / `--danger-solid` + `--danger-fg` | `#E53935` / `#C62828` / `#C62828` + `#FFFFFF` (5.62:1) | `#EC5B56` / `#F27671` / `#EC5B56` + `#0E1621` (5.36:1) | Reject, delete forever, failed job & solid danger button |
| `--scheduled` / `--scheduled-ink` | `#6C5CE7` / `#5544D1` | `#9B8AFA` / `#ADA0FC` | Queued/scheduled state badge & series |

---

## 3. Typography

- **Primary Sans:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`
- **Monospace (paths, IDs, Valkey keys, timestamps, keycaps):** `ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace`
- **Weights:** `400` (body), `500` (labels, buttons, nav items), `600` (page titles, section headings, KPI values). Never use `700–900`.
- **Scale:**
  - Page title (`PageHeader`): `text-xl sm:text-2xl font-semibold tracking-[-0.02em] leading-tight`
  - Section title (`CardTitle`): `text-base font-semibold tracking-[-0.01em]`
  - Body / row label: `text-sm leading-5` (`14px`)
  - Metadata / helper text: `text-xs leading-4 text-text-secondary` (`12px`)
  - Never apply negative tracking to text smaller than `16px`.
- **Numbers:** Apply `tabular-nums` (`font-variant-numeric: tabular-nums`) on ALL KPI figures, counts, badges, timestamps, percentages, and table numeric columns.

---

## 4. Spacing, Layout & Radii

- **Grid:** Strict 4px rhythm (`gap-2`, `gap-3`, `gap-4`, `gap-6`; `p-3`, `p-4`, `p-5`, `p-6`). No arbitrary pixel nudges (`mt-[13px]`).
- **App Shell Proportions:**
  - Desktop (`lg:` ≥ 1024px): Fixed `256px` left Telegram sidebar (`w-64`), fluid main viewport capped at `max-w-[1440px] mx-auto px-6 py-6`.
  - Mobile (`< 1024px`): Compact `56px` sticky top header + slide-over drawer + `60px` Telegram bottom tab bar (`pb-[calc(60px+env(safe-area-inset-bottom))]`).
- **Radii (nested radii add up: `inner = outer - padding`):**
  - Controls (buttons, inputs, selects, keycaps): `rounded-[10px]` (`--radius-md`)
  - Cards & dialogs: `rounded-[14px]` (`--radius-lg`)
  - Inner media inside padded cards (`p-3` = 12px → min `8px` inner): `rounded-[10px]`
  - Badges / unread counters: `rounded-full` (small pills only)
- **Elevation (Declare Once — Border OR Shadow, Never Both Ghost-Card Style):**
  - Standard cards on Day & Night: `bg-surface border border-border` (flat hairline, zero heavy shadow).
  - Floating overlays (popovers, select dropdowns, dialogs, lightbox controls, command palette): `shadow-lg` on Day, subtle `shadow-xl ring-1 ring-border-strong` on Night.

---

## 5. Motion & Interaction Rules (`emil-design-eng`)

- **Curves:**
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` — entrances, exits, press feedback, popovers.
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` — on-screen movement, tabs.
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` — mobile sidebar drawer.
- **Durations:**
  - Press feedback (`:active` → `scale(0.97)`): `150ms var(--ease-out)`.
  - Tooltips & small popovers: `140ms var(--ease-out)`, origin-aware via `transform-origin: var(--transform-origin)`.
  - Subsequent tooltips when a tooltip is already open: `0ms` (`[data-instant]`).
  - Dialogs & lightbox: `200ms var(--ease-out)` enter from `scale(0.95); opacity: 0`, `150ms` exit.
  - **Command Palette (`Cmd+K`) & keyboard actions: `0ms` — ZERO animation.**
- **Hover Gating:** Hover lifts or subtle visual transforms MUST be gated by `@media (hover: hover) and (pointer: fine)` (via `.hover-surface` / CSS rules) so touch taps never stick.
- **Reduced Motion:** Respect `@media (prefers-reduced-motion: reduce)` in CSS and `useReducedMotion()` in Motion components (keep opacity fades, drop positional movement).
- **Property Discipline:** Transition only `transform`, `opacity`, `background-color`, `border-color`, `color`, `box-shadow`. Never `transition-all`.

---

## 6. Component & Export Conventions for Wave 2

- **UI Primitives (`@/components/ui/*`):** `Button`, `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`), `Badge`, `Input`, `Textarea`, `Select`, `Dialog`, `AlertDialog`, `Popover`, `Tabs`, `Tooltip`, `Switch`, `Skeleton`, `PageHeader`, `PageState` (`LoadingState`, `EmptyState`, `ErrorState`), `Pagination`, `DateTimePicker`.
- **Media (`@/components/media/*`):** `MediaGroupCard`, `MediaLightbox`.
- **Charts (`@/components/charts/EChart`):** `EChart`, `getChartPalette(resolvedTheme)`.
- **Providers (`@/providers/*`):** `useSession` (`@/providers/SessionProvider`), `useTheme` (`@/providers/ThemeProvider`).
- **Router (`@/router`):** Type-safe search params on `/posts`, `/suggestions`, `/batch`, `/queue`, `/trash`, `/events` — read via `Route.useSearch()` or `useSearch({ from: "..." })` and update via `useNavigate()`.
- **React 19:** No `forwardRef` boilerplate — pass `ref` as a regular prop. Keep components composable with explicit variants rather than boolean prop flags.
