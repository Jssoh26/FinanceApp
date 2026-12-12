# StashIt

**Grow your money, grow your future.**

StashIt is a private money app for one person, a couple or a family. You can:

- track spending, income and savings;
- import bank statements and scan receipts;
- budget by month, week or day;
- save towards goals with rewards;
- plan trips, bills and debts;
- split shared costs with the people you choose.

It works on a phone (installable), a tablet and a desktop.

- **Stack:** Next.js 15 (App Router, TypeScript), Supabase (Auth, Postgres with Row Level Security,
  private Storage), PDF.js, Tesseract.js, Recharts and ExcelJS.
- **Privacy first:**
  - Statements and receipts are read in the browser.
  - Only rows you confirm are saved.
  - Partners see nothing personal unless you choose to share it.
- **No figures are invented.** Every number comes from your data or your own answers, and estimates are labelled.

Design rules and components are in [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md). The feature plan
and its status are in [`docs/STASHIT_PLAN.md`](docs/STASHIT_PLAN.md).

---

## 1. Features

| Area | What you can do |
| --- | --- |
| **Account** | Sign up with email and a strong password (live rules, strength meter, show/hide, optional breached-password check). Email must be verified before any financial page opens. Optional Google sign-in. Password reset, change email, sign out of other devices or everywhere |
| **Onboarding** | Profile (name, country, phone, main currency, time zone, date format, month start), household type and partner invitation, optional lifestyle questionnaire, starter plan built only from your answers, theme and mascot. Every step can be skipped |
| **Home** | Period switch (today, week, month, quarter, year, all time), just me / with shared, spending, income, savings, left per day, where it went, budget progress, 6-month trend, month-end estimate (labelled), goals, upcoming bills, level and streak, insights, recent transactions |
| **Transactions** | Quick add, edit, delete, search and filters, review queue for uncertain rows, multi-currency amounts, payment method, trip and joint flags |
| **Import** | Bank statement PDFs: OCBC FRANK has a dedicated parser, and other banks use a generic parser with bank, period and currency detection. Scanned PDFs and photos go through on-device OCR. CSV and Excel files get column mapping. Every file goes to a review table with balance checks and duplicate detection, and nothing is saved until you confirm. Re-importing the same statement is blocked |
| **Receipts** | Camera or file, rotate, crop, enhance, on-device OCR, merchant/date/total, line items, service charge, GST (inclusive or added), discounts, check that lines add up, duplicate match against saved transactions, optionally keep the photo |
| **Budgets** | Monthly, weekly and daily limits, category targets with warning thresholds, a daily allowance that can include recurring bills and goal plans |
| **Analytics** | Totals and comparisons for any period, top categories, merchants and days, trends, correlations shown with sample sizes, month-end forecast (estimate) |
| **Ask Hazel** | Answers questions from your own summaries on the device. Optionally, a server route can also ask Claude, sending a summary only (see section 3) |
| **Planning** | Goals with contributions, milestones and rewards. Trips and occasions with budget lines and spend vs plan. Recurring bills and subscriptions, which are never charged or cancelled for you. Debts with snowball and avalanche plans. Assets and net worth (estimates labelled). Calendar with a personal/joint toggle |
| **Together** | Couple or family spaces by invitation only. Roles (admin, adult member, view only, dependent). Per-member sharing settings. Shared expenses split equally, by percentage, by custom amounts or by income ratio. Who owes whom, per currency. Settlements that count once the other person confirms |
| **Rewards** | XP and levels, badges, forgiving streaks, challenges, weekly review. XP comes from tracking, saving and staying on budget, never from spending |
| **Notifications** | In-app notification centre (budget warnings, bills due, goals, imports to review, insights, partner activity), per-topic preferences, optional browser notifications showing titles only |
| **Settings** | Account, preferences, appearance (light, dark, pastel, system; six accents; reduced motion), categories and subcategories with icons and colours, currencies and exchange rates, privacy: export everything (Excel, JSON, CSV), receipt-photo retention, delete account |
| **App** | Installable PWA with shortcuts (quick add, scan, add to a goal) and an offline page. Financial data is never cached offline |

---

## 2. Setup

### Prerequisites

- Node.js 20 or newer (tested with Node 22) and npm
- A Supabase project (the Free plan is enough)

