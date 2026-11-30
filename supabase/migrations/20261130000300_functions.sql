-- 0003 — RPC helpers. All are SECURITY INVOKER, so Row Level Security and the composite foreign
-- keys still apply: they can only ever touch the caller's own rows.

-- Seed the starter categories for the signed-in user (idempotent).
create or replace function public.ensure_default_categories()
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.categories (user_id, name, color, sort_order, covered_by_bills)
  select auth.uid(), d.name, d.color, d.sort_order, d.covered_by_bills
  from (values
    ('Food',                 '#B7E1A1', 0, false),
    ('Transport',            '#F9B26B', 1, false),
    ('School Related',       '#FFE97A', 2, false),
    ('Shopping & Lifestyle', '#C9A8F0', 3, false),
    ('Bills',                '#9FC5E8', 4, true),
    ('Entertainment',        '#8ED1E6', 5, false),
    ('Other',                '#C9B48A', 6, false)
  ) as d(name, color, sort_order, covered_by_bills)
  where auth.uid() is not null
  on conflict (user_id, name) do nothing;
$$;

-- Save a reviewed statement and its confirmed rows atomically.
-- Re-saving the same statement fails with unique_violation (23505) on imports.fingerprint.
create or replace function public.save_import(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_import_id uuid;
  v_count integer;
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

  insert into public.imports (bank, fingerprint, period_start, period_end)
  values (
    payload ->> 'bank',
    payload ->> 'fingerprint',
    nullif(payload ->> 'period_start', '')::date,
    nullif(payload ->> 'period_end', '')::date
  )
  returning id into v_import_id;

  insert into public.transactions
    (import_id, txn_date, description, amount, direction, kind, category_id, needs_review, note, source_hash)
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
    nullif(t ->> 'source_hash', '')
  from jsonb_array_elements(payload -> 'transactions') as t;

  get diagnostics v_count = row_count;
  update public.imports set row_count = v_count where id = v_import_id;
  return v_import_id;
end;
$$;

-- Delete every saved financial record for the caller (categories are kept, targets cleared).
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
  update public.categories set default_target = null where user_id = auth.uid();
end;
$$;

revoke all on function public.ensure_default_categories() from public, anon;
revoke all on function public.save_import(jsonb) from public, anon;
revoke all on function public.clear_my_financial_data() from public, anon;
grant execute on function public.ensure_default_categories() to authenticated;
grant execute on function public.save_import(jsonb) to authenticated;
grant execute on function public.clear_my_financial_data() to authenticated;
