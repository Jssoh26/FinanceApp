# StashIt — audit and implementation plan

_Grow your money, grow your future._

This file is the working plan for turning the original budgeting app ("FinanceApp") into StashIt.
It is kept up to date as stages land; the **Status** column is the source of truth for what is
done. Nothing is marked done until it has a passing automated check or an explicit manual check
noted beside it.

## 1. Audit of the existing app (Dec 2026)

### Works today, and is preserved

| Area | What exists | Evidence |
| --- | --- | --- |
| Auth | Email/password sign-up, sign-in, sign-out, password reset; `/auth/confirm` handles PKCE `code` and `token_hash` links; middleware protects app routes | e2e (mock) |
| Database | 7 tables, composite owner foreign keys `(id, user_id)` so rows cannot reference another user's data, RLS on every table for every operation, atomic `save_import`, `clear_my_financial_data` | 43 RLS checks |
| Import | OCBC FRANK coordinate parser (wrapped lines, page headers, B/F–C/F, totals), encrypted/scanned/unsupported errors, review table with running-balance validation, statement fingerprint + per-row overlap detection | 10 parser + 7 review tests, real statement checked locally |
| Budget | Allowance = max(0, balance − bills − savings) ÷ days (today inclusive, reset exclusive), shortfall shown separately, history-based suggestions | 13 tests |
| Reporting | `computeMonthSummary` is the single source of truth for dashboard, suggestions and Excel export; manual-vs-imported overlap choice | 4 consistency + 3 export tests |

### Needs improvement

- Generic name ("Personal Budget"), one purple palette, no design system, top-bar-only navigation that
  becomes a scrolling strip on phones; no bottom navigation, no sidebar.
- Sign-up only checks 8 characters; no strength meter, show/hide, verification gate or resend.
- SGD and Asia/Singapore are hard-coded in formatters and the reset-date trigger.
- Categories are flat (7 defaults), no icons/subcategories; transaction kinds lack savings and debt repayment.
- Transactions only arrive from OCBC PDFs; there is no single manual transaction entry.
- Every page loads the full transaction history.

### Missing

Profiles and onboarding, multi-currency, goals and rewards, trips/occasions, recurring bills and
subscriptions, debts/assets/net worth, analytics and insights, forecasting, calendar, partner and
family sharing, receipts/OCR, CSV/XLSX import, other bank layouts, gamification, notifications,
PWA, settings, account deletion, audit log.

### Technical limits and external services

| Need | Approach | Credentials / cost |
| --- | --- | --- |
| Email verification and reset | Supabase Auth (already used) | Supabase project; the built-in SMTP is rate-limited, so custom SMTP is recommended for real users |
| Google sign-in | `signInWithOAuth`, hidden unless `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH=true` | Google OAuth client configured in Supabase |
| Exchange rates | Frankfurter (ECB reference rates), fetched by the browser; manual rates always allowed | Free, no key |
| OCR (receipts, scanned PDFs) | Tesseract.js running **in the browser**, assets self-hosted from `public/` | Free; ~15 MB of assets loaded only on scan pages |
| Leaked-password check | Have I Been Pwned range API (k-anonymity: only 5 hex chars of a SHA-1 leave the browser), fails open | Free, no key |
| Invitations | One-time link + `mailto:` share; acceptance requires signing in with the invited, verified email | None. Server-sent invite emails would need an email provider |
| Push / email reminders | In-app notification centre + browser notifications while the app is open | Background push and email digests need a server, VAPID keys and an email provider — not built |
| AI assistant | Local assistant that answers from computed summaries; optional LLM provider behind a server route that receives aggregates only | Optional paid API key, server-side only |
| Account deletion | `delete_my_account()` SQL function (SECURITY DEFINER, only ever deletes `auth.uid()`) | None |
| Receipt image retention | Private Storage bucket `receipts`, per-user folder policies, signed URLs; default is **not** to keep images | Supabase Storage (Free plan: 1 GB) |
| Native apps | Not built. The web app is a responsive, installable PWA | — |

### Security risks addressed by design

- **Partner/family sharing** is the only cross-user read path. It is enforced in Postgres by RLS policies
  that call `SECURITY DEFINER` helpers (fixed `search_path`), never by the client. Default sharing is
  "joint items only"; personal history is never shared implicitly. Covered by the RLS test suite.
- **Invitation tokens**: 244 random bits, only the SHA-256 hash is stored, 7-day expiry, bound to the
  invited email, single use, couples capped at two members.
- **Documents**: PDFs and receipt photos are processed in the browser; originals are not uploaded unless
  the user opts to keep a receipt image (private bucket, owner-only folder).
- **Exports**: Excel text cells are written as strings; CSV cells starting with `= + - @` are prefixed.
- Only the publishable key is used; the config refuses secret/service-role keys.

## 2. Data model (additive migrations; existing data is preserved)

