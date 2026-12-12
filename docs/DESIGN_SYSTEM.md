# StashIt design system

**StashIt — Grow your money, grow your future.**

Everything visual lives in one stylesheet, `src/app/globals.css`, and a small set of React components
in `src/components/`. Pages use these. Do not hard-code colours, sizes or one-off layouts in a page.

## Brand

| Element | Where | Notes |
| --- | --- | --- |
| Name and tagline | `BRAND` in `src/components/brand.tsx` | Also used in the page metadata and the PWA manifest |
| Logo | `LogoMark`, `Logo` | Acorn on a green tile. App icons in `public/icons/` are drawn from the same shape (`scripts/render-icons.mjs`) |
| Mascot | `Mascot`, `MascotTip` | **Hazel the squirrel.** Moods: `happy`, `cheer`, `thinking`, `wave`, `calm`. Users can turn her off in Appearance. When she is off, `MascotTip` falls back to a plain info alert |
| Brand colours | `--brand-green`, `--brand-acorn`, `--brand-acorn-strong`, `--brand-bark` | Fixed in every theme. The interactive colour is the accent (below), not these |
| Typeface | Plus Jakarta Sans Variable (`@fontsource-variable`, self-hosted) | System fonts as fallback. No request to a font CDN |

## Tokens

Defined on `:root`.

- **Spacing:** `--space-1` … `--space-6` = 4, 8, 12, 16, 24, 32 px.
- **Radius:** `--radius-sm` 8, `--radius` 14, `--radius-lg` 20, `--radius-pill`.
- **Type scale:** `--fs-xs` 0.75rem → `--fs-3xl` 2.25rem. Helper classes: `.xs`, `.small`, `.muted`, `.tabular` (aligned digits for money).
- **Motion:** `--ease`, `--dur` (180 ms).
- **Layout:** `--sidebar-w` 248, `--sidebar-w-collapsed` 76, `--topbar-h` 56, `--bottomnav-h` 64.

Theme-dependent tokens (set per theme):

- **Surfaces and text:** `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--text`, `--muted`, `--border`, `--overlay`, `--shadow`, `--shadow-lg`.
- **Status:** `--good`/`--good-bg`, `--bad`/`--bad-bg`, `--warn`/`--warn-bg`, `--info`/`--info-bg`.
- **Charts:** `--chart-grid`, `--series-1..3`.
- **Accent:** `--primary` and `--primary-ink` (text on primary) come from the accent.

## Themes, accents and motion

- **Themes:** `system` (follows the device), `light`, `dark`, `pastel`. They are set as `data-theme` on `<html>`.
  `THEME_BOOT_SCRIPT` applies the saved choice before first paint, so pages do not flash.
- **Accents:** sprout (default), ocean, violet, coral, berry and amber, set as `data-accent`. Each accent has
  separate light and dark values, so contrast holds in both.
- **Motion:** `system` follows `prefers-reduced-motion`. `reduced` turns animations and confetti off
  everywhere. `full` keeps them even when the device asks for less.
- The user's choice is saved on the profile (and in `localStorage`, so it applies before data loads).
  `applyAppearance()` in `src/lib/theme.ts` is the only place that sets these attributes.

## Layout and breakpoints

| Width | Shell |
| --- | --- |
| < 768 px (phone) | Top bar (logo, assistant, notifications) and a bottom navigation with a raised **Add** button |
| 768–1023 px (tablet) | Icon rail (collapsed sidebar) |
| ≥ 1024 px (desktop) | Full sidebar, grouped (Overview, Plan, Add money data, Together, More), collapsible |

Rules:

- **No horizontal page scroll at any width.** The e2e checks 26 pages at 320, 360, 375, 390, 414, 768,
  1024, 1280 and 1920 px.
- Wide tables go inside `.table-wrap`, which scrolls on its own.
- Grids need the base class: `className="grid grid-2"` (also `grid-3`, `grid-4`, `grid-auto`). `grid-2`
  on its own has no `display: grid`.
- Flex children that hold text need `min-width: 0` (or `.truncate`) so long merchant names wrap or
  truncate instead of pushing the page wider.
- Tap targets are at least 44 px high. Every interactive element has a visible `:focus-visible` ring.

## Components

`src/components/ui.tsx`:

| Component | Use | Notes |
| --- | --- | --- |
| `PageHead` | Title, subtitle and actions at the top of a page | Actions wrap below the title on narrow screens |
| `StatCard` | One figure with label, icon and context line | `estimate` adds an "estimate" badge; use it for every forecast |
| `EmptyState` | Nothing saved yet | Say what to do next and offer one action that works |
| `Progress` | Linear progress | `max` is required |
| `Ring` | Circular progress (levels, goals) | |
| `Segmented` | 2–6 mutually exclusive options | `role="group"` with `aria-pressed` buttons |
| `Toggle` | On/off setting | Renders a `role="switch"` checkbox with label and hint |
| `Field` | Label + control + hint + error | Pass `htmlFor` matching the control's `id` |
| `Alert` | Info / ok / warn / error message with icon | Use this rather than a raw `.alert` element. Raw ones still lay out as plain text |
| `Modal`, `Sheet`, `Drawer` | Dialogs | `open`, `onClose`, `title`, `footer`; focus is trapped and Escape closes |
| `useToast()` | Short confirmations | `toast(text, 'ok' \| 'error')` |
| `Skeleton`, `LoadingPage` | Loading states | `LoadingPage` sets `aria-busy` |
| `Confetti` | Celebrations (goal reached, badge earned) | Hidden when motion is reduced |
| `CategoryBadge` | Category icon + name | |

Other files:

- **`inputs.tsx`:** `MoneyInput` (integer cents, never floats), `CurrencySelect`, `CategoryPicker`/`CategorySelect`, `MonthSelect`, `TargetCell`.
- **`choices.tsx`:** `ChoiceGroup` (single choice, `role="radiogroup"`) and `MultiChoice`, used by onboarding.
- **`charts.tsx`:** `TrendBars`, `PairBars`, `RankedBars`. `SpendingPie.tsx` is the category donut.
- **`Icon.tsx`:** the only way to draw an icon (lucide, registered by name in `ICONS`). An unknown name
  draws a neutral fallback icon, so check new names with `hasIcon()` or in the browser.

## Content rules

These are product rules as much as visual ones. Reviewers should check them on every page.

- **No invented figures.** Every number comes from the user's saved data or their own answers. If
  there is not enough data, say so and say what is missing, instead of showing a placeholder.
- **Show the basis.** Insights and correlations state the figures and the sample size behind them.
  Forecasts are labelled as estimates.
- **Colour is never the only signal.** Status colours come with an icon or words ("Over S$12.00").
- **Money** is formatted with `formatMoney()` / `fmt()` (SGD shows as `S$`). Amounts keep their own
  currency. Conversions say which stored rate they used.
- **Rewards never encourage spending.** XP, badges and streaks come from tracking, saving, reviewing
  and staying within budget.
- **Privacy in the UI.** Shared views say what the other person can see. Nothing personal is shared by
  default.
- **Buttons do something.** A control that cannot work yet is not shown.
