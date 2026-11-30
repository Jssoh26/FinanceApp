-- 0002 — Row Level Security. Every table is private to its owner for SELECT, INSERT, UPDATE and
-- DELETE. Anonymous (not signed-in) requests get no table privileges at all.
-- `(select auth.uid())` is used instead of `auth.uid()` so Postgres evaluates it once per query.

do $$
declare
  t text;
begin
  foreach t in array array[
    'categories', 'imports', 'transactions', 'manual_entries',
    'month_category_settings', 'budget_settings', 'merchant_rules'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);

    execute format(
      'create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
      t || '_select_own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)',
      t || '_insert_own', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)',
      t || '_update_own', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = user_id)',
      t || '_delete_own', t);
  end loop;
end;
$$;
