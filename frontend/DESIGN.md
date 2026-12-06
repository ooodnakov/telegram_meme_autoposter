# Telegram Meme Autoposter — WebUI Design System (`DESIGN.md`)

> Single source of truth for Wave 1 foundation (`tg-shell-theme`) and Wave 2 page builders.
> **Mode:** Operate · **Visual World:** Authentic Telegram Desktop / Telegram Web A/K (Day & Night)

---

## 1. Direction

- **Product:** Moderation and publishing console for Telegram meme channel administrators — triaging submissions, curating albums, scheduling batches, and monitoring channel telemetry.
- **Character:** Utilitarian, brisk, unmistakably Telegram-native.
- **World:** Real Telegram Desktop & Web (Day crisp `#FFFFFF` sidebar/top-bar/bubbles floating over classic soft cool-sage `#D8E4DC` patterned chat wallpaper; Night `#17212B` chrome over `#0E1621` deep navy-slate wallpaper with `#182533` bubbles and `#2B5278` active selection). Content (memes, videos, charts) carries the color; chrome stays quiet.
- **Moments:**
  1. Real Telegram media message bubbles + attached frosted inline bot keyboards over patterned chat wallpaper, plus spring-driven swipe moderation deck & fullscreen media lightbox.
  2. Crisp Apache ECharts trend and activity graphs.
- **Signature:** Solid `#1A6EC0` (Day) / `#2B5278` (Night) active Telegram chat-list row with circular peer avatars, unread counter pills, and attached inline keyboard actions below bubbles.

### Hard Anti-Slop Bans (Enforced Across All Pages)
- **NO** purple/violet/rainbow gradients, gradient text, radial color washes, neon glows, or glossy glassmorphism cards.
- **NO** eyebrow/kicker badges stacked above page headings. The Telegram top chat bar speaks for itself.
- **NO** uppercase wide-tracked micro-labels (`uppercase tracking-widest`). Use sentence case (`Search`, `Media type`, `Source`).
- **NO** emoji as UI icons or labels. Use `lucide-react` exclusively (`16px` or `18px`, consistent stroke).
- **NO** `transition-all`, `animate-pulse` on non-live elements, `scale(0)` enter animations, or animations on `Cmd+K` / keyboard shortcuts.
- **NO** nested cards inside cards. Use hairline dividers (`border-border`) or subtle surface wells (`bg-surface-2`).
- **NO** decorative mini-icons, sparklines, or progress rings stuffed into stat cards. A stat tile is label + tabular figure + optional comparison delta.

---

## 2. Color Tokens & Telegram Utilities (`src/styles/theme.css`)

All semantic colors are exposed as Tailwind v4 `@theme inline` tokens (`bg-bg`, `bg-surface`, `bg-surface-2`, `hover:bg-hover`, `border-border`, `text-text`, `text-text-secondary`, `text-text-muted`, `bg-accent`, `text-accent`, `text-tg-link`, `bg-tg-chat-bg`, `bg-tg-bubble`, etc.). Never hardcode hex values inside components (except inside `getChartPalette()` in `src/components/charts/EChart.tsx` and peer avatar palette in `TelegramAvatar.tsx`).