### Install

```bash
git clone https://github.com/Jssoh26/FinanceApp.git && cd FinanceApp
```

```bash
npm install
```

`npm install` also copies the PDF.js worker and the Tesseract OCR files into `public/` (they are
served from your own site; nothing is loaded from a CDN).

### Configure Supabase

1. **Run the migrations, in order.** Use **SQL Editor → New query**: paste each file, then click
   **Run**. With the Supabase CLI, `supabase link` then `supabase db push` does the same.
   1. `supabase/migrations/20261130000100_schema.sql`
   2. `supabase/migrations/20261130000200_rls.sql`
   3. `supabase/migrations/20261130000300_functions.sql`
   4. `supabase/migrations/20261211000100_profiles.sql`
   5. `supabase/migrations/20261211000200_core_finance.sql`
   6. `supabase/migrations/20261211000300_households.sql`
   7. `supabase/migrations/20261211000400_planning.sql`
   8. `supabase/migrations/20261211000500_engagement.sql`
   9. `supabase/migrations/20261211000600_storage.sql` (creates the **private** `receipts` bucket and its policies)
   10. `supabase/migrations/20261211000700_receipt_attach.sql`

   The 2026-12-11 migrations are additive. Accounts created with the first version keep their data,
   and their categories are matched to the new defaults on first sign-in. Never run anything in
   `supabase/tests/` against a real project.
2. **Auth URLs** (Authentication → URL Configuration):
   - **Site URL:** `http://localhost:3000` (your deployed URL in production).
   - **Redirect URLs:** add `http://localhost:3000/auth/confirm**`. Add the same path on your deployed
     domain. Every email link and Google sign-in comes back through `/auth/confirm?next=…`.
3. **Email confirmation:**
   - Keep **Confirm email** on (Authentication → Sign In / Providers → Email). The app also blocks
     unverified accounts in its middleware.
   - For real use, add your own SMTP server under Authentication → Emails. Supabase's built-in sender
     allows only a few emails per hour and may not deliver to addresses outside your Supabase team,
     such as a partner's.
   - Optional, recommended (needs custom SMTP, because Supabase locks the templates without it): make
     confirmation links work on any device. The default link uses a one-time code tied to the browser
     that signed up. Opened elsewhere, it still confirms the address, and the login page tells the
     person to sign in. To change it, edit **Authentication → Email Templates**:
     - **Confirm signup:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/welcome`
     - **Reset password:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery`
     - **Change email address:** `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email_change`

     `/auth/confirm` handles both kinds of link.
4. **Google sign-in** (optional):
   - Create an OAuth client in Google Cloud. Set its authorised redirect URI to
     `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Enable **Google** under Authentication → Providers with that client ID and secret.
   - Set `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH=true`.
   - Without these steps, the Google button is hidden.
5. **Keys:** in **Project Settings → API Keys**, copy the **Project URL** and the **publishable** key
   (`sb_publishable_…`). Never use the secret / `service_role` key in this app; it refuses to start
   with one.

### Environment

```bash
cp .env.example .env.local
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | Publishable key (safe in the browser; RLS protects the data) |
| `NEXT_PUBLIC_ENABLE_GOOGLE_AUTH` | no | `true` shows “Continue with Google” |
| `STASHIT_AI_ASSISTANT` | no | `on` lets Ask Hazel offer the optional Claude answer |
| `ANTHROPIC_API_KEY` | no | Server-only key for that route. Never prefix it with `NEXT_PUBLIC_` |
| `TEST_USER_A_*`, `TEST_USER_B_*` | no | Only for `npm run check:live` |

### Run

```bash
npm run dev
```

Open <http://localhost:3000>. For production:

```bash
npm run build
```

```bash
npm start
```

### External services the browser may call

| Service | When | What is sent |
| --- | --- | --- |
| Your Supabase project | Always | Your session and the rows you save |
| `api.pwnedpasswords.com` | Choosing a password | The first 5 characters of the password's SHA-1 hash (k-anonymity). If it is unreachable, sign-up still works |
| `api.frankfurter.dev` (ECB rates) | Only when you press “Get today's rates” / “Get rates for past months” | Currency codes and dates |
| Anthropic API (from the server) | Only if enabled and you tick “Also ask Claude” | Your question and a summary (see below) |

