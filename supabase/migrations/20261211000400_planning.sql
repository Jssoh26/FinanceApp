-- 0007 — Planning: savings goals (personal or joint) with rewards, trips and special occasions,
-- recurring bills/subscriptions/income, debts, assets and net-worth history.

-- ---------------------------------------------------------------------------
-- goals
-- ---------------------------------------------------------------------------
create table public.goals (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null default auth.uid() references auth.users (id) on delete cascade,
  household_id         uuid references public.households (id) on delete set null,
  name                 text not null check (char_length(btrim(name)) between 1 and 60),
  kind                 text not null default 'custom' check (kind in ('emergency', 'gadget', 'vacation', 'wedding', 'house', 'vehicle', 'education', 'retirement', 'debt', 'investment', 'milestone', 'custom')),
  icon                 text check (icon is null or icon ~ '^[a-z0-9-]{1,40}$'),
  color                text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
  target_amount        numeric(14, 2) not null check (target_amount > 0),
  currency             text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  start_date           date not null default current_date,
  target_date          date,
  frequency            text not null default 'monthly' check (frequency in ('daily', 'weekly', 'monthly', 'none')),
  planned_contribution numeric(14, 2) check (planned_contribution is null or planned_contribution >= 0),
  reward_title         text check (reward_title is null or char_length(reward_title) <= 80),
  reward_note          text check (reward_note is null or char_length(reward_note) <= 300),
  reward_claimed_at    timestamptz,
  status               text not null default 'active' check (status in ('active', 'paused', 'completed', 'archived')),
  completed_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint goals_dates check (target_date is null or target_date >= start_date)
);
create index goals_user_idx on public.goals (user_id);
create index goals_household_idx on public.goals (household_id) where household_id is not null;
create trigger goals_updated_at before update on public.goals for each row execute function public.set_updated_at();