| Token | Day (Light) | Night (Dark) | Role |
|---|---|---|---|
| `--tg-chat-bg` (`bg-tg-chat-bg`) | `#D8E4DC` | `#0E1621` | Chat workspace wallpaper canvas |
| `--surface` (`bg-surface`) | `#FFFFFF` | `#17212B` | Left chat list, sticky chat top-bar, cards, modals |
| `--surface-2` (`bg-surface-2`) | `#F1F3F5` | `#242F3D` | Rounded-full Telegram search pill, recessed wells |
| `--tg-chat-hover` / `--hover` | `#F1F3F5` / `#E8ECEF` | `#202B36` | Hover chat list row & interactive hover surface |
| `--tg-chat-active` | `#1A6EC0` | `#2B5278` | Active chat list row fill (with `#FFFFFF` title, `#EEF6FF` Day subtitle ≥4.77:1 AA) |
| `--tg-bubble` (`bg-tg-bubble`) | `#FFFFFF` | `#182533` | Incoming Telegram message bubble surface |
| `--tg-bubble-out` (`bg-tg-bubble-out`) | `#EFFDDE` | `#2B5278` | Outgoing / highlighted Telegram bubble tint |
| `--tg-link` (`text-tg-link`) | `#1A6EC0` | `#6AB2F2` | Forwarded/channel author accent & pills (≥4.62:1 AA) |
| `--tg-date-pill` / `--tg-date-pill-fg` | `rgba(22,35,48,0.58)` / `#FFFFFF` | `rgba(24,37,51,0.76)` / `#E6EEF6` | Floating wallpaper date/section pill (≥4.8:1 AA) |
| `--tg-inline-btn` / `--tg-inline-btn-fg` | `rgba(255,255,255,0.88)` / `#16212C` | `rgba(24,37,51,0.88)` / `#F5F5F5` | Attached bot inline keyboard button over wallpaper |
| `--tg-unread-bg` / `--tg-unread-fg` | `#1A6EC0` / `#FFFFFF` | `#3F73A6` / `#FFFFFF` | Active-section Telegram unread counter pill (≥5.2:1 Day AA) |
| `--tg-unread-muted-bg` / `--tg-unread-muted-fg` | `#6B747C` / `#FFFFFF` | `#3E546A` / `#E4ECF2` | Muted-chat unread pill (Trash) |
| `--border` (`border-border`) | `rgba(15, 20, 25, 0.08)` | `rgba(255, 255, 255, 0.075)` | Default 1px hairline border |
| `--border-strong` (`border-border-strong`) | `rgba(15, 20, 25, 0.15)` | `rgba(255, 255, 255, 0.16)` | Input focus/hover & elevated edges |
| `--accent` (`bg-accent` / `text-accent`) | `#3390EC` | `#4EA4F6` | Primary CTA, active indicator, focus ring |
| `--text` (`text-text`) | `#0F1419` | `#F5F5F5` | Primary headings & body copy |
| `--text-secondary` (`text-text-secondary`) | `#676D72` | `#8D9AA8` | Metadata, chat preview subtitles, captions (≥4.71:1 on `--surface-2` AA) |
| `--text-muted` (`text-text-muted`) | `#9BA1A6` | `#6C7883` | Timestamps, disabled hints, subtle icons only |
| `--success` / `--success-ink` / `--success-solid` + `--success-fg` | `#31B545` / `#1D7A2C` / `#1D7A2C` + `#FFFFFF` | `#4CC764` / `#5FD475` / `#4CC764` + `#0E1621` | Approved, published, healthy job & solid action button |
| `--warning` / `--warning-ink` | `#D9820B` / `#9A5A04` | `#F0B429` / `#F2C14E` | Paused, overdue, scheduled warnings |
| `--danger` / `--danger-ink` / `--danger-solid` + `--danger-fg` | `#E53935` / `#C62828` / `#C62828` + `#FFFFFF` | `#EC5B56` / `#F27671` / `#EC5B56` + `#0E1621` | Reject, delete forever, failed job & solid danger button |
| `--scheduled` / `--scheduled-ink` | `#6C5CE7` / `#5544D1` | `#9B8AFA` / `#ADA0FC` | Queued/scheduled state badge & series |

### Reusable Telegram CSS Utility Classes
- `.tg-wallpaper` — Subtle inline-SVG Telegram vector wallpaper (`180×180` repeating tile, ~6.5% Day / ~4.2% Night opacity, zero network requests).
- `.tg-bubble` — Incoming Telegram message bubble (`rounded-[15px] rounded-bl-[4px]`, crisp shadow/border).
- `.tg-bubble-out` — Outgoing Telegram message bubble (`rounded-[15px] rounded-br-[4px]`, Day `#EFFDDE` / Night `#2B5278`).
- `.tg-inline-kb` — Attached inline keyboard grid directly beneath a bubble (`mt-1.5 grid gap-1.5`).
- `.tg-inline-btn` — Frosted inline keyboard button (`h-9`, `rounded-[10px]`, tactile `scale(0.97)` press, semantic hover tints via `data-tone="accent|success|danger|scheduled"` or `.tg-inline-btn-{tone}`).
- `.tg-date-pill` — Centered floating translucent wallpaper pill (`rounded-full`, `12px`, WCAG AA contrast).

---

## 3. Typography