No analytics or tracking scripts are included.

---

## 3. Privacy and security

**Saved:**

- Confirmed transactions, with optional line items.
- Categories, budgets and goals.
- Trips, recurring items, debts and assets.
- Your profile and questionnaire answers.
- Household data you create or are invited to.
- Import metadata: bank, period, row count and a fingerprint.

**Not saved:**

- Statement files.
- Account and card numbers.
- Statement balances.
- Payment reference messages.
- Receipt photos, unless you choose to keep them. In that case they go to the private bucket, inside
  a folder only you can access, and are shown through short-lived signed URLs.

How it is enforced:

- **Row Level Security on every table.** Child rows reference parents through `(id, user_id)` keys, so
  nobody can attach rows to someone else's import, category or goal.
- **Sharing is explicit.**
  - Nobody is linked automatically by email, phone or relationship status. Joining needs an
    invitation that the invited, verified email address accepts.
  - Invitation links are single use and expire after 7 days. Only a hash of the token is stored.
  - Members see shared expenses, joint items and whatever each person has chosen to share; by default,
    nothing personal.
  - Leaving ends access immediately.
- **Verified email required.** Unverified users cannot open any financial page or read data.
- **Passwords** are handled only by Supabase Auth.
- **No logging.** Statement contents, descriptions and amounts are never logged. ESLint forbids
  `console.log` in app code.
- **Safe exports.** Text cells are written as text, and CSV cells that start with `= + - @` are
  prefixed, so a description can never run as a formula.
- **Ask Hazel with Claude (optional):**
  - The server route answers only verified users and allows 20 questions per user per hour.
  - It receives a capped summary: the last four months' spending, income, savings and debt paid, with
    spending by category name, and progress on up to 20 goals. It never receives transactions,
    merchants, descriptions, statements or receipts.
  - The page shows exactly what will be sent before you send it.
  - The route uses `claude-opus-5-5` with server-side refusal fallbacks enabled
    (`server-side-fallback-2026-07-01`, `fallbacks: "default"`). If the model declines a request, the
    API retries it on a fallback model chosen by Anthropic.
  - Answers state their basis and are not financial, tax or legal advice.
- **Account deletion** (Settings → Privacy):
  - Removes your account, every row you own and any kept receipt photos.
  - You leave your shared spaces. Expenses other members recorded stay with them.

---

## 4. How the main pieces work

### Statement import

- **Reading the file:**
  - Files are read in the browser and never uploaded.
  - OCBC FRANK PDFs use a layout parser (`src/lib/parser/ocbc.ts`). It works from text positions and
    reads the brought-forward and carried-forward balances and the statement totals line.
  - Other PDFs use the generic parser (`src/lib/parser/generic.ts`), which detects bank, period,
    currency and debit/credit or CR/DR layouts.
  - Scanned PDFs and images go through on-device OCR, and the review screen marks low-confidence rows.
  - CSV and Excel files open a column-mapping step first.
- **The review table:**
  - Every row is editable.
  - A running balance check runs where the statement prints balances.
  - Rows the parser was unsure about are tagged **Check**. They stay in the review queue after saving.
- **Duplicates:**
  - A whole statement is fingerprinted, and a second save is rejected by the database.
  - Rows matching ones you already saved (one-for-one) are tagged **Possible duplicate** and left out
    unless you tick them.
- **Categorising:** merchant rules (`src/lib/rules.ts`) suggest categories. "Remember for this
  merchant" saves your own rule.

### Daily allowance

```
amount left     = available balance − upcoming bills − savings set-aside
                  (− recurring bills due before the reset date, if included)
                  (− planned goal contributions before the reset date, if included)
days remaining  = days from today (included) to the reset date (excluded), in your time zone
daily allowance = max(0, amount left) ÷ days remaining   (rounded down to the cent)
shortfall       = −amount left, shown separately when amount left < 0
```

### Money and currencies

- Amounts are integer hundredths in TypeScript and `numeric` in Postgres.
- Each amount keeps its own currency.
- Totals in your main currency use exchange rates that you fetch or enter. Saved amounts are never
  rewritten.
- If a rate is missing, the app tells you which currency needs one.

### Shared expenses