create table public.goal_contributions (
  id             uuid primary key default gen_random_uuid(),
  goal_id        uuid not null references public.goals (id) on delete cascade,
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  amount         numeric(14, 2) not null check (amount <> 0), -- negative = withdrawal
  contributed_on date not null default current_date,
  note           text check (note is null or char_length(note) <= 200),
  transaction_id uuid references public.transactions (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index goal_contributions_goal_idx on public.goal_contributions (goal_id, contributed_on);
create index goal_contributions_user_idx on public.goal_contributions (user_id);

-- ---------------------------------------------------------------------------
-- trips and special occasions
-- ---------------------------------------------------------------------------
create table public.trips (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  household_id uuid references public.households (id) on delete set null,
  name         text not null check (char_length(btrim(name)) between 1 and 60),
  kind         text not null default 'trip' check (kind in ('trip', 'birthday', 'anniversary', 'wedding', 'concert', 'shopping', 'occasion', 'custom')),
  destination  text check (destination is null or char_length(destination) <= 80),
  start_date   date not null,
  end_date     date not null,
  budget       numeric(14, 2) not null default 0 check (budget >= 0),
  currency     text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  goal_id      uuid references public.goals (id) on delete set null,
  participants text[] not null default '{}' check (cardinality(participants) <= 20),
  notes        text check (notes is null or char_length(notes) <= 500),
  status       text not null default 'planning' check (status in ('planning', 'active', 'completed', 'cancelled')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint trips_dates check (end_date >= start_date)
);
create index trips_user_idx on public.trips (user_id);
create index trips_household_idx on public.trips (household_id) where household_id is not null;
create trigger trips_updated_at before update on public.trips for each row execute function public.set_updated_at();

create table public.trip_budget_lines (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.trips (id) on delete cascade,
  label      text not null check (char_length(btrim(label)) between 1 and 40),
  planned    numeric(14, 2) not null default 0 check (planned >= 0),
  sort_order integer not null default 0
);
create index trip_budget_lines_trip_idx on public.trip_budget_lines (trip_id);

alter table public.transactions
  add constraint transactions_trip_fk foreign key (trip_id) references public.trips (id) on delete set null;
create index transactions_trip_idx on public.transactions (trip_id) where trip_id is not null;
alter table public.shared_expenses
  add constraint shared_expenses_trip_fk foreign key (trip_id) references public.trips (id) on delete set null;

-- ---------------------------------------------------------------------------
-- recurring bills, subscriptions and income
-- ---------------------------------------------------------------------------
create table public.recurring_items (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  household_id  uuid references public.households (id) on delete set null,
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  kind          text not null default 'subscription' check (kind in ('rent', 'utilities', 'phone', 'insurance', 'subscription', 'gym', 'software', 'loan', 'other', 'income')),
  direction     text not null default 'out' check (direction in ('out', 'in')),
  amount        numeric(14, 2) not null check (amount > 0),
  currency      text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  frequency     text not null check (frequency in ('weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly')),
  next_due      date not null,
  category_id   uuid,
  status        text not null default 'active' check (status in ('active', 'paused', 'cancel_planned', 'cancelled')),
  cancel_by     date,
  reminder_days smallint not null default 3 check (reminder_days between 0 and 30),
  notes         text check (notes is null or char_length(notes) <= 300),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint recurring_items_category_owner_fk foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete set null (category_id)
);
create index recurring_items_user_idx on public.recurring_items (user_id, next_due);
create trigger recurring_items_updated_at before update on public.recurring_items for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- debts, assets, net worth (all values are the user's own estimates unless they say otherwise)
-- ---------------------------------------------------------------------------
create table public.liabilities (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 60),
  kind             text not null check (kind in ('credit_card', 'personal_loan', 'education_loan', 'vehicle_loan', 'housing_loan', 'bnpl', 'other')),
  balance          numeric(14, 2) not null check (balance >= 0),
  original_balance numeric(14, 2) check (original_balance is null or original_balance >= 0),
  currency         text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  interest_rate    numeric(6, 3) check (interest_rate is null or (interest_rate >= 0 and interest_rate <= 100)),
  min_payment      numeric(14, 2) check (min_payment is null or min_payment >= 0),
  due_day          smallint check (due_day is null or due_day between 1 and 31),
  is_estimate      boolean not null default true,
  notes            text check (notes is null or char_length(notes) <= 300),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint liabilities_id_user_key unique (id, user_id)
);
create trigger liabilities_updated_at before update on public.liabilities for each row execute function public.set_updated_at();

create table public.liability_payments (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  liability_id uuid not null,
  paid_on      date not null,
  amount       numeric(14, 2) not null check (amount > 0),
  note         text check (note is null or char_length(note) <= 200),
  created_at   timestamptz not null default now(),
  constraint liability_payments_owner_fk foreign key (liability_id, user_id)
    references public.liabilities (id, user_id) on delete cascade
);
create index liability_payments_liability_idx on public.liability_payments (liability_id, paid_on);

-- A recorded payment reduces the balance; deleting it restores the balance.
create or replace function public.apply_liability_payment()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.liabilities set balance = greatest(0, balance - new.amount) where id = new.liability_id and user_id = new.user_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.liabilities set balance = balance + old.amount where id = old.liability_id and user_id = old.user_id;
    return old;
  end if;
  return null;
end;
$$;
create trigger liability_payments_apply after insert or delete on public.liability_payments
  for each row execute function public.apply_liability_payment();

create table public.assets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 60),
  kind        text not null check (kind in ('cash', 'savings', 'bank', 'investment', 'retirement', 'property', 'vehicle', 'other')),
  value       numeric(16, 2) not null check (value >= 0),
  currency    text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  is_estimate boolean not null default true,
  as_of       date not null default current_date,
  notes       text check (notes is null or char_length(notes) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger assets_updated_at before update on public.assets for each row execute function public.set_updated_at();

create table public.net_worth_snapshots (
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  snapshot_date date not null,
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  assets        numeric(16, 2) not null check (assets >= 0),
  liabilities   numeric(16, 2) not null check (liabilities >= 0),
  primary key (user_id, snapshot_date)
);

-- Joint goals and trips can be edited by other household writers; the owner never changes.
create or replace function public.keep_owner()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.user_id := old.user_id;
  return new;
end;
$$;
create trigger goals_keep_owner before update on public.goals for each row execute function public.keep_owner();
create trigger trips_keep_owner before update on public.trips for each row execute function public.keep_owner();

-- ---------------------------------------------------------------------------
-- Access helpers for goals and trips (owner, household member, or owner shares goals)
-- ---------------------------------------------------------------------------
create or replace function public.can_view_goal(p_goal uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.goals g
     where g.id = p_goal
       and (g.user_id = auth.uid()
            or (g.household_id is not null and public.is_household_member(g.household_id))
            or public.owner_shares_flag(g.user_id, 'goals')));
$$;

create or replace function public.can_contribute_goal(p_goal uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.goals g
     where g.id = p_goal
       and (g.user_id = auth.uid() or (g.household_id is not null and public.can_write_household(g.household_id))));
$$;

create or replace function public.can_view_trip(p_trip uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trips t
     where t.id = p_trip and (t.user_id = auth.uid() or (t.household_id is not null and public.is_household_member(t.household_id))));
$$;

create or replace function public.can_edit_trip(p_trip uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.trips t
     where t.id = p_trip and (t.user_id = auth.uid() or (t.household_id is not null and public.can_write_household(t.household_id))));
$$;

-- A transaction linked to a joint trip becomes a joint transaction of that household, so every
-- member sees the trip's real spending (and nothing else of the owner's).
create or replace function public.link_transaction_trip()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_household uuid;
begin
  if new.trip_id is not null and (tg_op = 'INSERT' or new.trip_id is distinct from old.trip_id) then
    select t.household_id into v_household from public.trips t where t.id = new.trip_id;
    if v_household is not null then new.household_id := v_household; end if;
  end if;
  return new;
end;
$$;
create trigger transactions_link_trip before insert or update of trip_id on public.transactions
  for each row execute function public.link_transaction_trip();

do $$
declare f text;
begin
  foreach f in array array['can_view_goal(uuid)', 'can_contribute_goal(uuid)', 'can_view_trip(uuid)', 'can_edit_trip(uuid)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
-- Owner-only tables
do $$
declare t text;
begin
  foreach t in array array['liabilities', 'liability_payments', 'assets', 'net_worth_snapshots']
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

alter table public.goals enable row level security;
alter table public.goal_contributions enable row level security;
alter table public.trips enable row level security;
alter table public.trip_budget_lines enable row level security;
alter table public.recurring_items enable row level security;
revoke all on table public.goals, public.goal_contributions, public.trips, public.trip_budget_lines, public.recurring_items from anon, public;
grant select, insert, update, delete on table public.goals, public.goal_contributions, public.trips, public.trip_budget_lines, public.recurring_items to authenticated;

create policy goals_select on public.goals for select to authenticated
  using (user_id = (select auth.uid())
         or (household_id is not null and public.is_household_member(household_id))
         or public.owner_shares_flag(user_id, 'goals'));
create policy goals_insert on public.goals for insert to authenticated
  with check (user_id = (select auth.uid()) and (household_id is null or public.can_write_household(household_id)));
create policy goals_update on public.goals for update to authenticated
  using (user_id = (select auth.uid()) or (household_id is not null and public.household_role(household_id) = 'admin'))
  with check ((household_id is null and user_id = (select auth.uid())) or (household_id is not null and public.can_write_household(household_id)));
create policy goals_delete on public.goals for delete to authenticated
  using (user_id = (select auth.uid()));

create policy goal_contributions_select on public.goal_contributions for select to authenticated
  using (public.can_view_goal(goal_id));
create policy goal_contributions_insert on public.goal_contributions for insert to authenticated
  with check (user_id = (select auth.uid()) and public.can_contribute_goal(goal_id)
              and (transaction_id is null or exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))));
create policy goal_contributions_update on public.goal_contributions for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and public.can_contribute_goal(goal_id));
create policy goal_contributions_delete on public.goal_contributions for delete to authenticated
  using (user_id = (select auth.uid()));

