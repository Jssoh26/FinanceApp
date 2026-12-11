-- 0006 — Couples and families.
--
-- Privacy model (enforced here, not in the client):
--   * Joining a household shares NOTHING personal by default. Each member has a sharing_settings
--     row whose default scope is 'joint_only': partners see only transactions the owner marked as
--     joint (transactions.household_id), plus shared expenses, joint goals and joint trips.
--   * An owner can widen this to selected categories or all spending, and separately opt in to
--     sharing income or personal goals. Dependents only ever see joint items.
--   * Leaving or being removed deletes the sharing row, so access ends immediately.
-- Cross-user reads go through SECURITY DEFINER helpers with an empty search_path, which avoids
-- recursive RLS and cannot be redirected to attacker-controlled objects.

create table public.households (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  kind       text not null check (kind in ('couple', 'family')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null check (role in ('admin', 'adult', 'read_only', 'dependent')),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  joined_at    timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index household_members_user_idx on public.household_members (user_id);

create table public.household_invitations (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  email        text not null check (email = lower(email) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and char_length(email) <= 254),
  role         text not null check (role in ('admin', 'adult', 'read_only', 'dependent')),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by   uuid references auth.users (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  expires_at   timestamptz not null default now() + interval '7 days',
  responded_at timestamptz,
  created_at   timestamptz not null default now()
);
create index household_invitations_household_idx on public.household_invitations (household_id);
create index household_invitations_email_idx on public.household_invitations (email) where status = 'pending';

create table public.sharing_settings (
  household_id uuid not null,
  user_id      uuid not null,
  share_scope  text not null default 'joint_only' check (share_scope in ('none', 'joint_only', 'selected_categories', 'all')),
  category_ids uuid[] not null default '{}' check (cardinality(category_ids) <= 100),
  share_income boolean not null default false,
  share_goals  boolean not null default false,
  share_budget boolean not null default false,
  updated_at   timestamptz not null default now(),
  primary key (household_id, user_id),
  foreign key (household_id, user_id) references public.household_members (household_id, user_id) on delete cascade
);
create trigger sharing_settings_updated_at before update on public.sharing_settings
  for each row execute function public.set_updated_at();

create table public.shared_expenses (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references public.households (id) on delete cascade,
  created_by     uuid default auth.uid() references auth.users (id) on delete set null,
  paid_by        uuid references auth.users (id) on delete set null,
  description    text not null check (char_length(btrim(description)) between 1 and 200),
  amount         numeric(12, 2) not null check (amount > 0),
  currency       text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  expense_date   date not null,
  category_label text check (category_label is null or char_length(category_label) <= 40),
  split_method   text not null check (split_method in ('equal', 'percentage', 'custom', 'income_ratio')),
  trip_id        uuid,
  transaction_id uuid,
  note           text check (note is null or char_length(note) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index shared_expenses_household_idx on public.shared_expenses (household_id, expense_date);
create index shared_expenses_transaction_idx on public.shared_expenses (transaction_id) where transaction_id is not null;
create trigger shared_expenses_updated_at before update on public.shared_expenses
  for each row execute function public.set_updated_at();

create table public.expense_splits (
  shared_expense_id uuid not null references public.shared_expenses (id) on delete cascade,
  user_id           uuid not null references auth.users (id) on delete cascade,
  share             numeric(12, 2) not null check (share >= 0),
  percent           numeric(5, 2) check (percent is null or (percent >= 0 and percent <= 100)),
  primary key (shared_expense_id, user_id)
);
create index expense_splits_user_idx on public.expense_splits (user_id);

create table public.settlements (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  from_user    uuid not null references auth.users (id) on delete cascade,
  to_user      uuid not null references auth.users (id) on delete cascade,
  amount       numeric(12, 2) not null check (amount > 0),
  currency     text not null default 'SGD' check (currency ~ '^[A-Z]{3}$'),
  settled_on   date not null,
  note         text check (note is null or char_length(note) <= 200),
  status       text not null default 'pending' check (status in ('pending', 'confirmed')),
  created_by   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at   timestamptz not null default now(),
  constraint settlements_distinct check (from_user <> to_user)
);
create index settlements_household_idx on public.settlements (household_id);

alter table public.transactions
  add constraint transactions_household_fk foreign key (household_id) references public.households (id) on delete set null;
create index transactions_household_idx on public.transactions (household_id) where household_id is not null;
alter table public.shared_expenses
  add constraint shared_expenses_transaction_fk foreign key (transaction_id) references public.transactions (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER, read-only, empty search_path)
-- ---------------------------------------------------------------------------
create or replace function public.is_household_member(p_household uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = auth.uid());
$$;

create or replace function public.household_role(p_household uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.household_members m where m.household_id = p_household and m.user_id = auth.uid();
$$;

create or replace function public.can_write_household(p_household uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m
                  where m.household_id = p_household and m.user_id = auth.uid() and m.role in ('admin', 'adult'));
$$;

create or replace function public.household_has_member(p_household uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.household_members m where m.household_id = p_household and m.user_id = p_user);
$$;

create or replace function public.shares_household_with(p_owner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.household_members me
      join public.household_members them on them.household_id = me.household_id
     where me.user_id = auth.uid() and them.user_id = p_owner and p_owner <> auth.uid());
$$;

-- Whether the caller may see one of p_owner's transactions.
create or replace function public.can_view_shared_txn(p_owner uuid, p_category uuid, p_kind text, p_household uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_owner <> auth.uid() and exists (
    select 1
      from public.household_members me
      join public.sharing_settings s on s.household_id = me.household_id and s.user_id = p_owner
     where me.user_id = auth.uid()
       and s.share_scope <> 'none'
       and (
         p_household = me.household_id
         or (me.role <> 'dependent' and (
               (p_kind in ('expense', 'refund') and (s.share_scope = 'all'
                  or (s.share_scope = 'selected_categories' and p_category = any (s.category_ids))))
            or (p_kind = 'income' and s.share_income)))
       ));
$$;

create or replace function public.owner_shares_flag(p_owner uuid, p_flag text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_owner <> auth.uid() and exists (
    select 1
      from public.household_members me
      join public.sharing_settings s on s.household_id = me.household_id and s.user_id = p_owner
     where me.user_id = auth.uid() and me.role <> 'dependent' and s.share_scope <> 'none'
       and case p_flag when 'goals' then s.share_goals when 'budget' then s.share_budget when 'income' then s.share_income else false end);
$$;

create or replace function public.expense_household(p_expense uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.household_id from public.shared_expenses e where e.id = p_expense;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'is_household_member(uuid)', 'household_role(uuid)', 'can_write_household(uuid)',
    'household_has_member(uuid, uuid)', 'shares_household_with(uuid)',
    'can_view_shared_txn(uuid, uuid, text, uuid)', 'owner_shares_flag(uuid, text)', 'expense_household(uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- Split shares must add up to the expense amount (checked at commit, so an expense and its splits
-- can be written in one transaction). Deleting split rows is allowed so account deletion works.
create or replace function public.check_expense_split_total()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_amount numeric;
  v_sum numeric;
begin
  if tg_table_name = 'shared_expenses' then v_id := new.id; else v_id := new.shared_expense_id; end if;
  select e.amount into v_amount from public.shared_expenses e where e.id = v_id;
  if not found then return null; end if;
  select coalesce(sum(s.share), 0) into v_sum from public.expense_splits s where s.shared_expense_id = v_id;
  if v_sum <> v_amount then
    raise exception 'Split shares (%) must add up to the expense amount (%)', v_sum, v_amount using errcode = '23514';
  end if;
  return null;
end;
$$;
create constraint trigger shared_expenses_split_total after insert or update of amount on public.shared_expenses
  deferrable initially deferred for each row execute function public.check_expense_split_total();
create constraint trigger expense_splits_total after insert or update on public.expense_splits
  deferrable initially deferred for each row execute function public.check_expense_split_total();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invitations enable row level security;
alter table public.sharing_settings enable row level security;
alter table public.shared_expenses enable row level security;
alter table public.expense_splits enable row level security;
alter table public.settlements enable row level security;

revoke all on table public.households, public.household_members, public.household_invitations,
  public.sharing_settings, public.shared_expenses, public.expense_splits, public.settlements from anon, public, authenticated;

-- households: members read; admins rename. Creating, joining and leaving go through RPCs below.
grant select on table public.households to authenticated;
grant update (name) on table public.households to authenticated;
create policy households_select_member on public.households for select to authenticated
  using (public.is_household_member(id));
create policy households_update_admin on public.households for update to authenticated
  using (public.household_role(id) = 'admin') with check (public.household_role(id) = 'admin');

-- members: everyone in the household sees the member list; each member may rename themselves.
grant select on table public.household_members to authenticated;
grant update (display_name) on table public.household_members to authenticated;
create policy household_members_select on public.household_members for select to authenticated
  using (public.is_household_member(household_id));
create policy household_members_update_self on public.household_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- invitations: members of the household and the invitee can read; the token hash is never readable.
grant select (id, household_id, email, role, invited_by, status, expires_at, responded_at, created_at)
  on table public.household_invitations to authenticated;
create policy household_invitations_select on public.household_invitations for select to authenticated
  using (public.is_household_member(household_id) or email = lower(coalesce(auth.email(), '')));

-- sharing settings: members can see what each member shares; only the owner changes their own.
grant select on table public.sharing_settings to authenticated;
grant update (share_scope, category_ids, share_income, share_goals, share_budget) on table public.sharing_settings to authenticated;
create policy sharing_settings_select on public.sharing_settings for select to authenticated
  using (public.is_household_member(household_id));
create policy sharing_settings_update_own on public.sharing_settings for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- shared expenses: members read; admins/adults write; read-only members and dependents cannot.
grant select, insert, update, delete on table public.shared_expenses to authenticated;
create policy shared_expenses_select on public.shared_expenses for select to authenticated
  using (public.is_household_member(household_id));
create policy shared_expenses_insert on public.shared_expenses for insert to authenticated
  with check (public.can_write_household(household_id) and created_by = (select auth.uid())
              and (paid_by is null or public.household_has_member(household_id, paid_by))
              and (transaction_id is null or exists (
                    select 1 from public.transactions t where t.id = transaction_id and t.user_id = (select auth.uid()))));
create policy shared_expenses_update on public.shared_expenses for update to authenticated
  using (public.can_write_household(household_id) and (created_by = (select auth.uid()) or public.household_role(household_id) = 'admin'))
  with check (public.can_write_household(household_id) and (paid_by is null or public.household_has_member(household_id, paid_by)));
create policy shared_expenses_delete on public.shared_expenses for delete to authenticated
  using (public.can_write_household(household_id) and (created_by = (select auth.uid()) or public.household_role(household_id) = 'admin'));

grant select, insert, update, delete on table public.expense_splits to authenticated;
create policy expense_splits_select on public.expense_splits for select to authenticated
  using (public.is_household_member(public.expense_household(shared_expense_id)));
create policy expense_splits_insert on public.expense_splits for insert to authenticated
  with check (public.can_write_household(public.expense_household(shared_expense_id))
              and public.household_has_member(public.expense_household(shared_expense_id), user_id));
create policy expense_splits_update on public.expense_splits for update to authenticated
  using (public.can_write_household(public.expense_household(shared_expense_id)))
  with check (public.household_has_member(public.expense_household(shared_expense_id), user_id));
create policy expense_splits_delete on public.expense_splits for delete to authenticated
  using (public.can_write_household(public.expense_household(shared_expense_id)));

-- settlements: members read; a writer records a payment they made or received; either party confirms.
grant select, insert, delete on table public.settlements to authenticated;
grant update (status, note) on table public.settlements to authenticated;
create policy settlements_select on public.settlements for select to authenticated
  using (public.is_household_member(household_id));
create policy settlements_insert on public.settlements for insert to authenticated
  with check (public.can_write_household(household_id) and created_by = (select auth.uid())
              and (select auth.uid()) in (from_user, to_user)
              and public.household_has_member(household_id, from_user) and public.household_has_member(household_id, to_user));
create policy settlements_update on public.settlements for update to authenticated
  using (public.is_household_member(household_id) and (select auth.uid()) in (from_user, to_user))
  with check (public.is_household_member(household_id) and (select auth.uid()) in (from_user, to_user));
create policy settlements_delete on public.settlements for delete to authenticated
  using (created_by = (select auth.uid()) and status = 'pending');

-- Shared reads on personal tables (in addition to the existing owner policies).
create policy transactions_select_shared on public.transactions for select to authenticated
  using (public.can_view_shared_txn(user_id, category_id, kind, household_id));
create policy categories_select_shared on public.categories for select to authenticated
  using (public.shares_household_with(user_id));
create policy month_category_settings_select_shared on public.month_category_settings for select to authenticated
  using (public.owner_shares_flag(user_id, 'budget'));

-- ---------------------------------------------------------------------------
-- RPCs: create, invite, respond, leave, remove, change role, save a shared expense
-- ---------------------------------------------------------------------------
create or replace function public.create_household(p_name text, p_kind text, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_kind not in ('couple', 'family') then raise exception 'Unknown household type' using errcode = '22023'; end if;
  if p_kind = 'couple' and exists (
       select 1 from public.household_members m join public.households h on h.id = m.household_id
        where m.user_id = v_uid and h.kind = 'couple') then
    raise exception 'You already have a partner space. Leave it before creating another.' using errcode = '23505';
  end if;
  insert into public.households (name, kind, created_by)
  values (coalesce(nullif(btrim(p_name), ''), case p_kind when 'couple' then 'Our space' else 'Our family' end), p_kind, v_uid)
  returning id into v_id;
  insert into public.household_members (household_id, user_id, role, display_name)
  values (v_id, v_uid, 'admin', coalesce(nullif(btrim(p_display_name), ''), 'Me'));
  insert into public.sharing_settings (household_id, user_id) values (v_id, v_uid);
  perform public.write_audit(v_uid, 'household.created', 'household', v_id, v_id, jsonb_build_object('kind', p_kind));
  return v_id;
end;
$$;

-- Returns the one-time token. Only its SHA-256 hash is stored.
create or replace function public.create_household_invitation(p_household uuid, p_email text, p_role text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_kind text;
  v_token text;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if public.household_role(p_household) is distinct from 'admin' then
    raise exception 'Only a household admin can invite people' using errcode = '42501';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  if v_email = lower(coalesce(auth.email(), '')) then
    raise exception 'You cannot invite yourself' using errcode = '22023';
  end if;
  if p_role not in ('admin', 'adult', 'read_only', 'dependent') then
    raise exception 'Unknown role' using errcode = '22023';
  end if;
  select h.kind into v_kind from public.households h where h.id = p_household;
  if v_kind = 'couple' and (
       (select count(*) from public.household_members m where m.household_id = p_household) >= 2) then
    raise exception 'A couple space has room for two people' using errcode = '23514';
  end if;
  update public.household_invitations set status = 'revoked', responded_at = now()
   where household_id = p_household and email = v_email and status = 'pending';
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.household_invitations (household_id, email, role, token_hash, invited_by)
  values (p_household, v_email, case when v_kind = 'couple' then 'adult' else p_role end,
          encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_uid);
  perform public.write_audit(v_uid, 'invitation.created', 'household', p_household, p_household, jsonb_build_object('role', p_role));
  return v_token;
end;
$$;

-- What an invitee sees before answering (by token from a link, or their pending invitations).
create or replace function public.invitation_preview(p_token text)
returns table (invitation_id uuid, household_name text, household_kind text, invited_by_name text, role text,
               expires_at timestamptz, status text, email_matches boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, h.name, h.kind,
         (select m.display_name from public.household_members m where m.household_id = i.household_id and m.user_id = i.invited_by),
         i.role, i.expires_at, i.status, i.email = lower(coalesce(auth.email(), ''))
    from public.household_invitations i
    join public.households h on h.id = i.household_id
   where i.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
     and auth.uid() is not null;
$$;

create or replace function public.my_pending_invitations()
returns table (invitation_id uuid, household_name text, household_kind text, invited_by_name text, role text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, h.name, h.kind,
         (select m.display_name from public.household_members m where m.household_id = i.household_id and m.user_id = i.invited_by),
         i.role, i.expires_at
    from public.household_invitations i
    join public.households h on h.id = i.household_id
   where i.email = lower(coalesce(auth.email(), '')) and i.status = 'pending' and i.expires_at > now()
     and auth.uid() is not null;
$$;

-- Accept or decline. Identify the invitation by token (link) or id (in-app list); either way the
-- caller's verified email must equal the invited email — explicit consent from the invitee.
create or replace function public.respond_to_invitation(p_token text, p_invitation_id uuid, p_accept boolean, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.email(), ''));
  inv public.household_invitations%rowtype;
  v_kind text;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_token is not null and p_token <> '' then
    select * into inv from public.household_invitations
     where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  else
    select * into inv from public.household_invitations where id = p_invitation_id for update;
  end if;
  if not found then raise exception 'Invitation not found' using errcode = 'P0002'; end if;
  if inv.email <> v_email then
    raise exception 'This invitation was sent to a different email address. Sign in with that address to respond.' using errcode = '42501';
  end if;
  if inv.status <> 'pending' then raise exception 'This invitation has already been used or withdrawn' using errcode = '22023'; end if;
  if inv.expires_at <= now() then raise exception 'This invitation has expired. Ask for a new one.' using errcode = '22023'; end if;

  if not coalesce(p_accept, false) then
    update public.household_invitations set status = 'declined', responded_at = now() where id = inv.id;
    perform public.write_audit(inv.invited_by, 'invitation.declined', 'household', inv.household_id, inv.household_id, '{}'::jsonb);
    return inv.household_id;
  end if;

  if not public.household_has_member(inv.household_id, v_uid) then
    select h.kind into v_kind from public.households h where h.id = inv.household_id;
    if v_kind = 'couple' then
      if (select count(*) from public.household_members m where m.household_id = inv.household_id) >= 2 then
        raise exception 'This couple space already has two people' using errcode = '23514';
      end if;
      if exists (select 1 from public.household_members m join public.households h on h.id = m.household_id
                  where m.user_id = v_uid and h.kind = 'couple') then
        raise exception 'You already have a partner space. Leave it before joining another.' using errcode = '23505';
      end if;
    end if;
    insert into public.household_members (household_id, user_id, role, display_name)
    values (inv.household_id, v_uid, inv.role, coalesce(nullif(btrim(p_display_name), ''), split_part(v_email, '@', 1)));
    insert into public.sharing_settings (household_id, user_id) values (inv.household_id, v_uid);
  end if;
  update public.household_invitations set status = 'accepted', responded_at = now() where id = inv.id;
  perform public.write_audit(v_uid, 'household.joined', 'household', inv.household_id, inv.household_id, jsonb_build_object('role', inv.role));
  perform public.write_audit(inv.invited_by, 'invitation.accepted', 'household', inv.household_id, inv.household_id, '{}'::jsonb);
  return inv.household_id;
end;
$$;

create or replace function public.revoke_household_invitation(p_invitation_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_household uuid;
begin
  select household_id into v_household from public.household_invitations where id = p_invitation_id and status = 'pending';
  if v_household is null or public.household_role(v_household) is distinct from 'admin' then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  update public.household_invitations set status = 'revoked', responded_at = now() where id = p_invitation_id;
  perform public.write_audit(auth.uid(), 'invitation.revoked', 'household', v_household, v_household, '{}'::jsonb);
end;
$$;

-- Internal: remove one member, keep at least one admin, delete empty households.
create or replace function public.remove_household_member_internal(p_household uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.household_members where household_id = p_household and user_id = p_user;
  if not exists (select 1 from public.household_members where household_id = p_household) then
    delete from public.households where id = p_household;
    return;
  end if;
  if not exists (select 1 from public.household_members where household_id = p_household and role = 'admin') then
    update public.household_members set role = 'admin'
     where household_id = p_household
       and user_id = (select m.user_id from public.household_members m
                       where m.household_id = p_household
                       order by (m.role = 'adult') desc, m.joined_at limit 1);
  end if;
end;
$$;
revoke all on function public.remove_household_member_internal(uuid, uuid) from public, anon, authenticated;

create or replace function public.leave_household(p_household uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if not public.is_household_member(p_household) then raise exception 'Household not found' using errcode = 'P0002'; end if;
  perform public.write_audit(v_uid, 'household.left', 'household', p_household, p_household, '{}'::jsonb);
  perform public.remove_household_member_internal(p_household, v_uid);
end;
$$;

create or replace function public.remove_household_member(p_household uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.household_role(p_household) is distinct from 'admin' then
    raise exception 'Only a household admin can remove members' using errcode = '42501';
  end if;
  if p_user = auth.uid() then raise exception 'Use "Leave" to remove yourself' using errcode = '22023'; end if;
  if not public.household_has_member(p_household, p_user) then raise exception 'Member not found' using errcode = 'P0002'; end if;
  perform public.write_audit(p_user, 'household.removed', 'household', p_household, p_household, '{}'::jsonb);
  perform public.write_audit(auth.uid(), 'household.member_removed', 'household', p_household, p_household, '{}'::jsonb);
  perform public.remove_household_member_internal(p_household, p_user);
end;
$$;

create or replace function public.set_household_member_role(p_household uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.household_role(p_household) is distinct from 'admin' then
    raise exception 'Only a household admin can change roles' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'adult', 'read_only', 'dependent') then raise exception 'Unknown role' using errcode = '22023'; end if;
  if p_role <> 'admin' and p_user = auth.uid()
     and (select count(*) from public.household_members where household_id = p_household and role = 'admin') = 1 then
    raise exception 'A household needs at least one admin' using errcode = '22023';
  end if;
  update public.household_members set role = p_role where household_id = p_household and user_id = p_user;
  if not found then raise exception 'Member not found' using errcode = 'P0002'; end if;
  perform public.write_audit(p_user, 'household.role_changed', 'household', p_household, p_household, jsonb_build_object('role', p_role));
end;
$$;

-- Save (insert or update) a shared expense and replace its splits in one transaction.
-- SECURITY INVOKER: the RLS policies above decide whether the caller may write.
create or replace function public.save_shared_expense(payload jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid := nullif(payload ->> 'id', '')::uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if jsonb_typeof(payload -> 'splits') is distinct from 'array' or jsonb_array_length(payload -> 'splits') = 0 then
    raise exception 'At least one person must share the expense' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.shared_expenses (household_id, paid_by, description, amount, currency, expense_date, category_label,
                                        split_method, trip_id, transaction_id, note)
    values ((payload ->> 'household_id')::uuid, nullif(payload ->> 'paid_by', '')::uuid, payload ->> 'description',
            (payload ->> 'amount')::numeric(12, 2), coalesce(nullif(payload ->> 'currency', ''), 'SGD'),
            (payload ->> 'expense_date')::date, nullif(payload ->> 'category_label', ''), payload ->> 'split_method',
            nullif(payload ->> 'trip_id', '')::uuid, nullif(payload ->> 'transaction_id', '')::uuid, nullif(payload ->> 'note', ''))
    returning id into v_id;
  else
    update public.shared_expenses
       set paid_by = nullif(payload ->> 'paid_by', '')::uuid,
           description = payload ->> 'description',
           amount = (payload ->> 'amount')::numeric(12, 2),
           currency = coalesce(nullif(payload ->> 'currency', ''), 'SGD'),
           expense_date = (payload ->> 'expense_date')::date,
           category_label = nullif(payload ->> 'category_label', ''),
           split_method = payload ->> 'split_method',
           trip_id = nullif(payload ->> 'trip_id', '')::uuid,
           note = nullif(payload ->> 'note', '')
     where id = v_id;
    if not found then raise exception 'Shared expense not found' using errcode = 'P0002'; end if;
    delete from public.expense_splits where shared_expense_id = v_id;
  end if;
  insert into public.expense_splits (shared_expense_id, user_id, share, percent)
  select v_id, (s ->> 'user_id')::uuid, (s ->> 'share')::numeric(12, 2), nullif(s ->> 'percent', '')::numeric(5, 2)
    from jsonb_array_elements(payload -> 'splits') as s;
  return v_id;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'create_household(text, text, text)', 'create_household_invitation(uuid, text, text)', 'invitation_preview(text)',
    'my_pending_invitations()', 'respond_to_invitation(text, uuid, boolean, text)', 'revoke_household_invitation(uuid)',
    'leave_household(uuid)', 'remove_household_member(uuid, uuid)', 'set_household_member_role(uuid, uuid, text)',
    'save_shared_expense(jsonb)'
  ]
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- Audit changes to what a member shares.
create or replace function public.audit_sharing_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.write_audit(new.user_id, 'sharing.updated', 'household', new.household_id, new.household_id,
    jsonb_build_object('scope', new.share_scope, 'income', new.share_income, 'goals', new.share_goals, 'budget', new.share_budget));
  return new;
end;
$$;
create trigger sharing_settings_audit after update on public.sharing_settings
  for each row execute function public.audit_sharing_change();