- Splits are worked out in `src/lib/splits.ts` and saved atomically by `save_shared_expense`.
- Balances are calculated per currency, so amounts in different currencies are never mixed.
- Settlements count only once the other person confirms them.

---

## 5. Sample data

All sample data is **synthetic**: fictional names, merchants and numbers.

| File | What it is |
| --- | --- |
| `fixtures/ocbc-frank-synthetic.pdf` | 3-page OCBC FRANK-layout statement (Oct 2026), 15 rows: debits, credits, wrapped descriptions, a refund, an own-account transfer, repeated purchases, PayNow transfers, a legend page, rotated margin text, totals footer |
| `fixtures/ocbc-frank-synthetic-flags.pdf` | Same with one unreadable amount and one misprinted balance |
| `fixtures/scanned-synthetic.pdf` | Image-only PDF (OCR path) |
| `fixtures/encrypted-synthetic.pdf` | Password-protected PDF |
| `fixtures/other-bank-synthetic.pdf` | Text PDF in a non-OCBC layout (generic parser) |
| `scripts/make-fixtures.ts` | Regenerates them (`npm run fixtures`) |

To give an account three months of category totals and a budget (S$500 / S$120 / S$80, resetting in
10 days):

```bash
SAMPLE_USER_EMAIL=you@example.com SAMPLE_USER_PASSWORD='your-password' npm run seed:sample
```

---

## 6. Tests and checks

| Command | What it checks |
| --- | --- |
| `npm test` | 114 unit tests in 11 files: OCBC and generic parsers, CSV/receipt parsing, review and save payloads, duplicates, budget and allowance maths, summaries, splits, gamification, notifications, insights and correlations, recurring detection, exports, formula-safe text, migration/RLS consistency |
| `npm run typecheck` · `npm run lint` · `npm run build` | TypeScript, ESLint, production build |
| `npm run test:rls` | 149 database checks on a local throwaway PostgreSQL 15+ with the real migrations: 49 per-user isolation checks (imports, categories, transactions, manual totals, receipt attachment) and 100 for the newer tables and sharing (profiles, goals, trips, invitations, roles, member visibility, shared expenses, splits, settlements, receipt photo folders, leaving, account deletion) |
| `npm run test:e2e:mock` | 52 browser checks against a local mock of Supabase (below) |
| `npm run check:live` | 30 two-account checks against **your real Supabase project**, including a real invitation |

### Local RLS test (no Supabase needed)

`supabase/tests/local_auth_stub.sql` recreates the parts of Supabase the migrations rely on (roles,
`auth.users`, `auth.uid()`, `storage`). Each check runs the way the Supabase Data API runs a request:
`SET LOCAL ROLE authenticated` plus the user's JWT claims.

```bash
createdb rls_test
```

```bash
RLS_TEST_DATABASE_URL=postgres://postgres@localhost:5432/rls_test npm run test:rls
```

### Local end-to-end test (no Supabase needed)

`scripts/dev-mock-supabase.mjs` is a **dev-only** stand-in for Supabase Auth, the Data API and
Storage. It runs each request against a local Postgres (real migrations and RLS) as the
`authenticated` role. With `MOCK_CONFIRM_EMAIL=1` it requires email confirmation, exposing the link at
`/__mock/confirm-link` instead of sending mail. It is not Supabase and not secure.

```bash
createdb finance_e2e
```

```bash
MOCK_CONFIRM_EMAIL=1 MOCK_DATABASE_URL=postgres://postgres@localhost:5432/finance_e2e npm run mock:supabase
```

In a second terminal:

```bash
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_localmockkey npm run build
```

```bash
npm start
```

In a third terminal (needs Playwright with Chromium):

```bash
E2E_DATABASE_URL=postgres://postgres@localhost:5432/finance_e2e npm run test:e2e:mock
```

The run covers:

- sign-up (password rules, show/hide, confirmation required, sign-in refused before confirming);
- onboarding with a partner invitation and a goal;
- quick add;
- statement import with review flags and re-import blocking;
- goal contribution;
- the partner signing up from the invitation, accepting, splitting an expense and settling up;
- direct API isolation checks;
- JSON export of own rows only;
- 26 pages × 9 viewports with no horizontal scroll;
- account deletion.

`E2E_SWEEP=0` skips the viewport sweep. Screenshots go to `test-results/` (git-ignored).