create policy trips_select on public.trips for select to authenticated
  using (user_id = (select auth.uid()) or (household_id is not null and public.is_household_member(household_id)));
create policy trips_insert on public.trips for insert to authenticated
  with check (user_id = (select auth.uid()) and (household_id is null or public.can_write_household(household_id))
              and (goal_id is null or public.can_view_goal(goal_id)));
create policy trips_update on public.trips for update to authenticated
  using (user_id = (select auth.uid()) or (household_id is not null and public.can_write_household(household_id)))
  with check ((household_id is null and user_id = (select auth.uid())) or (household_id is not null and public.can_write_household(household_id)));
create policy trips_delete on public.trips for delete to authenticated
  using (user_id = (select auth.uid()));

create policy trip_budget_lines_select on public.trip_budget_lines for select to authenticated using (public.can_view_trip(trip_id));
create policy trip_budget_lines_insert on public.trip_budget_lines for insert to authenticated with check (public.can_edit_trip(trip_id));
create policy trip_budget_lines_update on public.trip_budget_lines for update to authenticated using (public.can_edit_trip(trip_id)) with check (public.can_edit_trip(trip_id));
create policy trip_budget_lines_delete on public.trip_budget_lines for delete to authenticated using (public.can_edit_trip(trip_id));

create policy recurring_items_select on public.recurring_items for select to authenticated
  using (user_id = (select auth.uid()) or (household_id is not null and public.is_household_member(household_id)));
create policy recurring_items_insert on public.recurring_items for insert to authenticated
  with check (user_id = (select auth.uid()) and (household_id is null or public.can_write_household(household_id)));
create policy recurring_items_update on public.recurring_items for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (household_id is null or public.can_write_household(household_id)));
create policy recurring_items_delete on public.recurring_items for delete to authenticated
  using (user_id = (select auth.uid()));

-- Transactions: owners may only point a row at a household they belong to and a trip they can see.
drop policy transactions_insert_own on public.transactions;
drop policy transactions_update_own on public.transactions;
create policy transactions_insert_own on public.transactions for insert to authenticated
  with check ((select auth.uid()) = user_id
              and (household_id is null or public.is_household_member(household_id))
              and (trip_id is null or public.can_view_trip(trip_id)));
create policy transactions_update_own on public.transactions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id
              and (household_id is null or public.is_household_member(household_id))
              and (trip_id is null or public.can_view_trip(trip_id)));
