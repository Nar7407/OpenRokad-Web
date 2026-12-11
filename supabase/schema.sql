-- ============================================================================
-- KhataPanna / Open Rokad — Multi-User Shop Accounts & Live Billing Sync Schema
-- Run this once in your Supabase SQL Editor to enable:
--   1. Personal @gmail.com Google Sign-In (Supabase Auth)
--   2. Multi-User Shop Memberships with 4 Roles (OWNER, MANAGER, ACCOUNTANT, COUNTER_OPERATOR)
--   3. Unlimited 6-Character Owner Invite Codes + atomic redeem_invite_code() RPC
--   4. Live Multi-Device sync_events & shop_members Realtime Subscriptions + RLS
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. SHOPS
create table if not exists public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  gstin text not null default '',
  financial_year text not null default 'FY 2026-27',
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  owner_email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. SHOP MEMBERS (4 Roles + Live Granular Permissions)
create table if not exists public.shop_members (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  display_name text not null default '',
  role text not null check (role in ('OWNER', 'MANAGER', 'ACCOUNTANT', 'COUNTER_OPERATOR')),
  device_prefix text not null default 'C1-',
  permissions jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, email)
);

create index if not exists idx_shop_members_email on public.shop_members (lower(email));
create index if not exists idx_shop_members_shop on public.shop_members (shop_id);

-- 3. UNLIMITED OWNER INVITE CODES
create table if not exists public.invite_codes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  role text not null check (role in ('MANAGER', 'ACCOUNTANT', 'COUNTER_OPERATOR')),
  label text not null default '',
  single_use boolean not null default true,
  max_uses integer,
  used_count integer not null default 0,
  is_active boolean not null default true,
  created_by_email text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create index if not exists idx_invite_codes_shop on public.invite_codes (shop_id);
create index if not exists idx_invite_codes_code on public.invite_codes (code);

-- 4. EVENT-SOURCED MULTI-DEVICE SYNC EVENTS
create table if not exists public.sync_events (
  id text not null,
  shop_id uuid not null references public.shops(id) on delete cascade,
  entity_type text not null,
  entity_id text not null,
  updated_at bigint not null,
  device_id text not null,
  actor_email text not null default '',
  actor_role text not null default 'OWNER',
  is_deleted boolean not null default false,
  payload jsonb not null,
  primary key (shop_id, id)
);

create index if not exists idx_sync_events_shop_updated on public.sync_events (shop_id, updated_at asc);

