-- 0005 — Core finance: accounts, richer transactions, receipts and line items, exchange rates,
-- budget limits. Additive; existing transactions keep their values (currency defaults to SGD,
-- source to 'statement').

-- ---------------------------------------------------------------------------
-- accounts — a label for where money moved (no account numbers are stored).
-- ---------------------------------------------------------------------------
create table public.accounts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  kind        text not null default 'bank' check (kind in ('bank', 'credit_card', 'debit_card', 'ewallet', 'cash', 'investment', 'other')),
  institution text check (institution is null or char_length(institution) <= 60),
  currency    text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint accounts_id_user_key unique (id, user_id)
);
create unique index accounts_user_name_key on public.accounts (user_id, lower(name));

-- ---------------------------------------------------------------------------
-- transactions
-- ---------------------------------------------------------------------------
alter table public.transactions drop constraint transactions_kind_check;
alter table public.transactions add constraint transactions_kind_check
  check (kind in ('expense', 'income', 'transfer', 'refund', 'savings', 'debt_payment'));
alter table public.transactions drop constraint transactions_category_kind_check;
alter table public.transactions add constraint transactions_category_kind_check
  check (kind <> 'transfer' or category_id is null);

alter table public.transactions
  add column merchant          text check (merchant is null or char_length(merchant) between 1 and 120),
  add column currency          text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  add column original_amount   numeric(14, 2) check (original_amount is null or original_amount > 0),
  add column original_currency text check (original_currency is null or original_currency ~ '^[A-Z]{3}$'),
  add column reference         text check (reference is null or char_length(reference) between 1 and 80),
  add column source            text not null default 'statement' check (source in ('statement', 'csv', 'receipt', 'manual', 'recurring')),
  add column confidence        real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  add column payment_method    text check (payment_method is null or payment_method in ('debit_card', 'credit_card', 'paynow', 'bank_transfer', 'cash', 'ewallet', 'giro', 'cheque', 'other')),
  add column account_id        uuid,
  add column trip_id           uuid,
  add column household_id      uuid,
  add constraint transactions_id_user_key unique (id, user_id),
  add constraint transactions_original_pair check ((original_amount is null) = (original_currency is null)),
  add constraint transactions_account_owner_fk foreign key (account_id, user_id)
    references public.accounts (id, user_id) on delete set null (account_id);
create index transactions_user_category_idx on public.transactions (user_id, category_id);
create index transactions_user_reference_idx on public.transactions (user_id, reference) where reference is not null;
create index transactions_account_idx on public.transactions (account_id) where account_id is not null;

-- ---------------------------------------------------------------------------
-- imports: more banks and file types
-- ---------------------------------------------------------------------------
alter table public.imports drop constraint imports_bank_check;
alter table public.imports add constraint imports_bank_check check (bank ~ '^[A-Z0-9_]{2,40}$');
alter table public.imports
  add column source_type text not null default 'pdf' check (source_type in ('pdf', 'pdf_ocr', 'csv', 'xlsx')),
  add column currency    text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  add column account_id  uuid,
  add constraint imports_account_owner_fk foreign key (account_id, user_id)
    references public.accounts (id, user_id) on delete set null (account_id);

-- ---------------------------------------------------------------------------
-- receipts and their line items (only what the user confirmed in the review screen)
-- ---------------------------------------------------------------------------
create table public.receipts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  merchant       text check (merchant is null or char_length(merchant) <= 120),
  purchase_date  date,
  currency       text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  subtotal       numeric(14, 2),
  tax            numeric(14, 2) check (tax is null or tax >= 0),
  discount       numeric(14, 2) check (discount is null or discount >= 0),
  total          numeric(14, 2) not null check (total >= 0),
  payment_method text check (payment_method is null or char_length(payment_method) <= 30),
  ocr_confidence real check (ocr_confidence is null or (ocr_confidence >= 0 and ocr_confidence <= 1)),
  status         text not null default 'confirmed' check (status in ('confirmed', 'refunded', 'cancelled', 'corrected')),
  image_path     text check (image_path is null or (image_path like (user_id::text || '/%') and char_length(image_path) <= 200)),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint receipts_txn_owner_fk foreign key (transaction_id, user_id)
    references public.transactions (id, user_id) on delete cascade
);
create index receipts_txn_idx on public.receipts (transaction_id);
create trigger receipts_updated_at before update on public.receipts
  for each row execute function public.set_updated_at();