| Migration | Tables / changes |
| --- | --- |
| `20261211000100_profiles` | `profiles` (identity, locale, currency, time zone, theme, questionnaire, notification prefs, onboarding state), `ensure_user_setup()` seeding the new default categories once per user, time-zone-aware reset-date check |
| `20261211000200_core_finance` | categories: `icon`, `parent_id` (one level of subcategories), `kind`, `system_key`, `archived`; transactions: `merchant`, `currency`, `original_amount/currency`, `reference`, `source`, `confidence`, `payment_method`, `account_id`, `trip_id`, `household_id`, kinds `savings` and `debt_payment`; new `accounts`, `transaction_items`, `receipts`, `fx_rates`; budget settings for monthly/weekly/daily limits and allowance options; `save_import` v2 |
| `20261211000300_households` | `households`, `household_members`, `household_invitations`, `sharing_settings`, `shared_expenses`, `expense_splits`, `settlements`, sharing helpers and RPCs, shared-read policies on transactions/categories |
| `20261211000400_planning` | `goals`, `goal_contributions`, `trips`, `trip_budget_lines`, `recurring_items`, `liabilities`, `liability_payments`, `assets`, `net_worth_snapshots` |
| `20261211000500_engagement` | `weekly_reviews`, `challenges`, `achievement_unlocks`, `notification_states`, `audit_logs`, `delete_my_account()` |
| `20261211000600_storage` | private `receipts` bucket and owner-folder policies |

Money stays `numeric` in the database and integer hundredths in TypeScript. Every amount now carries
an ISO currency. Display conversion uses stored, dated rates and never rewrites a saved amount.

## 3. Stages

| # | Stage | Scope | Status | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Foundation | Brand (logo, icon, mascot "Hazel", palette, type), design-system CSS, themes + accents + motion, responsive shell (sidebar / rail / bottom nav), password rules + strength + show/hide + leaked check, verify-email gate + resend, Google (optional), onboarding wizard + questionnaire + personalisation, settings | done | e2e: sign-up, confirmation gate, onboarding, settings pages; unit tests for password rules and personalisation; Google not tested live |
| 2 | Core finance | Manual transactions, paginated list, categories/subcategories/icons/colours, income/savings/debt kinds, budgets (monthly/weekly/daily/category) with warnings, customisable allowance, home dashboard, multi-currency | done | e2e quick add + list; budget, summary and fx unit tests |
| 3 | Imports | Generic statement parser, OCBC kept, CSV/XLSX with column mapping, scanned-PDF OCR, receipt camera (capture, rotate, crop, enhance, OCR, line items, GST, discounts), shared review + duplicate detection | done | Parser/CSV/receipt unit tests; e2e import + re-import block; RLS for receipt attachment and photo folders. OCR and camera not tested on real devices; generic parser tested on synthetic layouts only |
| 4 | Analytics | Period stats (day → lifetime), comparisons, top lists, trends, correlations with sample sizes, forecasts, data-backed insights, assistant (local + optional Claude route) | done | Engine unit tests; pages in the e2e sweep. Claude route not called with a real key |
| 5 | Shared finance | Households (couple/family), invitations, roles, sharing permissions, joint/personal views, shared expenses with equal/percentage/custom/income-ratio splits, balances, settlements | done | 100 sharing RLS checks; e2e invite → accept → split → settle; live-check script (30 checks, passes on the mock and on the real project) |
| 6 | Planning | Goals + contributions + rewards, trips/occasions with budget lines and spend vs plan, recurring bills/subscriptions, debts (snowball/avalanche), assets and net worth, calendar | done | Planning unit tests; e2e goal from onboarding + contribution; RLS for goals and trips |
| 7 | Engagement + mobile | XP/levels, achievements, forgiving streaks, challenges, weekly review, notification centre + preferences + browser notifications, PWA (manifest, icons, service worker, offline page), mobile quick add | done | Gamification and notification unit tests; build output. PWA install not tested on devices |
| 8 | QA | RLS suite, unit tests, mock e2e incl. verification and partner flows, 9-viewport sweep on 26 pages, lint, typecheck, build, live-check script | done | 114 unit, 49 + 100 RLS, 52 e2e checks passing; lint, typecheck and build clean |

## 4. Needs live verification (requires real services)

- Done on 12 December 2026: the ten migrations on the real Supabase project, and `npm run check:live`
  there (30 passed, 0 failed). Sign-up with a confirmation email from the built-in sender worked locally.
- Supabase Auth emails (confirm, reset, change email) through your SMTP, and the optional `token_hash`
  template for cross-device confirmation links.
- Google sign-in.
- Receipt photo upload, signed URLs and deletion in Supabase Storage.
- Receipt camera and OCR accuracy on real phones and real receipts.
- Generic parser and OCR on real statements from banks other than OCBC.
- Ask Hazel's Claude route with a real `ANTHROPIC_API_KEY`.
- PWA installation on iOS and Android.

## 5. Not built

- Background push notifications and email digests (need a server, VAPID keys and an email provider).
- Server-sent invitation emails: invitations are private links the inviter shares.
- Automatic bank connections.
- Native iOS/Android apps: StashIt is an installable web app.
