-- 0001 — Core schema for the personal budgeting app.
-- Money is numeric(12,2) SGD. Months are stored as the first day of the month (date).
--
-- Cross-user reference protection: every child table carries user_id and references its parent
-- with a COMPOSITE foreign key (parent_id, user_id) → parent(id, user_id). A row can therefore only
-- point at an import or category owned by the same user, even if someone guesses another user's id.

-- ---------------------------------------------------------------------------
-- Shared trigger: updated_at
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- categories
-- ---------------------------------------------------------------------------
create table public.categories (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 40),
  color            text not null default '#D9D9D9' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order       integer not null default 0,
  covered_by_bills boolean not null default false,
  default_target   numeric(12, 2) check (default_target >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint categories_user_name_key unique (user_id, name),
  constraint categories_id_user_key unique (id, user_id)
);
create trigger categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- imports — one row per saved statement. Only metadata the app needs; no PDF, no account number,
-- no balances. `fingerprint` is a SHA-256 of the parsed statement used to block duplicate saves.
-- ---------------------------------------------------------------------------
create table public.imports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  bank         text not null check (bank in ('OCBC_FRANK')),
  fingerprint  text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  period_start date,
  period_end   date,
  row_count    integer not null default 0 check (row_count >= 0),
  created_at   timestamptz not null default now(),
  constraint imports_period_check check (period_end is null or period_start is null or period_end >= period_start),
  constraint imports_user_fingerprint_key unique (user_id, fingerprint),
  constraint imports_id_user_key unique (id, user_id)
);

-- ---------------------------------------------------------------------------
-- transactions — confirmed rows only. amount is always positive; direction says which statement
-- column it came from; kind decides how it counts (only expense/refund affect spending).
-- ---------------------------------------------------------------------------
create table public.transactions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  import_id    uuid,
  txn_date     date not null,
  description  text not null check (char_length(description) between 1 and 300),
  amount       numeric(12, 2) not null check (amount > 0),
  direction    text not null check (direction in ('debit', 'credit')),
  kind         text not null check (kind in ('expense', 'income', 'transfer', 'refund')),
  category_id  uuid,
  needs_review boolean not null default false,
  note         text check (note is null or char_length(note) <= 500),
  source_hash  text check (source_hash is null or source_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint transactions_category_kind_check check (kind in ('expense', 'refund') or category_id is null),
  constraint transactions_import_owner_fk foreign key (import_id, user_id)
    references public.imports (id, user_id) on delete cascade,
  constraint transactions_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete set null (category_id)
);
create index transactions_user_date_idx on public.transactions (user_id, txn_date);
create index transactions_import_idx on public.transactions (import_id);
create index transactions_category_idx on public.transactions (category_id);
create trigger transactions_updated_at before update on public.transactions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- manual_entries — monthly category totals typed in by the user.
-- ---------------------------------------------------------------------------
create table public.manual_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month       date not null check (extract(day from month) = 1),
  category_id uuid not null,
  amount      numeric(12, 2) not null check (amount >= 0),
  note        text check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint manual_entries_user_month_category_key unique (user_id, month, category_id),
  constraint manual_entries_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete cascade
);
create trigger manual_entries_updated_at before update on public.manual_entries
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- month_category_settings — per month+category: target, user-entered carryover, and which source
-- counts when a manual total and imported rows overlap.
-- ---------------------------------------------------------------------------
create table public.month_category_settings (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month       date not null check (extract(day from month) = 1),
  category_id uuid not null,
  target      numeric(12, 2) check (target >= 0),
  carryover   numeric(12, 2),
  source      text check (source in ('imported', 'manual')),
  updated_at  timestamptz not null default now(),
  primary key (user_id, month, category_id),
  constraint month_category_settings_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete cascade
);
create trigger month_category_settings_updated_at before update on public.month_category_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- budget_settings — one row per user.
-- ---------------------------------------------------------------------------
create table public.budget_settings (
  user_id           uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  available_balance numeric(12, 2) not null default 0,
  upcoming_bills    numeric(12, 2) not null default 0 check (upcoming_bills >= 0),
  savings_set_aside numeric(12, 2) not null default 0 check (savings_set_aside >= 0),
  reset_date        date,
  use_history       boolean not null default false,
  updated_at        timestamptz not null default now()
);
create trigger budget_settings_updated_at before update on public.budget_settings
  for each row execute function public.set_updated_at();

-- The reset date must be in the future (Singapore calendar) whenever it is set or changed.
create or replace function public.check_reset_date()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.reset_date is not null
     and (tg_op = 'INSERT' or new.reset_date is distinct from old.reset_date)
     and new.reset_date <= (now() at time zone 'Asia/Singapore')::date then
    raise exception 'reset_date must be after today (Asia/Singapore)' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger budget_settings_reset_date before insert or update on public.budget_settings
  for each row execute function public.check_reset_date();

-- ---------------------------------------------------------------------------
-- merchant_rules — "remember this merchant" rules created from the review table.
-- ---------------------------------------------------------------------------
create table public.merchant_rules (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pattern     text not null check (char_length(btrim(pattern)) between 2 and 60),
  kind        text not null check (kind in ('expense', 'income', 'transfer', 'refund')),
  category_id uuid,
  created_at  timestamptz not null default now(),
  constraint merchant_rules_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete cascade
);
create unique index merchant_rules_user_pattern_key on public.merchant_rules (user_id, lower(pattern));