- **Primary Sans:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`
- **Monospace (paths, IDs, Valkey keys, timestamps, keycaps):** `ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace`
- **Weights:** `400` (body), `500` (labels, buttons, inline keys), `600` (chat titles, peer names, KPI values). Never use `700–900`.
- **Scale:**
  - Chat header title (`PageHeader`): `text-[15px] sm:text-[16px] font-semibold leading-tight`
  - Chat list peer name: `text-[14px] font-semibold leading-5`
  - Message caption / body: `text-[14px] leading-[1.4]`
  - Chat subtitle / metadata: `text-[12.5px] leading-4 text-text-secondary`
  - Bubble timestamp / pill: `text-[11.5px] leading-4 tabular-nums`
- **Numbers:** Apply `tabular-nums` on ALL KPI figures, unread pills, counts, timestamps, percentages, and table numeric columns.

---

## 4. Spacing, Layout & Radii

- **Grid:** Strict 4px rhythm (`gap-2`, `gap-3`, `gap-4`, `gap-6`; `p-3`, `p-4`, `p-5`, `p-6`).
- **App Shell Proportions:**
  - Desktop (`lg:` ≥ 1024px): Fixed `292px` left Telegram chat-list column (`lg:w-[292px]`) with `56px` (`h-14`) top hamburger + pill search bar; right main canvas applies `.tg-wallpaper` with full-bleed sticky `56px` `PageHeader` top chat bar aligning the `y = 56px` hairline seamlessly across both columns.
  - Mobile (`< 1024px`): Compact `56px` sticky Telegram mobile top bar (drawer trigger + current peer avatar + title/subtitle + search/theme icons) + slide-over Telegram drawer (profile banner + Night Mode switch + chat list) + `56px` 5-tab Telegram bottom bar.
- **Radii:**
  - Message bubble: `15px 15px 15px 4px` (`.tg-bubble`) / `15px 15px 4px 15px` (`.tg-bubble-out`)
  - Inline keyboard buttons & standard controls: `rounded-[10px]` (`--radius-md`)
  - Chat list rows: `rounded-[12px]`
  - Cards & dialogs: `rounded-[14px]` (`--radius-lg`)
  - Search pill, peer avatars, unread pills, date pills: `rounded-full`

---

## 5. Motion & Interaction Rules (`emil-design-eng`)

- **Curves:**
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` — entrances, exits, press feedback, popovers.
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` — on-screen movement, tabs.
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` — mobile sidebar drawer.
- **Durations:**
  - Press feedback (`:active` → `scale(0.97)`): `150ms var(--ease-out)`.
  - Tooltips & small popovers: `140–160ms var(--ease-out)`, origin-aware via `transform-origin: var(--transform-origin)`.
  - **Command Palette (`Cmd+K`) & keyboard actions: `0ms` — ZERO animation.**
  - **Theme switching (`.tap-theme-switching`):** `0ms` — zero transition flash across Day ↔ Night.
- **Hover Gating:** Hover states on `.tg-inline-btn` and `.tap-hover-*` are gated by `@media (hover: hover) and (pointer: fine)`.
- **Reduced Motion:** Respect `@media (prefers-reduced-motion: reduce)` and `useReducedMotion()`.

---

## 6. Component & Export Conventions for Wave 2

- **Telegram Primitives (`@/components/ui/*`):**
  - `TelegramAvatar` (`@/components/ui/TelegramAvatar`): circular Telegram peer avatar (`xs | sm | md | lg | xl`, 10 authentic single-hue peer colors).
  - `TelegramInlineKeyboard`, `TelegramInlineRow`, `TelegramInlineButton`, `TelegramDatePill` (`@/components/ui/TelegramInlineKeyboard`), `telegramInlineButtonClasses` (`@/components/ui/telegram-inline-styles`); `TelegramInlineKeyboard`, `TelegramInlineRow`, and `TelegramInlineButton` are also re-exported from `@/components/media/MediaGroupCard`.
  - `PageHeader` (`@/components/ui/PageHeader`): authentic `56px` sticky Telegram top chat bar with auto-derived peer avatar from current route (overridable via `avatar`, `icon`, `peerColor`).
- **Standard UI Primitives (`@/components/ui/*`):** `Button`, `Card`, `Badge`, `Input`, `Textarea`, `Select`, `Dialog`, `AlertDialog`, `Popover`, `Tabs`, `Tooltip`, `Switch`, `Skeleton`, `PageState` (`LoadingState`, `EmptyState`, `ErrorState`), `Pagination`, `DateTimePicker`.
- **Media (`@/components/media/*`):** `MediaGroupCard` (Telegram media bubble + attached inline keyboard), `MediaLightbox`, `SwipeDeck`.
- **Navigation (`@/components/layout/navigation`):** `NAV_ITEMS`, `NAV_GROUPS`, `MOBILE_TAB_ITEMS`, `getNavItemByPath`.
- **Charts (`@/components/charts/EChart`):** `EChart`, `getChartPalette(resolvedTheme)`.
- **Providers (`@/providers/*`):** `useSession`, `useTheme`, `ThemedToaster` (`richColors` preserved).
