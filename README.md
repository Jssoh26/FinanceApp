# Personal Budget (SGD)

A responsive personal budgeting web app: sign in → set your budget → import an OCBC FRANK PDF
statement (or type monthly totals) → review and save → see the dashboard → download an Excel workbook.

- **Stack:** Next.js 15 (App Router, TypeScript) · Supabase Auth + Postgres (Free plan) · PDF.js
  (in-browser text extraction) · Recharts · ExcelJS (real `.xlsx`)
- **Currency / time:** SGD, all dates on the Asia/Singapore calendar
- **No paid AI and no Google APIs.** Categorisation uses deterministic merchant rules.

---

## 1. Setup

### Prerequisites

- Node.js 20 or newer (tested with Node 22) and npm
- A free Supabase account

### Install

```bash
git clone https://github.com/Jssoh26/FinanceApp.git && cd FinanceApp
```

```bash
npm install
```

### Create and configure the Supabase project

1. Create a new project at <https://supabase.com/dashboard> (Free plan is enough).
2. **Run the migrations, in order.** Open **SQL Editor → New query**, paste each file's contents and
   click **Run**:
   1. `supabase/migrations/20261130000100_schema.sql`
   2. `supabase/migrations/20261130000200_rls.sql`
   3. `supabase/migrations/20261130000300_functions.sql`

   (If you use the Supabase CLI, `supabase link` then `supabase db push` applies the same folder.)
   Do **not** run anything in `supabase/tests/` against your project; that folder is for local testing only.
