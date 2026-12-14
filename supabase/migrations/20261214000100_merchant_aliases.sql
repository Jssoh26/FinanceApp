-- 20261214000100 — Shop names learned from the user's own receipt corrections.
--
-- Why a new table: when the user corrects the shop name on a scanned receipt, the app remembers
-- what identified that shop on the paper (its tax / company registration number, or the text of the
-- shop-name line as printed) and the name the user wants. The next receipt from that shop is then
-- named the same way. merchant_rules can't hold this: it maps a bank-statement pattern to a
-- transaction kind and category, its kind column only allows expense/income/transfer/refund, and
-- its patterns are matched against statement descriptions, so mixing the two would change how
-- statements are categorised.
--
-- Additive only: a new table and a new version of clear_my_financial_data that also empties it.
-- Nothing existing is altered or deleted. The app works without this migration (it then simply
-- doesn't remember corrections).
--
-- Privacy: one row per (user, kind, key); owner-only row-level security, like every other personal
-- table. No receipt text beyond the single shop-name line (max 60 characters, already folded to
-- lower case without punctuation) is stored, and nothing is shared between users.

create table if not exists public.merchant_aliases (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('taxid', 'header')),
  key        text not null check (char_length(key) between 3 and 60),
  name       text not null check (char_length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint merchant_aliases_user_kind_key unique (user_id, kind, key)
);

drop trigger if exists merchant_aliases_updated_at on public.merchant_aliases;
create trigger merchant_aliases_updated_at before update on public.merchant_aliases
  for each row execute function public.set_updated_at();

alter table public.merchant_aliases enable row level security;
revoke all on table public.merchant_aliases from anon, public;
grant select, insert, update, delete on table public.merchant_aliases to authenticated;

drop policy if exists merchant_aliases_select_own on public.merchant_aliases;
drop policy if exists merchant_aliases_insert_own on public.merchant_aliases;
drop policy if exists merchant_aliases_update_own on public.merchant_aliases;
drop policy if exists merchant_aliases_delete_own on public.merchant_aliases;
create policy merchant_aliases_select_own on public.merchant_aliases
  for select to authenticated using ((select auth.uid()) = user_id);
create policy merchant_aliases_insert_own on public.merchant_aliases
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy merchant_aliases_update_own on public.merchant_aliases
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy merchant_aliases_delete_own on public.merchant_aliases
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Same as 20261211000500_engagement.sql, plus the learned shop names.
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
  delete from public.merchant_aliases where user_id = v_uid;
  delete from public.budget_settings where user_id = v_uid;
  delete from public.accounts where user_id = v_uid;
  delete from public.fx_rates where user_id = v_uid;
  update public.categories set default_target = null where user_id = v_uid;
end;
$$;

revoke all on function public.clear_my_financial_data() from public, anon;
grant execute on function public.clear_my_financial_data() to authenticated;
