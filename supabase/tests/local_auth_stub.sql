-- LOCAL TESTING ONLY — never run against a real Supabase project (it already has all of this).
-- Recreates the small part of Supabase's platform the migrations depend on, so RLS can be tested
-- on a plain PostgreSQL 15+ server:
--   * roles anon / authenticated (what the Data API switches to for each request)
--   * auth.users
--   * auth.uid(), which reads the caller's id from the request's JWT claims, like Supabase does
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
end;
$$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text unique
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(
    coalesce(
      current_setting('request.jwt.claim.sub', true),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid
$$;

grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
-- Supabase grants this by default on new public tables; the migrations then revoke it for anon.
alter default privileges in schema public grant all on tables to anon, authenticated;