3. **Auth URLs:** go to **Authentication → URL Configuration**:
   - Site URL: `http://localhost:3000`
   - Redirect URLs: add `http://localhost:3000/auth/confirm`
   (Add your deployed URL's `/auth/confirm` too if you deploy.)
4. **Email/password** is enabled by default (Authentication → Sign In / Providers → Email). With
   “Confirm email” on, new users must click the emailed link before signing in. Supabase's built-in
   email sender is rate-limited on the Free plan (a few emails per hour). For testing you can turn
   “Confirm email” off, or add your own SMTP server under Authentication → Emails.
5. **Keys:** go to **Project Settings → API Keys** and copy the **Project URL** and the
   **publishable** key (`sb_publishable_…`). Never use the secret / `service_role` key in this app.
   The app refuses to start with a secret key.

### Environment

```bash
cp .env.example .env.local
```

Edit `.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

### Run

```bash
npm run dev
```

Open <http://localhost:3000>, create an account, and follow the flow. For a production build:

```bash
npm run build
```

```bash
npm start
```

---

## 2. Sample data

All sample data is **synthetic**: fictional names, merchants and numbers.

| File | What it is |
| --- | --- |
| `fixtures/ocbc-frank-synthetic.pdf` | 3-page statement in the OCBC FRANK layout (Oct 2026): 15 rows with debits, credits, wrapped descriptions, a refund, an own-account transfer, two identical same-day purchases, generic PayNow transfers, a page-2 legend page, rotated margin text and the `Total Withdrawals/Deposits` footer |
| `fixtures/ocbc-frank-synthetic-flags.pdf` | Same statement with one unreadable amount and one misprinted balance (exercises review flags) |
| `fixtures/scanned-synthetic.pdf` | Image-only PDF (no text layer) |
| `fixtures/encrypted-synthetic.pdf` | Password-protected PDF |
| `fixtures/other-bank-synthetic.pdf` | Text PDF from a non-OCBC layout |
| `scripts/make-fixtures.ts` | Regenerates all of the above (`npm run fixtures`) |

To fill an account with three months of history (manual totals for the three complete months before
the current Singapore month, plus a S$500 / S$120 / S$80 budget resetting in 10 days):

```bash
SAMPLE_USER_EMAIL=you@example.com SAMPLE_USER_PASSWORD='your-password' npm run seed:sample
```

Then import `fixtures/ocbc-frank-synthetic.pdf` on the **Import PDF** page.

---

## 3. How it works

### User flow

1. **Sign up / sign in** (email + password; password reset by email; sign out in the top bar).
2. **Budget**: current available balance, upcoming bills still unpaid, savings still to set aside,
   and a budget reset date (must be after today). Tick which categories the bills reserve covers.
3. **Import PDF** or **Manual entry**.
4. **Review** the editable table → **Save**.
5. **Dashboard** → **Download Excel**.

### PDF import (OCBC FRANK)

- The PDF is read **in the browser** with PDF.js and never uploaded. Only the rows you confirm are saved.
- The parser (`src/lib/parser/ocbc.ts`) works on text **positions**: it finds the
  `Date | Value Date | Description | Cheque | Withdrawal | Deposit | Balance` header on each page,
  assigns amounts to columns by x-position, joins wrapped description lines, skips pages without a
  transaction header (the code legend), ignores rotated margin text and the footer, reads
  `BALANCE B/F`, `BALANCE C/F` and `Total Withdrawals/Deposits`, and infers the year from the
  statement period (so `01 MAR` on a February statement, or `02 JAN` on a December one, is dated correctly).
- Checks surfaced in the review screen: running balance (previous balance − debit + credit must equal
  the printed balance, recomputed live as you edit), row totals vs. the statement's own totals line,
  closing balance, unreadable dates/amounts (excluded until fixed).
- Errors: scanned/image-only, password-protected, non-OCBC and corrupt files each get a clear message.
- Saved description = statement text with masked card numbers (`xx-1234`), purchase-date stamps,
  terminal IDs and `OTHR …` payment references/messages removed. The full original text is visible
  in the review screen only.

### Categories, kinds and rules

- Starter categories: Food, Transport, School Related, Shopping & Lifestyle, Bills, Entertainment, Other.
- Every row has a **kind**: `expense`, `income`, `transfer` or `refund`.
  - Spending = expenses − refunds (a refund is deducted from its category).
  - Income and transfers never count as spending.
- Merchant rules (`src/lib/rules.ts`) match whole words, e.g. `KOPITIAM`/`NDL` → Food, `BUS/MRT` → Transport,
  `NANYANG TECHNOLO` → School Related, `SINGTEL` → Bills. Generic PayNow transfers to people,
  unknown PayNow-UEN payees, incoming transfers and own-account transfers are flagged **Needs review**.
- Tick **Remember for this merchant** after changing a row to create your own rule (checked first next time).

### Duplicates and overlaps

- **Same statement twice:** a SHA-256 fingerprint of the statement period + parsed rows is saved with
  each import under a unique constraint. Re-importing is detected before saving and blocked by the database.
- **Overlapping statements:** each saved row keeps a one-way hash of (date, direction, amount, description).
  Rows in a new statement that match saved rows are flagged **Possible duplicate** and excluded by
  default. Matching is one-for-one, so genuine repeated purchases (same merchant, amount and day)
  are kept.
- **Manual totals vs. imported rows:** when both exist for the same month and category, the app flags
  the overlap and you choose which source counts. Until you choose, imported rows count. The choice
  is used everywhere: dashboard, history suggestions and the spreadsheet (one function,
  `src/lib/summary.ts`, computes all of them).

### Budget calculations

```
amount left     = available balance − upcoming bills − savings set-aside
days remaining  = days from today (included) to the reset date (excluded), Singapore dates
daily allowance = max(0, amount left) ÷ days remaining    (rounded down to the cent)
shortfall       = −amount left, shown separately when amount left < 0
```

Example: S$500 − S$120 − S$80 = **S$300** left; 10 days → **S$30.00 per day**.

**Use previous months** (dashboard toggle): uses spending in up to three complete months before the
current Singapore month to split the amount left across categories, proportional to the average
monthly spending, excluding categories covered by the bills reserve. If there is no usable history it
says so. When off, suggestions are hidden; the daily allowance and actual breakdown stay.

### Excel export

The **Download Excel** button builds the workbook in the browser (`src/lib/export/workbook.ts`):

- **Main sheet** (named after the month), styled after the reference spreadsheet: purple header,
  coloured Month / Earn-Spend / Category cells, columns **Month, Earn/Spend, Category, Amount,
  Carryover, Target, Over/Under, Notes**. Earn row, one Spend row per category, Net rows
  (Total income, Total spending, Net). Carryover is blank unless you entered one. Over/Under shows
  “Under S$x” / “Over S$x”.
- **Transactions** sheet: every saved row for the month with whether and why it counts.
- **Budget** sheet: the allowance calculation and any suggestions.
- Totals are formulas **with cached values** computed by the same code as the dashboard, so they match
  before and after recalculation. Descriptions and notes are written as plain text cells, so values
  like `=HYPERLINK(...)`, `+65…`, `-…` or `@…` are never treated as formulas.

### Data, privacy and security

- Saved: confirmed transactions (date, description, amount, direction, kind, category, review flag,
  note, row hash), monthly totals, targets/carryovers/source choices, budget settings, merchant rules,
  and import metadata (bank, period, row count, fingerprint).
- Not saved: the PDF, account numbers, card numbers, balances, payment reference messages.
- No analytics. Statement contents are never logged (ESLint forbids `console.log` in app code; a test
  enforces it).
- Only the Supabase **publishable** key is used in client code.
- **Row Level Security** on every table, with separate SELECT / INSERT / UPDATE / DELETE policies
  checking `auth.uid() = user_id`. Anonymous requests have no table privileges.
- **Cross-user references are impossible:** child rows reference parents through composite foreign
  keys `(id, user_id)`, so a transaction can only point to an import/category owned by the same user.
- RPCs (`save_import`, `clear_my_financial_data`, `ensure_default_categories`) are `SECURITY INVOKER`,
  so RLS still applies. `save_import` is atomic.
- **Data page:** delete an import (its transactions cascade), delete merchant rules, or **clear all saved
  financial data**. Signing out does a full page reload, so no financial data stays in the tab.

---

## 4. Tests and checks

| Command | What it checks |
| --- | --- |
| `npm test` | 37 unit tests: parser vs. expected synthetic rows (debit, credit, wrapped description, ambiguous row, page header, legend page, year rollover), error PDFs, rules, review/save payload, duplicate and overlap handling, budget maths (S$300 / S$30 example, shortfall, Singapore dates), overlap resolution without double counting, history toggle on/off/insufficient, workbook totals = dashboard totals, formula-safe text, migration/RLS consistency |
| `npm run typecheck` / `npm run lint` / `npm run build` | TypeScript, ESLint, production build |
| `npm run test:rls` | 43 RLS checks against a **local throwaway PostgreSQL 15+** with the real migrations (see below) |
| `npm run test:e2e:mock` | 52 browser checks of the full UI flow against a local mock of Supabase (see below) |
| `npm run check:live` | Two-account isolation check against **your real Supabase project** |

### Local RLS test (no Supabase needed)

Needs PostgreSQL 15+ running locally. `supabase/tests/local_auth_stub.sql` recreates the parts of
Supabase the migrations rely on (`anon`/`authenticated` roles, `auth.users`, `auth.uid()` reading
the JWT claims). Each check then runs the way the Supabase Data API runs a request:
`SET LOCAL ROLE authenticated` plus the user's JWT claims.

```bash
createdb rls_test
```

```bash
RLS_TEST_DATABASE_URL=postgres://postgres@localhost:5432/rls_test npm run test:rls
```

### Local end-to-end UI test (no Supabase needed)

`scripts/dev-mock-supabase.mjs` is a **dev-only** stand-in that answers the Auth and REST calls this
app makes, executing them against a local Postgres database (with the real migrations and RLS) as the
`authenticated` role. It is not Supabase and not secure. Use it only for local testing.

```bash
createdb finance_e2e
```

```bash
MOCK_DATABASE_URL=postgres://postgres@localhost:5432/finance_e2e npm run mock:supabase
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

Screenshots and the downloaded workbook are written to `test-results/` (git-ignored).

### Live check (your Supabase project)

Create two throwaway accounts, add `TEST_USER_A_EMAIL`, `TEST_USER_A_PASSWORD`, `TEST_USER_B_EMAIL`
and `TEST_USER_B_PASSWORD` to `.env.local`, then:

```bash
npm run check:live
```

It uses only the publishable key: user B tries to read, edit, delete and reference user A's rows
through direct API requests, and an anonymous client tries to read and call RPCs. It cleans up afterwards.

---

## 5. Verification status

**Passed in this environment**

- Unit tests (37), typecheck, lint, production build.
- Parser on the synthetic fixtures, including debit, credit, wrapped description and ambiguous rows.
- Parser on a real OCBC FRANK e-statement (12 pages, February 2026). The file stayed local and was not
  committed. All 101 rows were read, the row totals matched the statement's `Total Withdrawals/Deposits`
  line exactly, every running balance matched, and the closing balance matched `BALANCE C/F`.
- RLS (43 checks) on PostgreSQL 16 with the real migrations: two users cannot read, edit, delete,
  spoof ownership of, or reference each other's imports/categories; anonymous access refused; duplicate
  statement saves rejected; atomic save; cascade delete; clear-all. A mutation check (RLS disabled on one
  table) made 9 of these checks fail, confirming they detect a missing policy.
- End-to-end UI (52 checks) in Chromium against the mock: sign-up, sign-out, password reset, budget
  (S$300 / S$30, shortfall, future reset date), import + review + save, re-import blocked, scanned and
  encrypted errors, manual entry add/edit/delete, overlap resolution (S$100.35 → S$115.15, no double
  count), targets and negative carryover, history toggle on/off, Excel download whose totals equal the
  dashboard, phone-width layout without horizontal scroll, transactions review queue, account isolation
  through direct API calls, delete import, clear all data.
- The exported workbook opens in LibreOffice Calc, and its recalculated formulas equal the cached values.

**Still needs live verification (requires your Supabase credentials)**

- Running the three migrations on a real Supabase project (they target PostgreSQL 15+ and Supabase's
  `auth` schema; `ON DELETE SET NULL (column)` needs PostgreSQL 15+, which all current Supabase projects run).
- Real Supabase Auth emails: sign-up confirmation and password-reset links landing on `/auth/confirm`
  with your Site URL / Redirect URL settings.
- `npm run check:live`: two-account isolation through the real Supabase Data API (PostgREST). The local
  tests reproduce how PostgREST applies roles and claims but are not PostgREST itself.
- Opening an exported workbook in Microsoft Excel and in Google Sheets (verified in LibreOffice only).

### OCBC parser: what still needs checking against more statements

The layout handling was built from one real OCBC FRANK statement and synthetic variations. These cases
have not been seen in a real statement yet:

- A statement whose period crosses December → January (year inference is unit-tested only).
- Rows with a cheque number in the Cheque column.
- A single transaction whose description continues onto the next page.
- Multiple accounts or currencies in one statement, or a combined OCBC statement for several products.
- Rows where the bank prints no running balance.
- Future layout changes. The header-based column detection tolerates small shifts. Renamed headers
  would need a code change.

If an import shows a balance mismatch or a totals warning, check those rows in the review table before
saving. The app never saves anything you have not confirmed.

---

## 6. Project structure

```
FinanceApp/
├── src/
│   ├── app/                     Next.js routes
│   │   ├── (app)/               signed-in pages: dashboard, budget, import, manual, transactions, data
│   │   ├── login, signup, forgot-password, update-password, auth/confirm, setup
│   ├── components/              shared UI (nav, inputs, pie chart, allowance breakdown, source choice)
│   ├── lib/
│   │   ├── parser/              OCBC FRANK parser (pure), PDF.js extraction, browser loader
│   │   ├── export/workbook.ts   Excel export
│   │   ├── summary.ts           single source of truth for spending totals
│   │   ├── budget.ts            daily allowance
│   │   ├── suggestions.ts       history-based suggestions
│   │   ├── rules.ts             merchant rules
│   │   ├── dedupe.ts            fingerprints and overlap detection
│   │   ├── review.ts            review rows → save payload
│   │   ├── data.ts              Supabase data access (RLS-enforced)
│   │   └── supabase/            browser/server clients, config
│   └── middleware.ts            session refresh + route protection
├── supabase/migrations/         versioned SQL migrations
├── supabase/tests/              local-only auth stub for RLS tests
├── fixtures/                    synthetic statements
├── scripts/                     fixtures, RLS test, mock Supabase, e2e, live check, sample seed
└── tests/                       Vitest unit tests
```