create table public.transaction_items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  name           text not null check (char_length(btrim(name)) between 1 and 120),
  quantity       numeric(10, 3) not null default 1 check (quantity > 0),
  unit_price     numeric(14, 2),
  amount         numeric(14, 2) not null, -- line total; discounts are negative
  line_type      text not null default 'item' check (line_type in ('item', 'discount', 'tax', 'service', 'other')),
  category_id    uuid,
  sort_order     integer not null default 0,
  constraint transaction_items_txn_owner_fk foreign key (transaction_id, user_id)
    references public.transactions (id, user_id) on delete cascade,
  constraint transaction_items_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete set null (category_id)
);
create index transaction_items_txn_idx on public.transaction_items (transaction_id);

-- ---------------------------------------------------------------------------
-- fx_rates — dated rates the user fetched or typed. Conversions read these; saved transaction
-- amounts are never rewritten when a rate changes.
-- ---------------------------------------------------------------------------
create table public.fx_rates (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  base       text not null check (base ~ '^[A-Z]{3}$'),
  quote      text not null check (quote ~ '^[A-Z]{3}$'),
  rate_date  date not null,
  rate       numeric(20, 10) not null check (rate > 0),
  source     text not null check (source in ('ecb', 'manual', 'statement')),
  fetched_at timestamptz not null default now(),
  primary key (user_id, base, quote, rate_date),
  constraint fx_rates_distinct check (base <> quote)
);

-- ---------------------------------------------------------------------------
-- budget_settings: overall/weekly/daily limits and allowance options
-- ---------------------------------------------------------------------------
alter table public.budget_settings
  add column monthly_budget      numeric(12, 2) check (monthly_budget is null or monthly_budget >= 0),
  add column weekly_budget       numeric(12, 2) check (weekly_budget is null or weekly_budget >= 0),
  add column daily_limit         numeric(12, 2) check (daily_limit is null or daily_limit >= 0),
  add column include_recurring   boolean not null default false,
  add column include_goal_plans  boolean not null default false,
  add column warn_threshold      smallint not null default 80 check (warn_threshold between 50 and 100);