-- Helper functions for RLS (SECURITY DEFINER avoids infinite recursion on shop_members)
create or replace function public.is_active_shop_member(p_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.shop_members m
    where m.shop_id = p_shop_id
      and m.is_active = true
      and (
        m.user_id = auth.uid()
        or lower(m.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
  );
$$;

create or replace function public.is_shop_owner(p_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.shop_members m
    where m.shop_id = p_shop_id
      and m.is_active = true
      and m.role = 'OWNER'
      and (
        m.user_id = auth.uid()
        or lower(m.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
  );
$$;

-- Enable Row Level Security
alter table public.shops enable row level security;
alter table public.shop_members enable row level security;
alter table public.invite_codes enable row level security;
alter table public.sync_events enable row level security;

-- SHOPS policies
create policy "Members can read their shop"
  on public.shops for select
  using (public.is_active_shop_member(id) or owner_user_id = auth.uid());

create policy "Authenticated users can create their own shop"
  on public.shops for insert
  with check (auth.uid() is not null and owner_user_id = auth.uid());

create policy "Owners can update their shop"
  on public.shops for update
  using (public.is_shop_owner(id));

-- SHOP_MEMBERS policies
create policy "Members can view shop team"
  on public.shop_members for select
  using (
    public.is_active_shop_member(shop_id)
    or user_id = auth.uid()
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

create policy "Shop owner can add self on shop creation or manage members"
  on public.shop_members for insert
  with check (
    public.is_shop_owner(shop_id)
    or (
      role = 'OWNER'
      and user_id = auth.uid()
      and exists (select 1 from public.shops s where s.id = shop_id and s.owner_user_id = auth.uid())
    )
  );

create policy "Only shop owner can update staff permissions or revoke access"
  on public.shop_members for update
  using (public.is_shop_owner(shop_id));

-- INVITE_CODES policies
create policy "Only shop owner can manage invite codes"
  on public.invite_codes for all
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));

-- SYNC_EVENTS policies
create policy "Active shop members can read shop sync events"
  on public.sync_events for select
  using (public.is_active_shop_member(shop_id));

create policy "Active shop members can push shop sync events"
  on public.sync_events for insert
  with check (public.is_active_shop_member(shop_id));

create policy "Active shop members can upsert newer sync events"
  on public.sync_events for update
  using (public.is_active_shop_member(shop_id));

-- ATOMIC INVITE CODE REDEMPTION RPC
create or replace function public.redeem_invite_code(
  p_code text,
  p_display_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_clean_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_invite public.invite_codes%rowtype;
  v_shop public.shops%rowtype;
  v_perms jsonb;
  v_prefix text;
  v_counter_num integer;
  v_member public.shop_members%rowtype;
begin
  if v_uid is null or v_email = '' then
    raise exception 'Please sign in with Google before redeeming an invite code.';
  end if;

  if length(v_clean_code) <> 6 then
    raise exception 'Invite code must be exactly 6 characters.';
  end if;

  select * into v_invite
  from public.invite_codes
  where code = v_clean_code
  for update;

  if not found or not v_invite.is_active then
    raise exception 'Invalid or revoked invite code.';
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'This invite code has expired.';
  end if;

  if v_invite.single_use and v_invite.used_count >= 1 then
    raise exception 'This single-use invite code has already been redeemed.';
  end if;

  if v_invite.max_uses is not null and v_invite.used_count >= v_invite.max_uses then
    raise exception 'This invite code has reached its usage limit.';
  end if;

  select * into v_shop from public.shops where id = v_invite.shop_id;
  if not found then
    raise exception 'Shop associated with this invite code no longer exists.';
  end if;

  -- Assign role default permissions
  if v_invite.role = 'MANAGER' then
    v_perms := jsonb_build_object(
      'canCreateBills', true,
      'canEditBills', true,
      'canDeleteBills', false,
      'canGiveDiscount', true,
      'canEditPurchaseRate', true,
      'canViewGST', false,
      'canViewProfit', false,
      'canViewRokad', true,
      'canManageStock', true,
      'canManageParties', true,
      'canViewStaff', true,
      'canManageStaff', false
    );
    v_prefix := 'MGR-';
  elsif v_invite.role = 'ACCOUNTANT' then
    v_perms := jsonb_build_object(
      'canCreateBills', true,
      'canEditBills', true,
      'canDeleteBills', false,
      'canGiveDiscount', true,
      'canEditPurchaseRate', true,
      'canViewGST', true,
      'canViewProfit', true,
      'canViewRokad', true,
      'canManageStock', true,
      'canManageParties', true,
      'canViewStaff', false,
      'canManageStaff', false
    );
    v_prefix := 'ACC-';
  else
    v_perms := jsonb_build_object(
      'canCreateBills', true,
      'canEditBills', false,
      'canDeleteBills', false,
      'canGiveDiscount', true,
      'canEditPurchaseRate', false,
      'canViewGST', false,
      'canViewProfit', false,
      'canViewRokad', true,
      'canManageStock', false,
      'canManageParties', false,
      'canViewStaff', false,
      'canManageStaff', false
    );
    select count(*) + 1 into v_counter_num
    from public.shop_members
    where shop_id = v_invite.shop_id and role = 'COUNTER_OPERATOR';
    v_prefix := 'C' || v_counter_num::text || '-';
  end if;

  insert into public.shop_members (
    shop_id, user_id, email, display_name, role, device_prefix, permissions, is_active
  )
  values (
    v_invite.shop_id,
    v_uid,
    v_email,
    coalesce(nullif(trim(p_display_name), ''), split_part(v_email, '@', 1)),
    v_invite.role,
    v_prefix,
    v_perms,
    true
  )
  on conflict (shop_id, email) do update set
    user_id = excluded.user_id,
    display_name = coalesce(nullif(excluded.display_name, ''), public.shop_members.display_name),
    role = excluded.role,
    permissions = excluded.permissions,
    is_active = true,
    updated_at = now()
  returning * into v_member;

  update public.invite_codes
  set
    used_count = used_count + 1,
    is_active = case when single_use then false else is_active end
  where id = v_invite.id;

  return jsonb_build_object(
    'member_id', v_member.id,
    'shop_id', v_shop.id,
    'shop_name', v_shop.name,
    'gstin', v_shop.gstin,
    'financial_year', v_shop.financial_year,
    'role', v_member.role,
    'device_prefix', v_member.device_prefix,
    'permissions', v_member.permissions,
    'is_active', v_member.is_active
  );
end;
$$;

grant execute on function public.redeem_invite_code(text, text) to authenticated;

-- Enable Supabase Realtime publications for live multi-device billing & live role updates
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sync_events'
  ) then
    alter publication supabase_realtime add table public.sync_events;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'shop_members'
  ) then
    alter publication supabase_realtime add table public.shop_members;
  end if;
end $$;