### Live check (your Supabase project)

1. Create two throwaway accounts and confirm both emails.
2. Add their credentials to `.env.local`.
3. Run:

```bash
npm run check:live
```

It uses only the publishable key:

- User B tries to read, edit, delete and reference user A's rows.
- B is then invited to a temporary couple space. The check confirms B sees the shared expense, still
  sees none of A's personal data, cannot add themselves, cannot reuse the link, and loses access on
  leaving.
- Everything it created is removed afterwards.

---

## 7. Verification status

**Verified in the build environment**

- Unit tests (114), typecheck, lint, production build.
- RLS: 49 + 100 checks on PostgreSQL 16 with all ten migrations.
- End-to-end: 52 checks in Chromium against the mock, with email confirmation on.
- The live check script passes against the mock.
- OCBC parser on one real OCBC FRANK statement (February 2026, 12 pages). The file stayed local and
  was not committed. All 101 rows were read. Totals, every running balance and the closing balance
  matched.
- Earlier: the exported monthly workbook opened in LibreOffice and its formulas recalculated to the
  cached values.

**Verified on the real Supabase project (12 December 2026)**

- All ten migrations applied.
- `npm run check:live`: 30 passed, 0 failed, run by the owner with two confirmed test accounts.
- The owner signed up locally, confirmed the email through Supabase's built-in sender (same browser)
  and used the app.

**Needs checking with real services**

- **Auth:** emails through your own SMTP (confirmation, password reset, email change) landing on
  `/auth/confirm`, the `token_hash` templates for links opened on another device, and Google sign-in.
- **Storage:** upload, signed URLs and deletion of kept receipt photos.
- **Phones:** the receipt camera on real phones (iOS Safari and Android Chrome), and OCR accuracy on
  real receipts and scanned statements.
- **Generic parser** on real statements from other banks. It has been tested on synthetic layouts only.
- **Ask Hazel with Claude** using a real `ANTHROPIC_API_KEY`.
- **PWA:** installing it on iOS and Android.
- **Excel:** opening exports in Microsoft Excel and Google Sheets.

**Not implemented**

- Email and push notifications. Notifications are in-app, plus optional browser notifications while
  the app is open.
- Automatic bank connections. Data comes from imports, receipts and manual entry.

### OCBC parser: cases not yet seen in a real statement

- Periods crossing December → January (unit-tested only).
- Cheque numbers.
- A description continuing onto the next page.
- Several accounts or currencies in one statement.
- Rows without a running balance.
- Renamed column headers.

If an import shows a balance mismatch, check those rows before saving. Nothing is saved without your
confirmation.

---

## 8. Project structure

```
FinanceApp/
├── src/
│   ├── app/
│   │   ├── (app)/            signed-in pages: home, transactions, import, scan, analytics, assistant,
│   │   │                     budget, dashboard (monthly report), manual, goals, trips, calendar,
│   │   │                     recurring, wealth, together, rewards, notifications, profile, settings/*, data
│   │   ├── (onboarding)/     welcome (setup wizard), invite
│   │   ├── api/assistant/    optional server route for Ask Hazel + Claude
│   │   ├── auth/confirm/     email links and OAuth return
│   │   └── login, signup, verify-email, forgot-password, update-password, offline, setup
│   ├── components/           app shell, design-system components, forms, charts, brand
│   ├── lib/
│   │   ├── parser/           OCBC, generic PDF, CSV/XLSX, PDF.js extraction
│   │   ├── export/           monthly workbook, full data export
│   │   ├── data.ts           Supabase data access (RLS-enforced)
│   │   └── …                 money, fx, budget, summary, analytics, insights, splits, planning,
│   │                         gamification, notifications, receipt, ocr, image, password, theme
│   └── middleware.ts         session refresh, route protection, verified-email gate
├── supabase/migrations/      versioned SQL (additive)
├── supabase/tests/           local-only Supabase stub for RLS tests
├── public/                   manifest, service worker, icons (OCR and PDF workers copied at install)
├── fixtures/                 synthetic statements
├── scripts/                  fixtures, icons, RLS tests, mock Supabase, e2e, live check, sample seed
├── docs/                     design system, StashIt plan
└── tests/                    Vitest unit tests
```