-- ---------------------------------------------------------------------------
-- RLS: owner-only tables
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['accounts', 'receipts', 'transaction_items', 'fx_rates']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t || '_select_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t || '_insert_own', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t || '_update_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t || '_delete_own', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- save_import v2 — same guarantees as v1 (atomic, duplicate statement → 23505), more fields.
-- ---------------------------------------------------------------------------
create or replace function public.save_import(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_import_id uuid;
  v_count integer;
  v_currency text := coalesce(nullif(payload ->> 'currency', ''), 'SGD');
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(payload -> 'transactions') <> 'array' then
    raise exception 'transactions must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(payload -> 'transactions') > 2000 then
    raise exception 'too many transactions in one import' using errcode = '22023';
  end if;

  insert into public.imports (bank, fingerprint, period_start, period_end, source_type, currency, account_id)
  values (
    payload ->> 'bank',
    payload ->> 'fingerprint',
    nullif(payload ->> 'period_start', '')::date,
    nullif(payload ->> 'period_end', '')::date,
    coalesce(nullif(payload ->> 'source_type', ''), 'pdf'),
    v_currency,
    nullif(payload ->> 'account_id', '')::uuid
  )
  returning id into v_import_id;

  insert into public.transactions
    (import_id, txn_date, description, amount, direction, kind, category_id, needs_review, note, source_hash,
     merchant, currency, original_amount, original_currency, reference, source, confidence, payment_method, account_id)
  select
    v_import_id,
    (t ->> 'txn_date')::date,
    t ->> 'description',
    (t ->> 'amount')::numeric(12, 2),
    t ->> 'direction',
    t ->> 'kind',
    nullif(t ->> 'category_id', '')::uuid,
    coalesce((t ->> 'needs_review')::boolean, false),
    nullif(t ->> 'note', ''),
    nullif(t ->> 'source_hash', ''),
    nullif(t ->> 'merchant', ''),
    coalesce(nullif(t ->> 'currency', ''), v_currency),
    nullif(t ->> 'original_amount', '')::numeric(14, 2),
    nullif(t ->> 'original_currency', ''),
    nullif(t ->> 'reference', ''),
    case when payload ->> 'source_type' in ('csv', 'xlsx') then 'csv' else 'statement' end,
    nullif(t ->> 'confidence', '')::real,
    nullif(t ->> 'payment_method', ''),
    nullif(payload ->> 'account_id', '')::uuid
  from jsonb_array_elements(payload -> 'transactions') as t;

  get diagnostics v_count = row_count;
  update public.imports set row_count = v_count where id = v_import_id;
  return v_import_id;
end;
$$;

-- save_receipt — the confirmed transaction, its receipt metadata and line items, atomically.
create or replace function public.save_receipt(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_txn uuid;
  v_receipt uuid;
  r jsonb := payload -> 'receipt';
  t jsonb := payload -> 'transaction';
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(payload -> 'items') is distinct from 'array' or jsonb_array_length(payload -> 'items') > 200 then
    raise exception 'items must be an array of at most 200 lines' using errcode = '22023';
  end if;

  insert into public.transactions
    (txn_date, description, amount, direction, kind, category_id, needs_review, note, merchant, currency,
     source, confidence, payment_method, trip_id, household_id)
  values (
    (t ->> 'txn_date')::date,
    t ->> 'description',
    (t ->> 'amount')::numeric(12, 2),
    coalesce(nullif(t ->> 'direction', ''), 'debit'),
    coalesce(nullif(t ->> 'kind', ''), 'expense'),
    nullif(t ->> 'category_id', '')::uuid,
    false,
    nullif(t ->> 'note', ''),
    nullif(t ->> 'merchant', ''),
    coalesce(nullif(t ->> 'currency', ''), 'SGD'),
    'receipt',
    nullif(t ->> 'confidence', '')::real,
    nullif(t ->> 'payment_method', ''),
    nullif(t ->> 'trip_id', '')::uuid,
    nullif(t ->> 'household_id', '')::uuid
  )
  returning id into v_txn;

  insert into public.receipts
    (transaction_id, merchant, purchase_date, currency, subtotal, tax, discount, total, payment_method, ocr_confidence, image_path)
  values (
    v_txn,
    nullif(r ->> 'merchant', ''),
    nullif(r ->> 'purchase_date', '')::date,
    coalesce(nullif(r ->> 'currency', ''), 'SGD'),
    nullif(r ->> 'subtotal', '')::numeric(14, 2),
    nullif(r ->> 'tax', '')::numeric(14, 2),
    nullif(r ->> 'discount', '')::numeric(14, 2),
    (r ->> 'total')::numeric(14, 2),
    nullif(r ->> 'payment_method', ''),
    nullif(r ->> 'ocr_confidence', '')::real,
    nullif(r ->> 'image_path', '')
  )
  returning id into v_receipt;

  insert into public.transaction_items (transaction_id, name, quantity, unit_price, amount, line_type, category_id, sort_order)
  select v_txn,
         i ->> 'name',
         coalesce(nullif(i ->> 'quantity', '')::numeric(10, 3), 1),
         nullif(i ->> 'unit_price', '')::numeric(14, 2),
         (i ->> 'amount')::numeric(14, 2),
         coalesce(nullif(i ->> 'line_type', ''), 'item'),
         nullif(i ->> 'category_id', '')::uuid,
         ord::integer
    from jsonb_array_elements(payload -> 'items') with ordinality as x(i, ord);

  return v_txn;
end;
$$;

revoke all on function public.save_import(jsonb) from public, anon;
grant execute on function public.save_import(jsonb) to authenticated;
revoke all on function public.save_receipt(jsonb) from public, anon;
grant execute on function public.save_receipt(jsonb) to authenticated;

-- clear_my_financial_data now also removes receipts, accounts and rates (profile and categories stay).
create or replace function public.clear_my_financial_data()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from public.transactions where user_id = auth.uid();
  delete from public.imports where user_id = auth.uid();
  delete from public.manual_entries where user_id = auth.uid();
  delete from public.month_category_settings where user_id = auth.uid();
  delete from public.merchant_rules where user_id = auth.uid();
  delete from public.budget_settings where user_id = auth.uid();
  delete from public.accounts where user_id = auth.uid();
  delete from public.fx_rates where user_id = auth.uid();
  update public.categories set default_target = null where user_id = auth.uid();
end;
$$;
