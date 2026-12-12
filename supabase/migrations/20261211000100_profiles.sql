-- 0004 — StashIt foundation: profiles, richer categories, audit log.
-- Additive only: existing rows are kept. Legacy categories are tagged with a system key instead of
-- being renamed, so a user's own naming survives the upgrade.

-- ---------------------------------------------------------------------------
-- audit_logs — append-only record of security-relevant actions (sharing, membership, deletions).
-- Written only by SECURITY DEFINER triggers/functions; users can read entries about themselves.
-- `meta` never holds amounts, descriptions or statement content.
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  actor_id    uuid,
  action      text not null check (char_length(action) between 3 and 60),
  entity      text check (entity is null or char_length(entity) <= 40),
  entity_id   uuid,
  household_id uuid,
  meta        jsonb not null default '{}'::jsonb check (jsonb_typeof(meta) = 'object' and pg_column_size(meta) < 2048),
  created_at  timestamptz not null default now()
);
create index audit_logs_user_idx on public.audit_logs (user_id, created_at desc);

create or replace function public.write_audit(p_user uuid, p_action text, p_entity text, p_entity_id uuid, p_household uuid, p_meta jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (user_id, actor_id, action, entity, entity_id, household_id, meta)
  select p_user, auth.uid(), p_action, p_entity, p_entity_id, p_household, coalesce(p_meta, '{}'::jsonb)
  where p_user is not null and exists (select 1 from auth.users u where u.id = p_user);
$$;
revoke all on function public.write_audit(uuid, text, text, uuid, uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles — one row per user. Credentials are never stored here (Supabase Auth owns them).
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id                 uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  first_name              text check (first_name is null or char_length(btrim(first_name)) between 1 and 60),
  last_name               text check (last_name is null or char_length(btrim(last_name)) between 1 and 60),
  display_name            text check (display_name is null or char_length(btrim(display_name)) between 1 and 40),
  phone_e164              text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  phone_country           text check (phone_country is null or phone_country ~ '^[A-Z]{2}$'),
  country                 text check (country is null or country ~ '^[A-Z]{2}$'),
  date_of_birth           date check (date_of_birth is null or (date_of_birth >= date '1900-01-01' and date_of_birth < current_date)),
  language                text not null default 'en' check (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  time_zone               text not null default 'Asia/Singapore' check (char_length(time_zone) between 1 and 64),
  currency                text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  date_format             text not null default 'DD/MM/YYYY' check (date_format in ('DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'D MMM YYYY')),
  month_start_day         smallint not null default 1 check (month_start_day between 1 and 28),
  default_period          text not null default 'month' check (default_period in ('week', 'month', 'quarter', 'year')),
  dashboard_view          text not null default 'personal' check (dashboard_view in ('personal', 'joint', 'household')),
  theme                   text not null default 'system' check (theme in ('system', 'light', 'dark', 'pastel')),
  accent                  text not null default 'sprout' check (accent in ('sprout', 'ocean', 'violet', 'coral', 'berry', 'amber')),
  mascot_enabled          boolean not null default true,
  motion                  text not null default 'system' check (motion in ('system', 'full', 'reduced')),
  receipt_retention       text not null default 'discard' check (receipt_retention in ('discard', 'keep')),
  notification_prefs      jsonb not null default '{}'::jsonb check (jsonb_typeof(notification_prefs) = 'object' and pg_column_size(notification_prefs) < 4096),
  questionnaire           jsonb not null default '{}'::jsonb check (jsonb_typeof(questionnaire) = 'object' and pg_column_size(questionnaire) < 16384),
  onboarding_step         text not null default 'profile' check (onboarding_step in ('profile', 'household', 'work', 'habits', 'lifestyle', 'goals', 'plan', 'done', 'skipped')),
  onboarding_completed_at timestamptz,
  seed_version            smallint not null default 0,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.check_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.time_zone is distinct from old.time_zone)
     and not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.time_zone) then
    raise exception 'Unknown time zone' using errcode = '22023';
  end if;
  -- seed_version is managed by ensure_user_setup(); clients cannot rewind it.
  if tg_op = 'UPDATE' and new.seed_version < old.seed_version then
    new.seed_version := old.seed_version;
  end if;
  return new;
end;
$$;
create trigger profiles_check before insert or update on public.profiles
  for each row execute function public.check_profile();

-- The reset date must be after "today" in the user's own time zone (Singapore when unset).
create or replace function public.check_reset_date()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tz text;
begin
  select p.time_zone into v_tz from public.profiles p where p.user_id = new.user_id;
  if new.reset_date is not null
     and (tg_op = 'INSERT' or new.reset_date is distinct from old.reset_date)
     and new.reset_date <= (now() at time zone coalesce(v_tz, 'Asia/Singapore'))::date then
    raise exception 'reset_date must be after today' using errcode = '22023';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- categories: icons, one level of subcategories, the transaction kind a category implies,
-- a stable system key for defaults, and archiving.
-- ---------------------------------------------------------------------------
alter table public.categories drop constraint categories_user_name_key;
alter table public.categories
  add column icon      text check (icon is null or icon ~ '^[a-z0-9-]{1,40}$'),
  add column parent_id uuid,
  add column kind      text not null default 'expense' check (kind in ('expense', 'income', 'savings', 'debt_payment')),
  add column system_key text check (system_key is null or system_key ~ '^[a-z0-9_]{1,40}$'),
  add column archived  boolean not null default false,
  add constraint categories_parent_owner_fk foreign key (parent_id, user_id)
    references public.categories (id, user_id) on delete cascade,
  add constraint categories_parent_not_self check (parent_id is null or parent_id <> id);
create unique index categories_user_parent_name_key
  on public.categories (user_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create unique index categories_user_system_key on public.categories (user_id, system_key) where system_key is not null;
create index categories_parent_idx on public.categories (parent_id) where parent_id is not null;

create or replace function public.check_category_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_id is not null then
    if exists (select 1 from public.categories p where p.id = new.parent_id and p.parent_id is not null) then
      raise exception 'Subcategories can only be one level deep' using errcode = '22023';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from public.categories c where c.parent_id = new.id) then
      raise exception 'A category that has subcategories cannot become a subcategory' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger categories_parent_check before insert or update of parent_id on public.categories
  for each row execute function public.check_category_parent();

-- Default category catalogue (shared by seeding and the client's merchant rules via system_key).
create or replace function public.default_category_catalog()
returns table (key text, name text, icon text, color text, kind text, covered boolean, sort_order integer, aliases text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('food',          'Food & dining',      'utensils',          '#B7E1A1', 'expense',      false,  0, array['food', 'food & dining', 'food and dining']),
    ('groceries',     'Groceries',          'shopping-basket',   '#D4EDA0', 'expense',      false,  1, array['groceries']),
    ('transport',     'Transportation',     'bus',               '#F9B26B', 'expense',      false,  2, array['transport', 'transportation']),
    ('shopping',      'Shopping',           'shopping-bag',      '#C9A8F0', 'expense',      false,  3, array['shopping', 'shopping & lifestyle']),
    ('entertainment', 'Entertainment',      'clapperboard',      '#8ED1E6', 'expense',      false,  4, array['entertainment']),
    ('recreation',    'Recreation',         'tent',              '#A8E0C9', 'expense',      false,  5, array['recreation']),
    ('fitness',       'Fitness & wellness', 'dumbbell',          '#9EDDB0', 'expense',      false,  6, array['fitness', 'fitness & wellness', 'fitness and wellness']),
    ('healthcare',    'Healthcare',         'stethoscope',       '#F4A6A6', 'expense',      false,  7, array['healthcare', 'health', 'medical']),
    ('bills',         'Bills & utilities',  'receipt',           '#9FC5E8', 'expense',      true,   8, array['bills', 'bills & utilities', 'utilities']),
    ('insurance',     'Insurance',          'shield-check',      '#B4C7E7', 'expense',      true,   9, array['insurance']),
    ('education',     'Education',          'graduation-cap',    '#FFE97A', 'expense',      false, 10, array['education', 'school related', 'school']),
    ('travel',        'Travel',             'plane',             '#7FD1C7', 'expense',      false, 11, array['travel']),
    ('subscriptions', 'Subscriptions',      'repeat',            '#D7B8F3', 'expense',      false, 12, array['subscriptions']),
    ('housing',       'Housing & rent',     'house',             '#E6C79C', 'expense',      true,  13, array['housing', 'rent', 'housing & rent']),
    ('family',        'Family',             'users',             '#F7C6D9', 'expense',      false, 14, array['family', 'family expenses']),
    ('personal_care', 'Personal care',      'sparkles',          '#F5D0E6', 'expense',      false, 15, array['personal care']),
    ('gifts',         'Gifts',              'gift',              '#FFB3BA', 'expense',      false, 16, array['gifts']),
    ('other',         'Other',              'circle-ellipsis',   '#C9B48A', 'expense',      false, 17, array['other']),
    ('investments',   'Investments',        'trending-up',       '#A0D2DB', 'savings',      false, 18, array['investments', 'investing']),
    ('savings',       'Savings transfers',  'piggy-bank',        '#BDE0C2', 'savings',      false, 19, array['savings', 'savings transfers']),
    ('debt',          'Debt repayments',    'landmark',          '#D9C2A7', 'debt_payment', false, 20, array['debt', 'debt repayments', 'loan repayments']),
    ('salary',        'Salary',             'briefcase',         '#A5D6A7', 'income',       false, 30, array['salary']),
    ('part_time',     'Part-time work',     'clock',             '#C5E1A5', 'income',       false, 31, array['part-time work', 'part time']),
    ('freelance',     'Freelance',          'laptop',            '#B2DFDB', 'income',       false, 32, array['freelance']),
    ('business',      'Business income',    'store',             '#80CBC4', 'income',       false, 33, array['business income', 'business']),
    ('allowance',     'Allowance',          'hand-coins',        '#FFF59D', 'income',       false, 34, array['allowance']),
    ('bonus',         'Bonus',              'badge-dollar-sign', '#FFE082', 'income',       false, 35, array['bonus']),
    ('other_income',  'Other income',       'coins',             '#E6EE9C', 'income',       false, 36, array['other income'])
$$;

-- Create the caller's profile and (once per catalogue version) add missing default categories.
-- SECURITY INVOKER: RLS still limits it to the caller's own rows.
create or replace function public.ensure_user_setup()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_version smallint;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.profiles (user_id) values (v_uid) on conflict (user_id) do nothing;
  select p.seed_version into v_version from public.profiles p where p.user_id = v_uid for update;
  if v_version >= 2 then
    return;
  end if;

  -- Tag the user's existing top-level categories that correspond to a default (names are kept).
  update public.categories c
     set system_key = d.key,
         icon = coalesce(c.icon, d.icon),
         kind = d.kind
    from public.default_category_catalog() d
   where c.user_id = v_uid
     and c.system_key is null
     and c.parent_id is null
     and lower(c.name) = any (d.aliases || lower(d.name))
     and not exists (select 1 from public.categories o where o.user_id = v_uid and o.system_key = d.key);

  insert into public.categories (user_id, name, color, sort_order, covered_by_bills, icon, kind, system_key)
  select v_uid, d.name, d.color, d.sort_order, d.covered, d.icon, d.kind, d.key
    from public.default_category_catalog() d
   where not exists (
     select 1 from public.categories c
      where c.user_id = v_uid
        and (c.system_key = d.key or (c.parent_id is null and lower(c.name) = lower(d.name)))
   );

  update public.profiles set seed_version = 2 where user_id = v_uid;
end;
$$;

-- The original RPC is kept for older clients; it now does the full setup.
create or replace function public.ensure_default_categories()
returns void
language sql
security invoker
set search_path = ''
as $$
  select public.ensure_user_setup();
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security for the new tables
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
revoke all on table public.profiles from anon, public;
grant select, insert, update, delete on table public.profiles to authenticated;
create policy profiles_select_own on public.profiles for select to authenticated using ((select auth.uid()) = user_id);
create policy profiles_insert_own on public.profiles for insert to authenticated with check ((select auth.uid()) = user_id);
create policy profiles_update_own on public.profiles for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy profiles_delete_own on public.profiles for delete to authenticated using ((select auth.uid()) = user_id);

alter table public.audit_logs enable row level security;
revoke all on table public.audit_logs from anon, public, authenticated;
grant select on table public.audit_logs to authenticated;
create policy audit_logs_select_own on public.audit_logs for select to authenticated using ((select auth.uid()) = user_id);

revoke all on function public.ensure_user_setup() from public, anon;
grant execute on function public.ensure_user_setup() to authenticated;
revoke all on function public.default_category_catalog() from public, anon;
grant execute on function public.default_category_catalog() to authenticated;
