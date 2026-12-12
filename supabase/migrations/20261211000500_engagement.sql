-- 0008 — Engagement and account lifecycle: weekly reviews, savings challenges, achievement unlock
-- times, notification read state, audit triggers, full data clearing and account deletion.
-- Points, levels, streaks and achievement conditions are computed from real records in the app;
-- only the moment an achievement was first seen is stored (for the celebration), never a score.

create table public.weekly_reviews (
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  week_start   date not null check (extract(isodow from week_start) = 1),
  completed_at timestamptz not null default now(),
  mood         text check (mood is null or mood in ('great', 'okay', 'tough')),
  note         text check (note is null or char_length(note) <= 500),
  primary key (user_id, week_start)
);

create table public.challenges (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  household_id  uuid references public.households (id) on delete set null,
  template      text not null check (template in ('save_days_7', 'save_days_30', 'no_spend_weekend', 'reduce_category', 'save_amount', 'couples_save', 'holiday_save', 'custom')),
  title         text not null check (char_length(btrim(title)) between 1 and 80),
  start_date    date not null,
  end_date      date not null,
  target_amount numeric(14, 2) check (target_amount is null or target_amount >= 0),
  category_id   uuid,
  goal_id       uuid references public.goals (id) on delete set null,
  status        text not null default 'active' check (status in ('active', 'completed', 'abandoned')),
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  constraint challenges_dates check (end_date >= start_date and end_date - start_date <= 366),
  constraint challenges_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete set null (category_id)
);
create index challenges_user_idx on public.challenges (user_id);

create table public.achievement_unlocks (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key         text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  unlocked_at timestamptz not null default now(),
  primary key (user_id, key)
);

create table public.notification_states (
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key          text not null check (char_length(key) between 3 and 160),
  read_at      timestamptz,
  dismissed_at timestamptz,
  primary key (user_id, key)
);

do $$
declare t text;
begin
  foreach t in array array['weekly_reviews', 'achievement_unlocks', 'notification_states']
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

alter table public.challenges enable row level security;
revoke all on table public.challenges from anon, public;
grant select, insert, update, delete on table public.challenges to authenticated;
create policy challenges_select on public.challenges for select to authenticated
  using (user_id = (select auth.uid()) or (household_id is not null and public.is_household_member(household_id)));
create policy challenges_insert on public.challenges for insert to authenticated
  with check (user_id = (select auth.uid()) and (household_id is null or public.can_write_household(household_id)));
create policy challenges_update on public.challenges for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (household_id is null or public.can_write_household(household_id)));
create policy challenges_delete on public.challenges for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Audit triggers (no amounts or descriptions are recorded)
-- ---------------------------------------------------------------------------
create or replace function public.audit_import_deleted()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.write_audit(old.user_id, 'import.deleted', 'import', old.id, null, jsonb_build_object('rows', old.row_count));
  return old;
end;
$$;
create trigger imports_audit_delete after delete on public.imports
  for each row execute function public.audit_import_deleted();

-- ---------------------------------------------------------------------------
-- Clearing data and deleting the account
-- ---------------------------------------------------------------------------
create or replace function public.clear_my_financial_data()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  delete from public.goal_contributions where user_id = v_uid;
  delete from public.challenges where user_id = v_uid;
  delete from public.trips where user_id = v_uid;
  delete from public.goals where user_id = v_uid;
  delete from public.recurring_items where user_id = v_uid;
  delete from public.liabilities where user_id = v_uid;
  delete from public.assets where user_id = v_uid;
  delete from public.net_worth_snapshots where user_id = v_uid;
  delete from public.weekly_reviews where user_id = v_uid;
  delete from public.achievement_unlocks where user_id = v_uid;
  delete from public.notification_states where user_id = v_uid;
  delete from public.transactions where user_id = v_uid;
  delete from public.imports where user_id = v_uid;
  delete from public.manual_entries where user_id = v_uid;
  delete from public.month_category_settings where user_id = v_uid;
  delete from public.merchant_rules where user_id = v_uid;
  delete from public.budget_settings where user_id = v_uid;
  delete from public.accounts where user_id = v_uid;
  delete from public.fx_rates where user_id = v_uid;
  update public.categories set default_target = null where user_id = v_uid;
end;
$$;

-- Permanently deletes the caller's account. Leaves every household first (handing over admin),
-- then deletes the auth user; every table cascades from auth.users. Receipt images must be
-- removed through the Storage API before calling this (the app does that).
create or replace function public.delete_my_account(p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  h record;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_confirm is distinct from 'DELETE MY ACCOUNT' then
    raise exception 'Type DELETE MY ACCOUNT to confirm' using errcode = '22023';
  end if;
  for h in select m.household_id from public.household_members m where m.user_id = v_uid loop
    perform public.remove_household_member_internal(h.household_id, v_uid);
  end loop;
  delete from auth.users where id = v_uid;
end;
$$;

revoke all on function public.clear_my_financial_data() from public, anon;
grant execute on function public.clear_my_financial_data() to authenticated;
revoke all on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
