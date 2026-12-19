-- ============================================================
-- Fajr Brews — Coffee Splitter: Supabase Schema
-- Run this in the Supabase SQL Editor (Project > SQL Editor)
-- ============================================================

-- ─── Extensions ─────────────────────────────────────────────
create extension if not exists "pgcrypto";

-- ─── Tables ──────────────────────────────────────────────────

-- User profiles (auto-created on signup via trigger)
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  full_name  text,
  created_at timestamptz default now()
);

-- Workspaces (groups)
create table if not exists public.workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       text unique not null,
  created_at timestamptz default now()
);

-- Workspace membership
create table if not exists public.workspace_members (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at   timestamptz default now(),
  unique (workspace_id, user_id)
);

-- Shared people directory (per workspace)
create table if not exists public.people (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name         text not null,
  phone        text,
  email        text,
  note         text,
  created_at   timestamptz default now(),
  updated_at   timestamptz default now()
);

-- Orders (per workspace; lots/fees/payments stored as JSONB)
create table if not exists public.orders (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references public.workspaces(id) on delete cascade,
  name                 text not null,
  order_date           date not null,
  payer_id             uuid references public.people(id) on delete set null,
  payer_bank           jsonb not null default '{}',
  reference_template   text not null default 'FAJR-{ORDER}-{NAME}',
  payer_note           text,
  goods_total_zar      numeric(14,4) not null default 0,
  lots                 jsonb not null default '[]',
  fees                 jsonb not null default '[]',
  payments             jsonb not null default '{}',
  is_archived          boolean not null default false,
  list_currency        text,
  owner_id             uuid references auth.users(id) on delete set null,
  created_by           uuid references auth.users(id) on delete set null,
  created_at           timestamptz default now(),
  updated_at           timestamptz default now()
);

-- App settings per user (theme, last export date, etc.)
create table if not exists public.user_settings (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid unique not null references auth.users(id) on delete cascade,
  theme            text not null default 'porcelain' check (theme in ('porcelain','obsidian','slate')),
  last_export_date timestamptz,
  updated_at       timestamptz default now()
);

-- ─── Updated-at Trigger ──────────────────────────────────────
create or replace function public.handle_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger people_updated_at
  before update on public.people
  for each row execute procedure public.handle_updated_at();

create trigger orders_updated_at
  before update on public.orders
  for each row execute procedure public.handle_updated_at();

create trigger settings_updated_at
  before update on public.user_settings
  for each row execute procedure public.handle_updated_at();

-- ─── Auto-create Profile on Signup ──────────────────────────
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ─── RLS: Enable ─────────────────────────────────────────────
alter table public.profiles          enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.people            enable row level security;
alter table public.orders            enable row level security;
alter table public.user_settings     enable row level security;

-- ─── Helper Function ─────────────────────────────────────────
create or replace function public.user_workspace_id()
returns uuid language sql stable security definer set search_path = public as $$
  select workspace_id
  from public.workspace_members
  where user_id = auth.uid()
  limit 1;
$$;

create or replace function public.is_workspace_member(ws_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = ws_id and user_id = auth.uid()
  );
$$;

-- ─── RLS Policies: profiles ──────────────────────────────────
create policy "Users can view own profile"
  on public.profiles for select
  using (id = auth.uid());

create policy "Users can update own profile"
  on public.profiles for update
  using (id = auth.uid());

-- Workspace members can look up other profiles by email (for admin invite)
create policy "Members can view profiles in same workspace"
  on public.profiles for select
  using (
    id in (
      select user_id from public.workspace_members
      where workspace_id = public.user_workspace_id()
    )
  );

-- ─── RLS Policies: workspaces ────────────────────────────────
create policy "Members can view their workspace"
  on public.workspaces for select
  using (public.is_workspace_member(id));

-- ─── RLS Policies: workspace_members ────────────────────────
create policy "Members can view membership list"
  on public.workspace_members for select
  using (workspace_id = public.user_workspace_id());

create policy "Admins can insert workspace members"
  on public.workspace_members for insert
  with check (
    workspace_id = public.user_workspace_id()
    and exists (
      select 1 from public.workspace_members
      where workspace_id = public.user_workspace_id()
      and user_id = auth.uid()
      and role in ('owner', 'admin')
    )
  );

create policy "Admins can delete workspace members"
  on public.workspace_members for delete
  using (
    workspace_id = public.user_workspace_id()
    and exists (
      select 1 from public.workspace_members
      where workspace_id = public.user_workspace_id()
      and user_id = auth.uid()
      and role in ('owner', 'admin')
    )
  );

-- ─── RLS Policies: people ────────────────────────────────────
create policy "Members can view people"
  on public.people for select
  using (public.is_workspace_member(workspace_id));

create policy "Members can insert people"
  on public.people for insert
  with check (public.is_workspace_member(workspace_id));

create policy "Members can update people"
  on public.people for update
  using (public.is_workspace_member(workspace_id));

create policy "Members can delete people"
  on public.people for delete
  using (public.is_workspace_member(workspace_id));

-- ─── RLS Policies: orders ────────────────────────────────────
create policy "Members can view orders"
  on public.orders for select
  using (public.is_workspace_member(workspace_id));

create policy "Members can insert orders"
  on public.orders for insert
  with check (public.is_workspace_member(workspace_id));

create policy "Members can update orders"
  on public.orders for update
  using (public.is_workspace_member(workspace_id));

create policy "Members can delete orders"
  on public.orders for delete
  using (public.is_workspace_member(workspace_id));

-- ─── RLS Policies: user_settings ─────────────────────────────
create policy "Users manage own settings"
  on public.user_settings for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ─── Realtime ────────────────────────────────────────────────
-- Enable realtime on the shared tables
-- (also enable in Dashboard > Database > Replication)
alter publication supabase_realtime add table public.people;
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.workspace_members;

-- ─── Seed: Fajr Brews Workspace ──────────────────────────────
-- Creates the workspace. Run ONCE.
insert into public.workspaces (id, name, slug)
values (
  'a1b2c3d4-0000-0000-0000-000000000001',
  'Fajr Brews',
  'fajr-brews'
) on conflict (slug) do nothing;

-- ─── Notes ───────────────────────────────────────────────────
-- After running this schema:
-- 1. Sign up in the app with your email/password.
-- 2. Get your user UUID from: Auth > Users in the Supabase dashboard.
-- 3. Run the INSERT below with your actual UUID to make yourself owner:
--
--   insert into public.workspace_members (workspace_id, user_id, role)
--   values ('a1b2c3d4-0000-0000-0000-000000000001', 'YOUR-USER-UUID-HERE', 'owner');
--
-- 4. Reload the app — you should now have full access.
-- 5. Add other members via the Settings > Members page in the app,
--    or repeat the INSERT above with their UUIDs and role = 'member'.

-- ============================================================
-- MIGRATION 001 — Theme Overhaul + Order PIN Access
-- Run this in Supabase SQL Editor AFTER the initial schema above.
-- Safe to run multiple times (uses IF NOT EXISTS / DO NOTHING).
-- ============================================================

-- ─── 1. Update user_settings theme constraint ─────────────────
ALTER TABLE public.user_settings
  DROP CONSTRAINT IF EXISTS user_settings_theme_check;

ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_theme_check
    CHECK (theme IN ('emerald', 'yinmn'));

ALTER TABLE public.user_settings
  ALTER COLUMN theme SET DEFAULT 'emerald';

-- Migrate any existing rows to new theme names
UPDATE public.user_settings SET theme = 'emerald'
  WHERE theme NOT IN ('emerald', 'yinmn');

-- ─── 2. Add theme_mode column to user_settings ────────────────
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS theme_mode text NOT NULL DEFAULT 'light';

ALTER TABLE public.user_settings
  DROP CONSTRAINT IF EXISTS user_settings_theme_mode_check;

ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_theme_mode_check
    CHECK (theme_mode IN ('light', 'dark', 'auto'));

-- ─── 3. Add PIN columns to orders ────────────────────────────
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS pin_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pin_hash text;

-- ─── 4. Create order_participants table ──────────────────────
CREATE TABLE IF NOT EXISTS public.order_participants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id   uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  added_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_id, user_id)
);

ALTER TABLE public.order_participants ENABLE ROW LEVEL SECURITY;

-- Participants can see their own rows
DROP POLICY IF EXISTS "op_select" ON public.order_participants;
CREATE POLICY "op_select" ON public.order_participants
  FOR SELECT USING (auth.uid() = user_id);

-- Existing participants can add others (within same workspace)
DROP POLICY IF EXISTS "op_insert" ON public.order_participants;
CREATE POLICY "op_insert" ON public.order_participants
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.order_participants op2
      WHERE op2.order_id = order_participants.order_id
        AND op2.user_id = auth.uid()
    )
  );

-- Only the user themselves can be removed
DROP POLICY IF EXISTS "op_delete" ON public.order_participants;
CREATE POLICY "op_delete" ON public.order_participants
  FOR DELETE USING (auth.uid() = user_id);

-- ─── 5. Auto-add creator as participant on INSERT ─────────────
CREATE OR REPLACE FUNCTION public._add_order_creator_participant()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.order_participants (order_id, user_id)
  VALUES (NEW.id, auth.uid())
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_creator_participant ON public.orders;
CREATE TRIGGER trg_order_creator_participant
  AFTER INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public._add_order_creator_participant();

-- ─── 6. Backfill: add current workspace members as participants
--        for all existing orders (run once; safe if re-run)
INSERT INTO public.order_participants (order_id, user_id)
SELECT o.id, wm.user_id
FROM public.orders o
JOIN public.workspace_members wm ON wm.workspace_id = o.workspace_id
ON CONFLICT DO NOTHING;

-- ─── 7. RPC: set_order_pin ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_order_pin(p_order_id uuid, p_pin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.order_participants
    WHERE order_id = p_order_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;
  UPDATE public.orders SET
    pin_required = true,
    pin_hash = crypt(p_pin, gen_salt('bf'))
  WHERE id = p_order_id;
END;
$$;

-- ─── 8. RPC: clear_order_pin ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.clear_order_pin(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.order_participants
    WHERE order_id = p_order_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;
  UPDATE public.orders SET
    pin_required = false,
    pin_hash = NULL
  WHERE id = p_order_id;
END;
$$;

-- ─── 9. RPC: verify_order_pin ────────────────────────────────
CREATE OR REPLACE FUNCTION public.verify_order_pin(p_order_id uuid, p_pin text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_hash    text;
  v_req     boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.order_participants
    WHERE order_id = p_order_id AND user_id = auth.uid()
  ) THEN
    RETURN false;
  END IF;
  SELECT pin_hash, pin_required INTO v_hash, v_req
  FROM public.orders WHERE id = p_order_id;
  IF NOT v_req OR v_hash IS NULL THEN RETURN true; END IF;
  RETURN v_hash = crypt(p_pin, v_hash);
END;
$$;

-- ─── 10. RPC: add_order_participant ──────────────────────────
CREATE OR REPLACE FUNCTION public.add_order_participant(p_order_id uuid, p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.order_participants
    WHERE order_id = p_order_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;
  INSERT INTO public.order_participants (order_id, user_id)
  VALUES (p_order_id, p_user_id)
  ON CONFLICT DO NOTHING;
END;
$$;

-- ============================================================
-- MIGRATION 002 — Derived Order Protection
-- ============================================================

CREATE OR REPLACE FUNCTION public.normalize_email(p_email text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(lower(btrim(coalesce(p_email, ''))), '');
$$;

CREATE OR REPLACE FUNCTION public.can_access_order(
  p_workspace_id uuid,
  p_order_id uuid,
  p_pin_required boolean
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    public.is_workspace_member(p_workspace_id)
    AND (
      NOT coalesce(p_pin_required, false)
      OR EXISTS (
        SELECT 1
        FROM public.order_participants
        WHERE order_id = p_order_id
          AND user_id = auth.uid()
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.sync_order_participants(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.orders
    WHERE id = p_order_id
  ) THEN
    RETURN;
  END IF;

  DELETE FROM public.order_participants op
  WHERE op.order_id = p_order_id
    AND NOT EXISTS (
      WITH order_row AS (
        SELECT id, workspace_id, payer_id, lots
        FROM public.orders
        WHERE id = p_order_id
      ),
      participant_people AS (
        SELECT DISTINCT participant_ids.person_id
        FROM (
          SELECT payer_id AS person_id
          FROM order_row
          WHERE payer_id IS NOT NULL

          UNION ALL

          SELECT NULLIF(share->>'personId', '')::uuid AS person_id
          FROM order_row o
          CROSS JOIN LATERAL jsonb_array_elements(o.lots) lot
          CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
          WHERE coalesce((share->>'shareGrams')::integer, 0) > 0
            AND NULLIF(share->>'personId', '') IS NOT NULL
        ) participant_ids
        WHERE participant_ids.person_id IS NOT NULL
      ),
      participant_users AS (
        SELECT DISTINCT o.id AS order_id, wm.user_id
        FROM order_row o
        JOIN participant_people pp ON true
        JOIN public.people p
          ON p.id = pp.person_id
         AND p.workspace_id = o.workspace_id
        JOIN public.workspace_members wm
          ON wm.workspace_id = o.workspace_id
        JOIN public.profiles pr
          ON pr.id = wm.user_id
        WHERE public.normalize_email(p.email) IS NOT NULL
          AND public.normalize_email(p.email) = public.normalize_email(pr.email)
      )
      SELECT 1
      FROM participant_users pu
      WHERE pu.order_id = op.order_id
        AND pu.user_id = op.user_id
    );

  INSERT INTO public.order_participants (order_id, user_id)
  WITH order_row AS (
    SELECT id, workspace_id, payer_id, lots
    FROM public.orders
    WHERE id = p_order_id
  ),
  participant_people AS (
    SELECT DISTINCT participant_ids.person_id
    FROM (
      SELECT payer_id AS person_id
      FROM order_row
      WHERE payer_id IS NOT NULL

      UNION ALL

      SELECT NULLIF(share->>'personId', '')::uuid AS person_id
      FROM order_row o
      CROSS JOIN LATERAL jsonb_array_elements(o.lots) lot
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
      WHERE coalesce((share->>'shareGrams')::integer, 0) > 0
        AND NULLIF(share->>'personId', '') IS NOT NULL
    ) participant_ids
    WHERE participant_ids.person_id IS NOT NULL
  ),
  participant_users AS (
    SELECT DISTINCT o.id AS order_id, wm.user_id
    FROM order_row o
    JOIN participant_people pp ON true
    JOIN public.people p
      ON p.id = pp.person_id
     AND p.workspace_id = o.workspace_id
    JOIN public.workspace_members wm
      ON wm.workspace_id = o.workspace_id
    JOIN public.profiles pr
      ON pr.id = wm.user_id
    WHERE public.normalize_email(p.email) IS NOT NULL
      AND public.normalize_email(p.email) = public.normalize_email(pr.email)
  )
  SELECT pu.order_id, pu.user_id
  FROM participant_users pu
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_workspace_order_participants(p_workspace_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order_id uuid;
BEGIN
  FOR v_order_id IN
    SELECT id
    FROM public.orders
    WHERE workspace_id = p_workspace_id
  LOOP
    PERFORM public.sync_order_participants(v_order_id);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public._sync_order_participants_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.sync_order_participants(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_participants ON public.orders;
CREATE TRIGGER trg_sync_order_participants
  AFTER INSERT OR UPDATE OF lots, payer_id, workspace_id
  ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public._sync_order_participants_trigger();

CREATE OR REPLACE FUNCTION public._sync_order_participants_from_person()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order_id uuid;
BEGIN
  FOR v_order_id IN
    SELECT o.id
    FROM public.orders o
    WHERE o.workspace_id = NEW.workspace_id
      AND (
        o.payer_id = NEW.id
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(o.lots) lot
          CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
          WHERE share->>'personId' = NEW.id::text
        )
      )
  LOOP
    PERFORM public.sync_order_participants(v_order_id);
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_participants_from_person ON public.people;
CREATE TRIGGER trg_sync_order_participants_from_person
  AFTER UPDATE OF email
  ON public.people
  FOR EACH ROW
  WHEN (OLD.email IS DISTINCT FROM NEW.email)
  EXECUTE FUNCTION public._sync_order_participants_from_person();

CREATE OR REPLACE FUNCTION public._sync_order_participants_from_membership()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.sync_workspace_order_participants(coalesce(NEW.workspace_id, OLD.workspace_id));
  RETURN coalesce(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_participants_from_membership ON public.workspace_members;
CREATE TRIGGER trg_sync_order_participants_from_membership
  AFTER INSERT OR DELETE
  ON public.workspace_members
  FOR EACH ROW
  EXECUTE FUNCTION public._sync_order_participants_from_membership();

DROP POLICY IF EXISTS "op_insert" ON public.order_participants;
DROP POLICY IF EXISTS "op_delete" ON public.order_participants;

DROP POLICY IF EXISTS "Members can view orders" ON public.orders;
DROP POLICY IF EXISTS "Members can update orders" ON public.orders;
DROP POLICY IF EXISTS "Members can delete orders" ON public.orders;

CREATE POLICY "Members can view orders"
  ON public.orders FOR SELECT
  USING (public.can_access_order(workspace_id, id, pin_required));

CREATE POLICY "Members can update orders"
  ON public.orders FOR UPDATE
  USING (public.can_access_order(workspace_id, id, pin_required))
  WITH CHECK (public.is_workspace_member(workspace_id));

CREATE POLICY "Members can delete orders"
  ON public.orders FOR DELETE
  USING (public.can_access_order(workspace_id, id, pin_required));

DROP FUNCTION IF EXISTS public.add_order_participant(uuid, uuid);

DO $$
DECLARE
  v_order_id uuid;
BEGIN
  FOR v_order_id IN
    SELECT id
    FROM public.orders
  LOOP
    PERFORM public.sync_order_participants(v_order_id);
  END LOOP;
END;
$$;

-- Final privacy model: owner/admin raw orders, participant scoped projection.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

UPDATE public.orders
SET owner_id = created_by
WHERE owner_id IS NULL
  AND created_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.is_order_full_viewer(
  p_workspace_id uuid,
  p_owner_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_owner_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = p_workspace_id
        AND wm.user_id = auth.uid()
        AND wm.role IN ('owner', 'admin')
    );
$$;

CREATE OR REPLACE FUNCTION public.order_participant_people_for_order(
  p_payer_id uuid,
  p_lots jsonb,
  p_fees jsonb,
  p_payments jsonb
)
RETURNS TABLE (person_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT person_id FROM public.order_participant_people(p_payer_id, p_lots)
  UNION
  SELECT NULLIF(fee->>'personId', '')::uuid AS person_id
  FROM jsonb_array_elements(coalesce(p_fees, '[]'::jsonb)) fee
  WHERE fee->>'allocationType' IN ('specific_person')
    AND coalesce((fee->>'amountZar')::numeric, 0) > 0
    AND NULLIF(fee->>'personId', '') IS NOT NULL
  UNION
  SELECT key::uuid AS person_id
  FROM jsonb_each(coalesce(p_payments, '{}'::jsonb))
  WHERE value->>'status' IN ('paid', 'partial');
$$;

CREATE OR REPLACE FUNCTION public.get_my_participant_orders()
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  name text,
  order_date date,
  roaster_id uuid,
  roaster_snapshot jsonb,
  payer_id uuid,
  payer_bank jsonb,
  reference_template text,
  payer_note text,
  goods_total_zar numeric,
  lots jsonb,
  fees jsonb,
  payments jsonb,
  is_archived boolean,
  owner_id uuid,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz,
  list_currency text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH linked_person AS (
    SELECT p.id AS person_id
    FROM public.people p
    WHERE p.linked_user_id = auth.uid()
    LIMIT 1
  ),
  participant_orders AS (
    SELECT o.*, lp.person_id AS me_id
    FROM public.orders o
    JOIN public.order_participants op
      ON op.order_id = o.id
     AND op.user_id = auth.uid()
    CROSS JOIN linked_person lp
    WHERE NOT public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by))
  )
  SELECT
    po.id,
    po.workspace_id,
    po.name,
    po.order_date,
    po.roaster_id,
    po.roaster_snapshot,
    CASE WHEN po.payer_id = po.me_id THEN po.payer_id ELSE NULL END AS payer_id,
    po.payer_bank,
    po.reference_template,
    po.payer_note,
    coalesce((
      SELECT sum(coalesce((lot->>'foreignPricePerBag')::numeric, 0) * coalesce((
        SELECT sum(coalesce((buyer->>'grams')::numeric, 0)) / nullif(coalesce((lot->>'gramsPerBag')::numeric, 1), 0)
        FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = po.me_id::text
      ), 0))
      FROM jsonb_array_elements(po.lots) lot
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = po.me_id::text
      ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = po.me_id::text
      )
    ), po.goods_total_zar) AS goods_total_zar,
    coalesce((
      SELECT jsonb_agg(
        jsonb_set(
          jsonb_set(
            lot,
            '{shares}',
            coalesce((
              SELECT jsonb_agg(share)
              FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
              WHERE share->>'personId' = po.me_id::text
            ), '[]'::jsonb)
          ),
          '{bags}',
          coalesce((
            SELECT jsonb_agg(
              jsonb_set(
                bag,
                '{buyers}',
                coalesce((
                  SELECT jsonb_agg(buyer)
                  FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
                  WHERE buyer->>'personId' = po.me_id::text
                ), '[]'::jsonb)
              )
            )
            FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
            WHERE EXISTS (
              SELECT 1
              FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
              WHERE buyer->>'personId' = po.me_id::text
            )
          ), '[]'::jsonb)
        )
      )
      FROM jsonb_array_elements(po.lots) lot
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = po.me_id::text
      )
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = po.me_id::text
      )
    ), '[]'::jsonb) AS lots,
    coalesce((
      SELECT jsonb_agg(fee)
      FROM jsonb_array_elements(po.fees) fee
      WHERE fee->>'allocationType' IN ('equal_per_person', 'proportional_by_value', 'fixed_shared', 'value_based')
         OR (fee->>'allocationType' = 'specific_person' AND fee->>'personId' = po.me_id::text)
    ), '[]'::jsonb) AS fees,
    CASE
      WHEN po.payments ? po.me_id::text THEN jsonb_build_object(po.me_id::text, po.payments -> po.me_id::text)
      ELSE '{}'::jsonb
    END AS payments,
    po.is_archived,
    NULL::uuid AS owner_id,
    NULL::uuid AS created_by,
    po.created_at,
    po.updated_at,
    po.list_currency
  FROM participant_orders po;
$$;

CREATE OR REPLACE FUNCTION public.sync_order_participants(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id) THEN
    RETURN;
  END IF;

  DELETE FROM public.order_participants op
  WHERE op.order_id = p_order_id
    AND NOT EXISTS (
      WITH order_row AS (
        SELECT id, workspace_id, payer_id, lots, fees, payments
        FROM public.orders
        WHERE id = p_order_id
      ),
      participant_users AS (
        SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
        FROM order_row o
        JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) pp ON true
        JOIN public.people p
          ON p.id = pp.person_id
         AND p.workspace_id = o.workspace_id
        WHERE p.linked_user_id IS NOT NULL
      )
      SELECT 1
      FROM participant_users pu
      WHERE pu.order_id = op.order_id
        AND pu.user_id = op.user_id
    );

  INSERT INTO public.order_participants (order_id, user_id)
  WITH order_row AS (
    SELECT id, workspace_id, payer_id, lots, fees, payments
    FROM public.orders
    WHERE id = p_order_id
  ),
  participant_users AS (
    SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
    FROM order_row o
    JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) pp ON true
    JOIN public.people p
      ON p.id = pp.person_id
     AND p.workspace_id = o.workspace_id
    WHERE p.linked_user_id IS NOT NULL
  )
  SELECT pu.order_id, pu.user_id
  FROM participant_users pu
  ON CONFLICT DO NOTHING;
END;
$$;

DROP POLICY IF EXISTS "Members can view orders" ON public.orders;
DROP POLICY IF EXISTS "Members can update orders" ON public.orders;
DROP POLICY IF EXISTS "Members can delete orders" ON public.orders;

CREATE POLICY "Members can view orders"
  ON public.orders FOR SELECT
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

CREATE POLICY "Members can update orders"
  ON public.orders FOR UPDATE
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)))
  WITH CHECK (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

CREATE POLICY "Members can delete orders"
  ON public.orders FOR DELETE
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

UPDATE public.orders
SET owner_id = created_by
WHERE owner_id IS NULL
  AND created_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.is_order_full_viewer(
  p_workspace_id uuid,
  p_owner_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_owner_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = p_workspace_id
        AND wm.user_id = auth.uid()
        AND wm.role IN ('owner', 'admin')
    );
$$;

CREATE OR REPLACE FUNCTION public.order_participant_people_for_order(
  p_payer_id uuid,
  p_lots jsonb,
  p_fees jsonb,
  p_payments jsonb
)
RETURNS TABLE (person_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT person_id FROM public.order_participant_people(p_payer_id, p_lots)

  UNION

  SELECT NULLIF(fee->>'personId', '')::uuid AS person_id
  FROM jsonb_array_elements(coalesce(p_fees, '[]'::jsonb)) fee
  WHERE fee->>'allocationType' IN ('specific_person')
    AND coalesce((fee->>'amountZar')::numeric, 0) > 0
    AND NULLIF(fee->>'personId', '') IS NOT NULL

  UNION

  SELECT key::uuid AS person_id
  FROM jsonb_each(coalesce(p_payments, '{}'::jsonb))
  WHERE value->>'status' IN ('paid', 'partial');
$$;

CREATE OR REPLACE FUNCTION public.can_access_order(
  p_workspace_id uuid,
  p_order_id uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = p_order_id
        AND o.workspace_id = p_workspace_id
        AND public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by))
    )
    OR EXISTS (
      SELECT 1
      FROM public.order_participants op
      WHERE op.order_id = p_order_id
        AND op.user_id = auth.uid()
    );
$$;

CREATE OR REPLACE FUNCTION public.sync_order_participants(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.orders
    WHERE id = p_order_id
  ) THEN
    RETURN;
  END IF;

  DELETE FROM public.order_participants op
  WHERE op.order_id = p_order_id
    AND NOT EXISTS (
      WITH order_row AS (
        SELECT id, workspace_id, payer_id, lots, fees, payments
        FROM public.orders
        WHERE id = p_order_id
      ),
      participant_users AS (
        SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
        FROM order_row o
        JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) pp ON true
        JOIN public.people p
          ON p.id = pp.person_id
         AND p.workspace_id = o.workspace_id
        WHERE p.linked_user_id IS NOT NULL
      )
      SELECT 1
      FROM participant_users pu
      WHERE pu.order_id = op.order_id
        AND pu.user_id = op.user_id
    );

  INSERT INTO public.order_participants (order_id, user_id)
  WITH order_row AS (
    SELECT id, workspace_id, payer_id, lots, fees, payments
    FROM public.orders
    WHERE id = p_order_id
  ),
  participant_users AS (
    SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
    FROM order_row o
    JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) pp ON true
    JOIN public.people p
      ON p.id = pp.person_id
     AND p.workspace_id = o.workspace_id
    WHERE p.linked_user_id IS NOT NULL
  )
  SELECT pu.order_id, pu.user_id
  FROM participant_users pu
  ON CONFLICT DO NOTHING;
END;
$$;

DROP FUNCTION IF EXISTS public.get_my_participant_orders();
CREATE OR REPLACE FUNCTION public.get_my_participant_orders()
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  name text,
  order_date date,
  roaster_id uuid,
  roaster_snapshot jsonb,
  payer_id uuid,
  payer_bank jsonb,
  reference_template text,
  payer_note text,
  goods_total_zar numeric,
  lots jsonb,
  fees jsonb,
  payments jsonb,
  is_archived boolean,
  owner_id uuid,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH linked_person AS (
    SELECT p.id AS person_id
    FROM public.people p
    WHERE p.linked_user_id = auth.uid()
    LIMIT 1
  )
  SELECT
    o.id,
    o.workspace_id,
    o.name,
    o.order_date,
    o.roaster_id,
    o.roaster_snapshot,
    CASE WHEN o.payer_id = lp.person_id THEN o.payer_id ELSE NULL END AS payer_id,
    o.payer_bank,
    o.reference_template,
    o.payer_note,
    o.goods_total_zar,
    coalesce((
      SELECT jsonb_agg(
        jsonb_set(
          jsonb_set(
            lot,
            '{shares}',
            coalesce((
              SELECT jsonb_agg(share)
              FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
              WHERE share->>'personId' = lp.person_id::text
            ), '[]'::jsonb)
          ),
          '{bags}',
          coalesce((
            SELECT jsonb_agg(bag)
            FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
            WHERE EXISTS (
              SELECT 1
              FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
              WHERE buyer->>'personId' = lp.person_id::text
            )
          ), '[]'::jsonb)
        )
      )
      FROM jsonb_array_elements(o.lots) lot
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = lp.person_id::text
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer ON true
        WHERE buyer->>'personId' = lp.person_id::text
      )
    ), '[]'::jsonb) AS lots,
    coalesce((
      SELECT jsonb_agg(fee)
      FROM jsonb_array_elements(o.fees) fee
      WHERE fee->>'allocationType' IN ('equal_per_person', 'proportional_by_value', 'fixed_shared', 'value_based')
        OR (fee->>'allocationType' = 'specific_person' AND fee->>'personId' = lp.person_id::text)
    ), '[]'::jsonb) AS fees,
    CASE
      WHEN o.payments ? lp.person_id::text THEN jsonb_build_object(lp.person_id::text, o.payments -> lp.person_id::text)
      ELSE '{}'::jsonb
    END AS payments,
    o.is_archived,
    NULL::uuid AS owner_id,
    NULL::uuid AS created_by,
    o.created_at,
    o.updated_at
  FROM public.orders o
  JOIN public.order_participants op
    ON op.order_id = o.id
   AND op.user_id = auth.uid()
  CROSS JOIN linked_person lp
  WHERE NOT public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by));
$$;

DROP POLICY IF EXISTS "Members can view orders" ON public.orders;
DROP POLICY IF EXISTS "Members can update orders" ON public.orders;
DROP POLICY IF EXISTS "Members can delete orders" ON public.orders;

CREATE POLICY "Members can view orders"
  ON public.orders FOR SELECT
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

CREATE POLICY "Members can update orders"
  ON public.orders FOR UPDATE
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)))
  WITH CHECK (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

CREATE POLICY "Members can delete orders"
  ON public.orders FOR DELETE
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

-- ============================================================
-- FEATURE PATCH - Roasters + Order Roaster Snapshots
-- Kept here for fresh installs. Existing live projects should
-- also run supabase/migrations/20260330_roaster_support.sql.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.roasters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  logo_path text,
  logo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.roasters ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS roasters_updated_at ON public.roasters;
CREATE TRIGGER roasters_updated_at
  BEFORE UPDATE ON public.roasters
  FOR EACH ROW EXECUTE PROCEDURE public.handle_updated_at();

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS roaster_id uuid REFERENCES public.roasters(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS roaster_snapshot jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS roasters_workspace_normalized_name_key
  ON public.roasters (
    workspace_id,
    lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))
  );

DROP POLICY IF EXISTS "Members can view roasters" ON public.roasters;
CREATE POLICY "Members can view roasters"
  ON public.roasters FOR SELECT
  USING (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Members can insert roasters" ON public.roasters;
CREATE POLICY "Members can insert roasters"
  ON public.roasters FOR INSERT
  WITH CHECK (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Members can update roasters" ON public.roasters;
CREATE POLICY "Members can update roasters"
  ON public.roasters FOR UPDATE
  USING (public.is_workspace_member(workspace_id))
  WITH CHECK (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "Members can delete roasters" ON public.roasters;
CREATE POLICY "Members can delete roasters"
  ON public.roasters FOR DELETE
  USING (public.is_workspace_member(workspace_id));

ALTER PUBLICATION supabase_realtime ADD TABLE public.roasters;

INSERT INTO storage.buckets (id, name, public)
VALUES ('roaster-logos', 'roaster-logos', true)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "Authenticated users can upload roaster logos" ON storage.objects;
CREATE POLICY "Authenticated users can upload roaster logos"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'roaster-logos'
    AND public.user_workspace_id() IS NOT NULL
  );

DROP POLICY IF EXISTS "Authenticated users can update roaster logos" ON storage.objects;
CREATE POLICY "Authenticated users can update roaster logos"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'roaster-logos'
    AND public.user_workspace_id() IS NOT NULL
  )
  WITH CHECK (
    bucket_id = 'roaster-logos'
    AND public.user_workspace_id() IS NOT NULL
  );

DROP POLICY IF EXISTS "Authenticated users can delete roaster logos" ON storage.objects;
CREATE POLICY "Authenticated users can delete roaster logos"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'roaster-logos'
    AND public.user_workspace_id() IS NOT NULL
  );

-- ============================================================
-- FEATURE PATCH - Persistent Person Linking + Historical Access
-- ============================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone text;

ALTER TABLE public.people
  ADD COLUMN IF NOT EXISTS linked_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_at timestamptz,
  ADD COLUMN IF NOT EXISTS link_source text;

ALTER TABLE public.people
  DROP CONSTRAINT IF EXISTS people_link_source_check;

ALTER TABLE public.people
  ADD CONSTRAINT people_link_source_check
    CHECK (link_source IS NULL OR link_source IN ('email', 'phone', 'name', 'manual'));

CREATE UNIQUE INDEX IF NOT EXISTS people_linked_user_id_key
  ON public.people (linked_user_id)
  WHERE linked_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.normalize_phone(p_phone text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_digits text;
BEGIN
  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');

  IF v_digits = '' THEN
    RETURN NULL;
  END IF;

  IF left(v_digits, 2) = '00' THEN
    v_digits := substring(v_digits from 3);
  END IF;

  IF left(v_digits, 1) = '0' AND char_length(v_digits) = 10 THEN
    RETURN '+27' || substring(v_digits from 2);
  END IF;

  IF left(v_digits, 2) = '27' AND char_length(v_digits) = 11 THEN
    RETURN '+' || v_digits;
  END IF;

  IF char_length(v_digits) BETWEEN 9 AND 15 THEN
    RETURN '+' || v_digits;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_full_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT NULLIF(regexp_replace(lower(btrim(coalesce(p_name, ''))), '\s+', ' ', 'g'), '');
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, phone)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    nullif(btrim(coalesce(new.raw_user_meta_data->>'phone', '')), '')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = excluded.full_name,
        phone = excluded.phone;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.get_my_person_link_candidates()
RETURNS TABLE (
  person_id uuid,
  workspace_id uuid,
  name text,
  email text,
  phone text,
  match_reason text,
  match_rank integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT
      auth.uid() AS user_id,
      public.normalize_email(pr.email) AS normalized_email,
      public.normalize_phone(pr.phone) AS normalized_phone,
      public.normalize_full_name(pr.full_name) AS normalized_name
    FROM public.profiles pr
    WHERE pr.id = auth.uid()
  ),
  eligible_people AS (
    SELECT
      p.id,
      p.workspace_id,
      p.name,
      p.email,
      p.phone,
      public.normalize_email(p.email) AS normalized_email,
      public.normalize_phone(p.phone) AS normalized_phone,
      public.normalize_full_name(p.name) AS normalized_name
    FROM public.people p
    WHERE p.linked_user_id IS NULL OR p.linked_user_id = auth.uid()
  ),
  email_matches AS (
    SELECT
      ep.id AS person_id,
      ep.workspace_id,
      ep.name,
      ep.email,
      ep.phone,
      'email'::text AS match_reason,
      1 AS match_rank
    FROM eligible_people ep
    CROSS JOIN me
    WHERE me.normalized_email IS NOT NULL
      AND ep.normalized_email IS NOT NULL
      AND ep.normalized_email = me.normalized_email
  ),
  phone_matches AS (
    SELECT
      ep.id AS person_id,
      ep.workspace_id,
      ep.name,
      ep.email,
      ep.phone,
      'phone'::text AS match_reason,
      2 AS match_rank
    FROM eligible_people ep
    CROSS JOIN me
    WHERE me.normalized_phone IS NOT NULL
      AND ep.normalized_phone IS NOT NULL
      AND ep.normalized_phone = me.normalized_phone
      AND NOT EXISTS (
        SELECT 1
        FROM email_matches em
        WHERE em.person_id = ep.id
      )
  ),
  name_matches AS (
    SELECT
      ep.id AS person_id,
      ep.workspace_id,
      ep.name,
      ep.email,
      ep.phone,
      'name'::text AS match_reason,
      3 AS match_rank
    FROM eligible_people ep
    CROSS JOIN me
    WHERE me.normalized_name IS NOT NULL
      AND ep.normalized_name = me.normalized_name
      AND ep.normalized_email IS NULL
      AND ep.normalized_phone IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM email_matches
      )
      AND NOT EXISTS (
        SELECT 1
        FROM phone_matches
      )
      AND NOT EXISTS (
        SELECT 1
        FROM eligible_people dup
        WHERE dup.id <> ep.id
          AND dup.workspace_id = ep.workspace_id
          AND dup.normalized_name = ep.normalized_name
      )
  )
  SELECT * FROM email_matches
  UNION ALL
  SELECT * FROM phone_matches
  UNION ALL
  SELECT * FROM name_matches;
$$;

CREATE OR REPLACE FUNCTION public.sync_linked_person_orders(p_person_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order_id uuid;
BEGIN
  FOR v_order_id IN
    SELECT o.id
    FROM public.orders o
    WHERE o.payer_id = p_person_id
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(o.lots, '[]'::jsonb)) lot
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE coalesce((share->>'shareGrams')::integer, 0) > 0
          AND share->>'personId' = p_person_id::text
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(o.lots, '[]'::jsonb)) lot
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'bagAllocations', '[]'::jsonb)) allocation
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(allocation->'participants', '[]'::jsonb)) participant
        WHERE coalesce((participant->>'shareGrams')::integer, 0) > 0
          AND participant->>'personId' = p_person_id::text
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(o.lots, '[]'::jsonb)) lot
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE coalesce((buyer->>'grams')::integer, 0) > 0
          AND buyer->>'personId' = p_person_id::text
      )
  LOOP
    PERFORM public.sync_order_participants(v_order_id);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_my_person_link()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_existing record;
  v_best_rank integer;
  v_candidate_count integer;
  v_candidate record;
  v_candidates jsonb := '[]'::jsonb;
BEGIN
  SELECT
    p.id,
    p.name,
    p.email,
    p.phone,
    coalesce(p.link_source, 'manual') AS match_reason
  INTO v_existing
  FROM public.people p
  WHERE p.linked_user_id = auth.uid()
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'linked',
      'linkedPersonId', v_existing.id,
      'matchedBy', v_existing.match_reason,
      'person', jsonb_build_object(
        'personId', v_existing.id,
        'name', v_existing.name,
        'email', v_existing.email,
        'phone', v_existing.phone,
        'matchReason', v_existing.match_reason
      ),
      'candidates', '[]'::jsonb
    );
  END IF;

  SELECT min(match_rank) INTO v_best_rank
  FROM public.get_my_person_link_candidates();

  IF v_best_rank IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'none',
      'linkedPersonId', NULL,
      'matchedBy', NULL,
      'person', NULL,
      'candidates', '[]'::jsonb
    );
  END IF;

  SELECT
    count(*),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'personId', person_id,
          'workspaceId', workspace_id,
          'name', name,
          'email', email,
          'phone', phone,
          'matchReason', match_reason
        )
        ORDER BY name, person_id
      ),
      '[]'::jsonb
    )
  INTO v_candidate_count, v_candidates
  FROM public.get_my_person_link_candidates()
  WHERE match_rank = v_best_rank;

  IF v_candidate_count = 1 AND v_best_rank IN (1, 2) THEN
    SELECT *
    INTO v_candidate
    FROM public.get_my_person_link_candidates()
    WHERE match_rank = v_best_rank
    LIMIT 1;

    UPDATE public.people
    SET linked_user_id = auth.uid(),
        linked_at = now(),
        link_source = v_candidate.match_reason
    WHERE id = v_candidate.person_id
      AND (linked_user_id IS NULL OR linked_user_id = auth.uid());

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'status', 'ambiguous',
        'linkedPersonId', NULL,
        'matchedBy', NULL,
        'person', NULL,
        'candidates', v_candidates
      );
    END IF;

    PERFORM public.sync_linked_person_orders(v_candidate.person_id);

    RETURN jsonb_build_object(
      'status', 'auto-linked',
      'linkedPersonId', v_candidate.person_id,
      'matchedBy', v_candidate.match_reason,
      'person', jsonb_build_object(
        'personId', v_candidate.person_id,
        'workspaceId', v_candidate.workspace_id,
        'name', v_candidate.name,
        'email', v_candidate.email,
        'phone', v_candidate.phone,
        'matchReason', v_candidate.match_reason
      ),
      'candidates', '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_candidate_count = 1 THEN 'needs-confirmation' ELSE 'ambiguous' END,
    'linkedPersonId', NULL,
    'matchedBy', CASE WHEN v_candidate_count = 1 AND v_best_rank = 3 THEN 'name' ELSE NULL END,
    'person', NULL,
    'candidates', v_candidates
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_my_person_link(p_person_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_candidate record;
BEGIN
  SELECT *
  INTO v_candidate
  FROM public.get_my_person_link_candidates()
  WHERE person_id = p_person_id
  ORDER BY match_rank
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No matching person is available to confirm.';
  END IF;

  UPDATE public.people
  SET linked_user_id = auth.uid(),
      linked_at = now(),
      link_source = v_candidate.match_reason
  WHERE id = p_person_id
    AND (linked_user_id IS NULL OR linked_user_id = auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'That record is already linked to another account.';
  END IF;

  PERFORM public.sync_linked_person_orders(p_person_id);

  RETURN jsonb_build_object(
    'status', 'linked',
    'linkedPersonId', v_candidate.person_id,
    'matchedBy', v_candidate.match_reason
  );
END;
$$;

-- Finalized-order access now depends on workspace membership or identity-linked
-- participation only. Keep legacy PIN columns for compatibility, but drop the
-- old PIN RPCs so the final schema surface does not expose them.
DROP FUNCTION IF EXISTS public.set_order_pin(uuid, text);
DROP FUNCTION IF EXISTS public.clear_order_pin(uuid);
DROP FUNCTION IF EXISTS public.verify_order_pin(uuid, text);
DROP FUNCTION IF EXISTS public.can_access_order(uuid, uuid, boolean);

COMMENT ON COLUMN public.orders.pin_required IS
  'Deprecated compatibility column. Finalized-order access no longer depends on PIN state.';

COMMENT ON COLUMN public.orders.pin_hash IS
  'Deprecated compatibility column. Finalized-order access no longer depends on PIN state.';

CREATE OR REPLACE FUNCTION public.order_participant_people(
  p_payer_id uuid,
  p_lots jsonb
)
RETURNS TABLE (person_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT participant_ids.person_id
  FROM (
    SELECT p_payer_id AS person_id
    WHERE p_payer_id IS NOT NULL

    UNION ALL

    SELECT NULLIF(share->>'personId', '')::uuid AS person_id
    FROM jsonb_array_elements(coalesce(p_lots, '[]'::jsonb)) lot
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
    WHERE coalesce((share->>'shareGrams')::integer, 0) > 0
      AND NULLIF(share->>'personId', '') IS NOT NULL

    UNION ALL

    SELECT NULLIF(participant->>'personId', '')::uuid AS person_id
    FROM jsonb_array_elements(coalesce(p_lots, '[]'::jsonb)) lot
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'bagAllocations', '[]'::jsonb)) allocation
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(allocation->'participants', '[]'::jsonb)) participant
    WHERE coalesce((participant->>'shareGrams')::integer, 0) > 0
      AND NULLIF(participant->>'personId', '') IS NOT NULL

    UNION ALL

    SELECT NULLIF(buyer->>'personId', '')::uuid AS person_id
    FROM jsonb_array_elements(coalesce(p_lots, '[]'::jsonb)) lot
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
    WHERE coalesce((buyer->>'grams')::integer, 0) > 0
      AND NULLIF(buyer->>'personId', '') IS NOT NULL
  ) participant_ids
  WHERE participant_ids.person_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.order_includes_person(
  p_payer_id uuid,
  p_lots jsonb,
  p_person_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.order_participant_people(p_payer_id, p_lots) participant_people
    WHERE participant_people.person_id = p_person_id
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_order(
  p_workspace_id uuid,
  p_order_id uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    public.is_workspace_member(p_workspace_id)
    OR
    EXISTS (
      SELECT 1
      FROM public.order_participants op
      WHERE op.order_id = p_order_id
        AND op.user_id = auth.uid()
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_person(
  p_workspace_id uuid,
  p_person_id uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    public.is_workspace_member(p_workspace_id)
    OR EXISTS (
      SELECT 1
      FROM public.people p
      WHERE p.id = p_person_id
        AND p.linked_user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.order_participants op
      JOIN public.orders o
        ON o.id = op.order_id
       AND o.workspace_id = p_workspace_id
      WHERE op.user_id = auth.uid()
        AND public.order_includes_person(o.payer_id, o.lots, p_person_id)
    );
$$;

CREATE OR REPLACE FUNCTION public.sync_order_participants(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.orders
    WHERE id = p_order_id
  ) THEN
    RETURN;
  END IF;

  DELETE FROM public.order_participants op
  WHERE op.order_id = p_order_id
    AND NOT EXISTS (
      WITH order_row AS (
        SELECT id, workspace_id, payer_id, lots
        FROM public.orders
        WHERE id = p_order_id
      ),
      participant_users AS (
        SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
        FROM order_row o
        JOIN LATERAL public.order_participant_people(o.payer_id, o.lots) pp ON true
        JOIN public.people p
          ON p.id = pp.person_id
         AND p.workspace_id = o.workspace_id
        WHERE p.linked_user_id IS NOT NULL
      )
      SELECT 1
      FROM participant_users pu
      WHERE pu.order_id = op.order_id
        AND pu.user_id = op.user_id
    );

  INSERT INTO public.order_participants (order_id, user_id)
  WITH order_row AS (
    SELECT id, workspace_id, payer_id, lots
    FROM public.orders
    WHERE id = p_order_id
  ),
  participant_users AS (
    SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
    FROM order_row o
    JOIN LATERAL public.order_participant_people(o.payer_id, o.lots) pp ON true
    JOIN public.people p
      ON p.id = pp.person_id
     AND p.workspace_id = o.workspace_id
    WHERE p.linked_user_id IS NOT NULL
  )
  SELECT pu.order_id, pu.user_id
  FROM participant_users pu
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public._sync_order_participants_from_person()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order_id uuid;
  v_person_id uuid;
  v_workspace_id uuid;
BEGIN
  v_person_id := coalesce(NEW.id, OLD.id);
  v_workspace_id := coalesce(NEW.workspace_id, OLD.workspace_id);

  FOR v_order_id IN
    SELECT o.id
    FROM public.orders o
    WHERE o.workspace_id = v_workspace_id
      AND public.order_includes_person(o.payer_id, o.lots, v_person_id)
  LOOP
    PERFORM public.sync_order_participants(v_order_id);
  END LOOP;

  RETURN coalesce(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_participants_from_person ON public.people;
CREATE TRIGGER trg_sync_order_participants_from_person
  AFTER UPDATE OF email, phone, name, linked_user_id
  ON public.people
  FOR EACH ROW
  WHEN (
    OLD.email IS DISTINCT FROM NEW.email
    OR OLD.phone IS DISTINCT FROM NEW.phone
    OR OLD.name IS DISTINCT FROM NEW.name
    OR OLD.linked_user_id IS DISTINCT FROM NEW.linked_user_id
  )
  EXECUTE FUNCTION public._sync_order_participants_from_person();

DROP TRIGGER IF EXISTS trg_sync_order_participants_from_membership ON public.workspace_members;

DROP POLICY IF EXISTS "Members can view people" ON public.people;
CREATE POLICY "Members can view people"
  ON public.people FOR SELECT
  USING (public.can_access_person(workspace_id, id));

DROP POLICY IF EXISTS "Members can view orders" ON public.orders;
DROP POLICY IF EXISTS "Members can update orders" ON public.orders;
DROP POLICY IF EXISTS "Members can delete orders" ON public.orders;

CREATE POLICY "Members can view orders"
  ON public.orders FOR SELECT
  USING (public.can_access_order(workspace_id, id));

CREATE POLICY "Members can update orders"
  ON public.orders FOR UPDATE
  USING (public.is_workspace_member(workspace_id) AND public.can_access_order(workspace_id, id))
  WITH CHECK (public.is_workspace_member(workspace_id));

CREATE POLICY "Members can delete orders"
  ON public.orders FOR DELETE
  USING (public.is_workspace_member(workspace_id) AND public.can_access_order(workspace_id, id));

DO $$
DECLARE
  v_order_id uuid;
BEGIN
  FOR v_order_id IN
    SELECT id
    FROM public.orders
  LOOP
    PERFORM public.sync_order_participants(v_order_id);
  END LOOP;
END;
$$;

-- Final privacy model: owner/admin raw orders, participant scoped projection.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

UPDATE public.orders
SET owner_id = created_by
WHERE owner_id IS NULL
  AND created_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.is_order_full_viewer(
  p_workspace_id uuid,
  p_owner_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_owner_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = p_workspace_id
        AND wm.user_id = auth.uid()
        AND wm.role IN ('owner', 'admin')
    );
$$;

CREATE OR REPLACE FUNCTION public.order_participant_people_for_order(
  p_payer_id uuid,
  p_lots jsonb,
  p_fees jsonb,
  p_payments jsonb
)
RETURNS TABLE (person_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT person_id FROM public.order_participant_people(p_payer_id, p_lots)
  UNION
  SELECT NULLIF(fee->>'personId', '')::uuid AS person_id
  FROM jsonb_array_elements(coalesce(p_fees, '[]'::jsonb)) fee
  WHERE fee->>'allocationType' IN ('specific_person')
    AND coalesce((fee->>'amountZar')::numeric, 0) > 0
    AND NULLIF(fee->>'personId', '') IS NOT NULL
  UNION
  SELECT key::uuid AS person_id
  FROM jsonb_each(coalesce(p_payments, '{}'::jsonb))
  WHERE value->>'status' IN ('paid', 'partial');
$$;

DROP FUNCTION IF EXISTS public.get_my_participant_orders();
CREATE OR REPLACE FUNCTION public.get_my_participant_orders()
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  name text,
  order_date date,
  status text,
  roaster_id uuid,
  roaster_snapshot jsonb,
  payer_id uuid,
  payer_bank jsonb,
  reference_template text,
  payer_note text,
  goods_total_zar numeric,
  lots jsonb,
  fees jsonb,
  payments jsonb,
  is_archived boolean,
  owner_id uuid,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH linked_person AS (
    SELECT p.id AS person_id
    FROM public.people p
    WHERE p.linked_user_id = auth.uid()
    LIMIT 1
  )
  SELECT
    o.id,
    o.workspace_id,
    o.name,
    o.order_date,
    o.status,
    o.roaster_id,
    o.roaster_snapshot,
    CASE WHEN o.payer_id = lp.person_id THEN o.payer_id ELSE NULL END AS payer_id,
    o.payer_bank,
    o.reference_template,
    o.payer_note,
    o.goods_total_zar,
    coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', lot->>'id',
          'name', lot->>'name',
          'foreignPricePerBag', lot->'foreignPricePerBag',
          'gramsPerBag', lot->'gramsPerBag',
          'quantity', lot->'quantity',
          'shares', coalesce((
            SELECT jsonb_agg(share)
            FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
            WHERE share->>'personId' = lp.person_id::text
          ), '[]'::jsonb),
          'bags', coalesce((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', bag->>'id',
                'splitMode', bag->>'splitMode',
                'buyers', (
                  SELECT jsonb_agg(buyer)
                  FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
                  WHERE buyer->>'personId' = lp.person_id::text
                )
              )
            )
            FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
            WHERE EXISTS (
              SELECT 1
              FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) b
              WHERE b->>'personId' = lp.person_id::text
            )
          ), '[]'::jsonb)
        )
      )
      FROM jsonb_array_elements(o.lots) lot
      WHERE EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = lp.person_id::text
      )
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer ON true
        WHERE buyer->>'personId' = lp.person_id::text
      )
    ), '[]'::jsonb) AS lots,
    coalesce((
      SELECT jsonb_agg(fee)
      FROM jsonb_array_elements(o.fees) fee
      WHERE fee->>'allocationType' IN ('equal_per_person', 'proportional_by_value', 'fixed_shared', 'value_based')
        OR (fee->>'allocationType' = 'specific_person' AND fee->>'personId' = lp.person_id::text)
    ), '[]'::jsonb) AS fees,
    CASE
      WHEN o.payments ? lp.person_id::text THEN jsonb_build_object(lp.person_id::text, o.payments -> lp.person_id::text)
      ELSE '{}'::jsonb
    END AS payments,
    o.is_archived,
    NULL::uuid AS owner_id,
    NULL::uuid AS created_by,
    o.created_at,
    o.updated_at
  FROM public.orders o
  JOIN public.order_participants op
    ON op.order_id = o.id
   AND op.user_id = auth.uid()
  CROSS JOIN linked_person lp
  WHERE NOT public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by));
$$;

CREATE OR REPLACE FUNCTION public.sync_order_participants(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id) THEN
    RETURN;
  END IF;

  DELETE FROM public.order_participants op
  WHERE op.order_id = p_order_id
    AND NOT EXISTS (
      WITH order_row AS (
        SELECT id, workspace_id, payer_id, lots, fees, payments
        FROM public.orders
        WHERE id = p_order_id
      ),
      participant_users AS (
        SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
        FROM order_row o
        JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) pp ON true
        JOIN public.people p
          ON p.id = pp.person_id
         AND p.workspace_id = o.workspace_id
        WHERE p.linked_user_id IS NOT NULL
      )
      SELECT 1
      FROM participant_users pu
      WHERE pu.order_id = op.order_id
        AND pu.user_id = op.user_id
    );

  INSERT INTO public.order_participants (order_id, user_id)
  WITH order_row AS (
    SELECT id, workspace_id, payer_id, lots, fees, payments
    FROM public.orders
    WHERE id = p_order_id
  ),
  participant_users AS (
    SELECT DISTINCT o.id AS order_id, p.linked_user_id AS user_id
    FROM order_row o
    JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) pp ON true
    JOIN public.people p
      ON p.id = pp.person_id
     AND p.workspace_id = o.workspace_id
    WHERE p.linked_user_id IS NOT NULL
  )
  SELECT pu.order_id, pu.user_id
  FROM participant_users pu
  ON CONFLICT DO NOTHING;
END;
$$;

DROP POLICY IF EXISTS "Members can view orders" ON public.orders;
DROP POLICY IF EXISTS "Members can update orders" ON public.orders;
DROP POLICY IF EXISTS "Members can delete orders" ON public.orders;

CREATE POLICY "Members can view orders"
  ON public.orders FOR SELECT
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

CREATE POLICY "Members can update orders"
  ON public.orders FOR UPDATE
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)))
  WITH CHECK (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

CREATE POLICY "Members can delete orders"
  ON public.orders FOR DELETE
  USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)));

-- ============================================================
-- MIGRATION 003 — Canonical OrderStatus and Planned Order Joining
-- ============================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'planning'
  CHECK (status IN ('planning', 'locked', 'completed', 'archived'));

UPDATE public.orders
SET status = 'archived'
WHERE is_archived = true AND status != 'archived';

UPDATE public.orders
SET status = 'planning'
WHERE (is_archived = false OR is_archived IS NULL) AND (status IS NULL OR status = 'archived');

CREATE OR REPLACE FUNCTION public._sync_order_status_and_archived()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'archived' THEN
    NEW.is_archived := true;
  ELSIF NEW.is_archived = true AND (OLD.is_archived IS DISTINCT FROM NEW.is_archived OR NEW.status IS NULL) THEN
    NEW.status := 'archived';
  ELSIF NEW.status IS NULL THEN
    NEW.status := 'planning';
    NEW.is_archived := false;
  ELSE
    NEW.is_archived := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_status ON public.orders;
CREATE TRIGGER trg_sync_order_status
  BEFORE INSERT OR UPDATE OF status, is_archived
  ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public._sync_order_status_and_archived();

CREATE OR REPLACE FUNCTION public.join_planned_order(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_order_record public.orders%ROWTYPE;
  v_person_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to join an order';
  END IF;

  SELECT * INTO v_order_record
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF NOT public.is_workspace_member(v_order_record.workspace_id) THEN
    RAISE EXCEPTION 'Access denied: You must be a workspace member to join this order';
  END IF;

  IF v_order_record.status IS DISTINCT FROM 'planning' AND v_order_record.is_archived = true THEN
    RAISE EXCEPTION 'Order is no longer open for joining';
  END IF;

  SELECT id INTO v_person_id
  FROM public.people
  WHERE workspace_id = v_order_record.workspace_id
    AND linked_user_id = v_user_id
  LIMIT 1;

  IF v_person_id IS NULL THEN
    SELECT email INTO v_user_email
    FROM public.profiles
    WHERE id = v_user_id;

    IF v_user_email IS NOT NULL AND v_user_email != '' THEN
      SELECT id INTO v_person_id
      FROM public.people
      WHERE workspace_id = v_order_record.workspace_id
        AND lower(trim(email)) = lower(trim(v_user_email))
      LIMIT 1;

      IF v_person_id IS NOT NULL THEN
        UPDATE public.people
        SET linked_user_id = v_user_id,
            linked_at = now(),
            link_source = 'email'
        WHERE id = v_person_id AND linked_user_id IS NULL;
      END IF;
    END IF;
  END IF;

  IF v_person_id IS NULL THEN
    SELECT full_name, email INTO v_user_email, v_user_email
    FROM public.profiles
    WHERE id = v_user_id;

    INSERT INTO public.people (
      workspace_id,
      name,
      email,
      linked_user_id,
      linked_at,
      link_source
    )
    VALUES (
      v_order_record.workspace_id,
      coalesce(nullif(v_user_email, ''), 'Participant'),
      v_user_email,
      v_user_id,
      now(),
      'manual'
    )
    RETURNING id INTO v_person_id;
  END IF;

  INSERT INTO public.order_participants (order_id, user_id)
  VALUES (p_order_id, v_user_id)
  ON CONFLICT (order_id, user_id) DO NOTHING;

  RETURN jsonb_build_object(
    'success', true,
    'orderId', p_order_id,
    'personId', v_person_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_planned_order(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order_record public.orders%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_order_record
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order_record.status IS DISTINCT FROM 'planning' AND v_order_record.is_archived = true THEN
    RAISE EXCEPTION 'Cannot leave an order that is finalized or locked';
  END IF;

  IF v_order_record.owner_id = v_user_id OR v_order_record.created_by = v_user_id THEN
    RAISE EXCEPTION 'The order owner cannot leave the order. You can delete or archive it instead.';
  END IF;

  DELETE FROM public.order_participants
  WHERE order_id = p_order_id AND user_id = v_user_id;

  RETURN jsonb_build_object('success', true, 'orderId', p_order_id);
END;
$$;

-- ═══ Security hardening (20261025_security_hardening.sql) ═══
-- ─── SEC-04: join/leave guards must block anything that is not an open, planning order ───
CREATE OR REPLACE FUNCTION public.join_planned_order(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_full_name text;
  v_order_record public.orders%ROWTYPE;
  v_person_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required to join an order';
  END IF;

  SELECT * INTO v_order_record
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF NOT public.is_workspace_member(v_order_record.workspace_id) THEN
    RAISE EXCEPTION 'Access denied: You must be a workspace member to join this order';
  END IF;

  IF v_order_record.status IS DISTINCT FROM 'planning' OR v_order_record.is_archived = true THEN
    RAISE EXCEPTION 'Order is no longer open for joining';
  END IF;

  SELECT id INTO v_person_id
  FROM public.people
  WHERE workspace_id = v_order_record.workspace_id
    AND linked_user_id = v_user_id
  LIMIT 1;

  IF v_person_id IS NULL THEN
    SELECT email INTO v_user_email
    FROM public.profiles
    WHERE id = v_user_id;

    IF v_user_email IS NOT NULL AND v_user_email != '' THEN
      SELECT id INTO v_person_id
      FROM public.people
      WHERE workspace_id = v_order_record.workspace_id
        AND lower(trim(email)) = lower(trim(v_user_email))
      LIMIT 1;

      IF v_person_id IS NOT NULL THEN
        UPDATE public.people
        SET linked_user_id = v_user_id,
            linked_at = now(),
            link_source = 'email'
        WHERE id = v_person_id AND linked_user_id IS NULL;
      END IF;
    END IF;
  END IF;

  IF v_person_id IS NULL THEN
    -- SEC-16: keep the display name and the email in separate variables
    SELECT full_name, email INTO v_full_name, v_user_email
    FROM public.profiles
    WHERE id = v_user_id;

    INSERT INTO public.people (
      workspace_id,
      name,
      email,
      linked_user_id,
      linked_at,
      link_source
    )
    VALUES (
      v_order_record.workspace_id,
      coalesce(
        nullif(btrim(v_full_name), ''),
        nullif(split_part(coalesce(v_user_email, ''), '@', 1), ''),
        'Participant'
      ),
      v_user_email,
      v_user_id,
      now(),
      'manual'
    )
    RETURNING id INTO v_person_id;
  END IF;

  INSERT INTO public.order_participants (order_id, user_id)
  VALUES (p_order_id, v_user_id)
  ON CONFLICT (order_id, user_id) DO NOTHING;

  RETURN jsonb_build_object(
    'success', true,
    'orderId', p_order_id,
    'personId', v_person_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_planned_order(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_order_record public.orders%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_order_record
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order_record.status IS DISTINCT FROM 'planning' OR v_order_record.is_archived = true THEN
    RAISE EXCEPTION 'Cannot leave an order that is finalized or locked';
  END IF;

  IF v_order_record.owner_id = v_user_id OR v_order_record.created_by = v_user_id THEN
    RAISE EXCEPTION 'The order owner cannot leave the order. You can delete or archive it instead.';
  END IF;

  DELETE FROM public.order_participants
  WHERE order_id = p_order_id AND user_id = v_user_id;

  RETURN jsonb_build_object('success', true, 'orderId', p_order_id);
END;
$$;

-- ─── SEC-01: people can only be matched to a user inside workspaces that user belongs to ───
CREATE OR REPLACE FUNCTION public.get_my_person_link_candidates()
RETURNS TABLE (
  person_id uuid,
  workspace_id uuid,
  name text,
  email text,
  phone text,
  match_reason text,
  match_rank integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT
      auth.uid() AS user_id,
      public.normalize_email(pr.email) AS normalized_email,
      public.normalize_phone(pr.phone) AS normalized_phone,
      public.normalize_full_name(pr.full_name) AS normalized_name
    FROM public.profiles pr
    WHERE pr.id = auth.uid()
  ),
  eligible_people AS (
    SELECT
      p.id,
      p.workspace_id,
      p.name,
      p.email,
      p.phone,
      public.normalize_email(p.email) AS normalized_email,
      public.normalize_phone(p.phone) AS normalized_phone,
      public.normalize_full_name(p.name) AS normalized_name
    FROM public.people p
    WHERE (p.linked_user_id IS NULL OR p.linked_user_id = auth.uid())
      AND public.is_workspace_member(p.workspace_id)
  ),
  email_matches AS (
    SELECT
      ep.id AS person_id,
      ep.workspace_id,
      ep.name,
      ep.email,
      ep.phone,
      'email'::text AS match_reason,
      1 AS match_rank
    FROM eligible_people ep
    CROSS JOIN me
    WHERE me.normalized_email IS NOT NULL
      AND ep.normalized_email IS NOT NULL
      AND ep.normalized_email = me.normalized_email
  ),
  phone_matches AS (
    SELECT
      ep.id AS person_id,
      ep.workspace_id,
      ep.name,
      ep.email,
      ep.phone,
      'phone'::text AS match_reason,
      2 AS match_rank
    FROM eligible_people ep
    CROSS JOIN me
    WHERE me.normalized_phone IS NOT NULL
      AND ep.normalized_phone IS NOT NULL
      AND ep.normalized_phone = me.normalized_phone
      AND NOT EXISTS (
        SELECT 1
        FROM email_matches em
        WHERE em.person_id = ep.id
      )
  ),
  name_matches AS (
    SELECT
      ep.id AS person_id,
      ep.workspace_id,
      ep.name,
      ep.email,
      ep.phone,
      'name'::text AS match_reason,
      3 AS match_rank
    FROM eligible_people ep
    CROSS JOIN me
    WHERE me.normalized_name IS NOT NULL
      AND ep.normalized_name = me.normalized_name
      AND ep.normalized_email IS NULL
      AND ep.normalized_phone IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM email_matches
      )
      AND NOT EXISTS (
        SELECT 1
        FROM phone_matches
      )
      AND NOT EXISTS (
        SELECT 1
        FROM eligible_people dup
        WHERE dup.id <> ep.id
          AND dup.workspace_id = ep.workspace_id
          AND dup.normalized_name = ep.normalized_name
      )
  )
  SELECT * FROM email_matches
  UNION ALL
  SELECT * FROM phone_matches
  UNION ALL
  SELECT * FROM name_matches;
$$;

-- ─── SEC-01: a signed-in user may not rewrite the email or phone their account is matched on ───
-- Requests made through the API carry a user id (auth.uid()); the signup trigger and the
-- SQL editor do not, so they keep working.
CREATE OR REPLACE FUNCTION public._lock_profile_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND (NEW.email IS DISTINCT FROM OLD.email OR NEW.phone IS DISTINCT FROM OLD.phone) THEN
    RAISE EXCEPTION 'Profile email and phone cannot be changed here';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lock_profile_identity ON public.profiles;
CREATE TRIGGER trg_lock_profile_identity
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public._lock_profile_identity();

-- ─── SEC-11: pin the search path of the security definer trigger function ───
ALTER FUNCTION public._add_order_creator_participant() SET search_path = public;

-- Keep the participant index current whichever happens first, allocation or account linking.
CREATE OR REPLACE FUNCTION public._sync_order_participants_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_users uuid[];
BEGIN
  SELECT ARRAY(
    SELECT DISTINCT p.linked_user_id
    FROM public.order_participant_people_for_order(NEW.payer_id, NEW.lots, NEW.fees, NEW.payments) a
    JOIN public.people p ON p.id = a.person_id AND p.workspace_id = NEW.workspace_id
    WHERE p.linked_user_id IS NOT NULL
  ) INTO current_users;

  -- A person who joined before choosing coffee has no allocation to remove.
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM public.order_participants op
    WHERE op.order_id = NEW.id AND op.user_id <> ALL(current_users)
      AND op.user_id IN (
        SELECT p.linked_user_id
        FROM public.order_participant_people_for_order(OLD.payer_id, OLD.lots, OLD.fees, OLD.payments) a
        JOIN public.people p ON p.id = a.person_id AND p.workspace_id = OLD.workspace_id
      );
  END IF;

  INSERT INTO public.order_participants (order_id, user_id)
  SELECT NEW.id, unnest(current_users)
  ON CONFLICT (order_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_participants ON public.orders;
CREATE TRIGGER trg_sync_order_participants
  AFTER INSERT OR UPDATE OF lots, payer_id, fees, payments, workspace_id ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public._sync_order_participants_trigger();

CREATE OR REPLACE FUNCTION public.sync_linked_person_orders(p_person_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.order_participants (order_id, user_id)
  SELECT o.id, p.linked_user_id
  FROM public.people p
  JOIN public.orders o ON o.workspace_id = p.workspace_id
  JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) a
    ON a.person_id = p.id
  WHERE p.id = p_person_id AND p.linked_user_id IS NOT NULL
  ON CONFLICT (order_id, user_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public._sync_order_participants_from_person()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.linked_user_id IS NOT DISTINCT FROM NEW.linked_user_id
      AND OLD.workspace_id = NEW.workspace_id THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'INSERT' AND OLD.linked_user_id IS NOT NULL THEN
    DELETE FROM public.order_participants op USING public.orders o
    WHERE o.id = op.order_id AND o.workspace_id = OLD.workspace_id
      AND op.user_id = OLD.linked_user_id
      AND EXISTS (
        SELECT 1 FROM public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) a
        WHERE a.person_id = OLD.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) a
        JOIN public.people p ON p.id = a.person_id AND p.workspace_id = o.workspace_id
        WHERE p.linked_user_id = OLD.linked_user_id
      );
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.linked_user_id IS NOT NULL THEN
    PERFORM public.sync_linked_person_orders(NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_order_participants_from_person ON public.people;
CREATE TRIGGER trg_sync_order_participants_from_person
  AFTER INSERT OR UPDATE OF linked_user_id, workspace_id OR DELETE ON public.people
  FOR EACH ROW EXECUTE FUNCTION public._sync_order_participants_from_person();

-- Repair missing derived entries without replacing explicit joins.
INSERT INTO public.order_participants (order_id, user_id)
SELECT o.id, p.linked_user_id
FROM public.orders o
JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) a ON true
JOIN public.people p ON p.id = a.person_id AND p.workspace_id = o.workspace_id
WHERE p.linked_user_id IS NOT NULL
ON CONFLICT (order_id, user_id) DO NOTHING;

DROP FUNCTION IF EXISTS public.get_my_participant_orders();
CREATE OR REPLACE FUNCTION public.get_my_participant_orders()
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  name text,
  order_date date,
  roaster_id uuid,
  roaster_snapshot jsonb,
  payer_id uuid,
  payer_bank jsonb,
  reference_template text,
  payer_note text,
  goods_total_zar numeric,
  lots jsonb,
  fees jsonb,
  payments jsonb,
  is_archived boolean,
  owner_id uuid,
  created_by uuid,
  created_at timestamptz,
  updated_at timestamptz,
  list_currency text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH linked_person AS (
    SELECT p.id AS person_id, p.workspace_id
    FROM public.people p
    WHERE p.linked_user_id = auth.uid()

  ),
  participant_orders AS (
    SELECT o.*, lp.person_id AS me_id,
      o.status = 'planning' AND NOT o.is_archived AS share_plan
    FROM public.orders o
    JOIN public.order_participants op
      ON op.order_id = o.id
     AND op.user_id = auth.uid()
    JOIN linked_person lp ON lp.workspace_id = o.workspace_id
    WHERE NOT public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by))
  )
  SELECT
    po.id,
    po.workspace_id,
    po.name,
    po.order_date,
    po.roaster_id,
    po.roaster_snapshot,
    CASE WHEN po.payer_id = po.me_id THEN po.payer_id ELSE NULL END AS payer_id,
    po.payer_bank,
    po.reference_template,
    po.payer_note,
    CASE WHEN po.share_plan THEN po.goods_total_zar ELSE coalesce((
      SELECT sum(coalesce((lot->>'foreignPricePerBag')::numeric, 0) * coalesce((
        SELECT sum(coalesce((buyer->>'grams')::numeric, 0)) / nullif(coalesce((lot->>'gramsPerBag')::numeric, 1), 0)
        FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = po.me_id::text
      ), 0))
      FROM jsonb_array_elements(po.lots) lot
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = po.me_id::text
      ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = po.me_id::text
      )
    ), po.goods_total_zar) END AS goods_total_zar,
    CASE WHEN po.share_plan THEN po.lots ELSE coalesce((
      SELECT jsonb_agg(
        jsonb_set(
          jsonb_set(
            lot,
            '{shares}',
            coalesce((
              SELECT jsonb_agg(share)
              FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
              WHERE share->>'personId' = po.me_id::text
            ), '[]'::jsonb)
          ),
          '{bags}',
          coalesce((
            SELECT jsonb_agg(
              jsonb_set(
                bag,
                '{buyers}',
                coalesce((
                  SELECT jsonb_agg(buyer)
                  FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
                  WHERE buyer->>'personId' = po.me_id::text
                ), '[]'::jsonb)
              )
            )
            FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
            WHERE EXISTS (
              SELECT 1
              FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
              WHERE buyer->>'personId' = po.me_id::text
            )
          ), '[]'::jsonb)
        )
      )
      FROM jsonb_array_elements(po.lots) lot
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = po.me_id::text
      )
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = po.me_id::text
      )
    ), '[]'::jsonb) END AS lots,
    coalesce((
      SELECT jsonb_agg(fee)
      FROM jsonb_array_elements(po.fees) fee
      WHERE fee->>'allocationType' IN ('equal_per_person', 'proportional_by_value', 'fixed_shared', 'value_based')
         OR (fee->>'allocationType' = 'specific_person' AND fee->>'personId' = po.me_id::text)
    ), '[]'::jsonb) AS fees,
    CASE
      WHEN po.payments ? po.me_id::text THEN jsonb_build_object(po.me_id::text, po.payments -> po.me_id::text)
      ELSE '{}'::jsonb
    END AS payments,
    po.is_archived,
    NULL::uuid AS owner_id,
    NULL::uuid AS created_by,
    po.created_at,
    po.updated_at,
    po.list_currency
  FROM participant_orders po;
$$;

CREATE OR REPLACE FUNCTION public.my_coffee_orders(p_active_only boolean DEFAULT false)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT to_jsonb(viewer) || jsonb_build_object('status', o.status)
  FROM public.get_my_participant_orders() viewer
  JOIN public.orders o ON o.id = viewer.id
  WHERE NOT p_active_only OR NOT o.is_archived;
$$;

CREATE OR REPLACE FUNCTION public.save_planning_coffees(p_order_id uuid, p_expected jsonb, p_lots jsonb)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  plan public.orders%ROWTYPE;
  saved_at timestamptz;
BEGIN
  SELECT * INTO plan FROM public.orders o
  WHERE o.id = p_order_id AND auth.uid() IS NOT NULL AND (
    public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by))
    OR EXISTS (
      SELECT 1 FROM public.order_participants op
      JOIN public.people p ON p.linked_user_id = op.user_id AND p.workspace_id = o.workspace_id
      WHERE op.order_id = o.id AND op.user_id = auth.uid()
    )
  ) FOR UPDATE;
  IF NOT FOUND OR plan.status IS DISTINCT FROM 'planning' OR plan.is_archived IS NOT FALSE THEN
    RAISE EXCEPTION 'This order is no longer open for you to edit.';
  END IF;
  IF plan.lots IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'Someone changed the coffee list. Check the latest splits before trying again.';
  END IF;
  IF jsonb_typeof(p_lots) IS DISTINCT FROM 'array' OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lots) lot
    WHERE nullif(btrim(lot->>'name'), '') IS NULL OR nullif(lot->>'id', '') IS NULL
      OR coalesce((lot->>'gramsPerBag')::integer, 0) <= 0
      OR coalesce((lot->>'foreignPricePerBag')::numeric, 0) <= 0
      OR jsonb_typeof(lot->'bags') IS DISTINCT FROM 'array'
      OR jsonb_array_length(lot->'bags') < 1
      OR jsonb_array_length(lot->'bags') IS DISTINCT FROM (lot->>'quantity')::integer
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(lot->'bags') bag
        WHERE jsonb_typeof(bag->'buyers') IS DISTINCT FROM 'array'
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(bag->'buyers') buyer
            WHERE coalesce((buyer->>'grams')::integer, 0) <= 0
              OR nullif(buyer->>'personId', '') IS NULL
          )
          OR (SELECT sum((b->>'grams')::integer) FROM jsonb_array_elements(bag->'buyers') b)
             > (lot->>'gramsPerBag')::integer
      )
  ) OR EXISTS (
    SELECT 1 FROM public.order_participant_people(NULL, p_lots) a
    WHERE NOT EXISTS (SELECT 1 FROM public.people p WHERE p.id = a.person_id AND p.workspace_id = plan.workspace_id)
  ) THEN
    RAISE EXCEPTION 'Check the coffee details, buyers and grams before saving.';
  END IF;
  IF NOT public.is_order_full_viewer(plan.workspace_id, coalesce(plan.owner_id, plan.created_by))
    AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(plan.lots) previous
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lots) next_lot WHERE next_lot->>'id' = previous->>'id')
    ) THEN
    RAISE EXCEPTION 'Only the organiser can remove a coffee.';
  END IF;
  UPDATE public.orders SET lots = p_lots WHERE id = plan.id RETURNING updated_at INTO saved_at;
  RETURN saved_at;
END;
$$;

REVOKE ALL ON FUNCTION public.my_coffee_orders(boolean), public.save_planning_coffees(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_coffee_orders(boolean), public.save_planning_coffees(uuid, jsonb, jsonb) TO authenticated;

-- A shared link grants access to one planning order, never to the workspace.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS split_invite uuid NOT NULL DEFAULT gen_random_uuid();

-- An invited friend can join before choosing a bag. Rebuilding allocations must
-- not remove that friend on the next save.
ALTER TABLE public.order_participants ADD COLUMN IF NOT EXISTS joined_split boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.sync_order_participants(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  participants uuid[];
BEGIN
  SELECT array_agg(DISTINCT p.linked_user_id) INTO participants
  FROM public.orders o
  CROSS JOIN LATERAL public.order_participant_people_for_order(o.payer_id, o.lots, o.fees, o.payments) a
  JOIN public.people p ON p.id = a.person_id AND p.workspace_id = o.workspace_id
  WHERE o.id = p_order_id AND p.linked_user_id IS NOT NULL;
  DELETE FROM public.order_participants op WHERE op.order_id = p_order_id
    AND NOT op.joined_split AND NOT (op.user_id = ANY(coalesce(participants, '{}'::uuid[])));
  INSERT INTO public.order_participants (order_id, user_id)
    SELECT p_order_id, unnest(participants) ON CONFLICT DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_split_invite(p_order_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT o.split_invite FROM public.orders o
  WHERE o.id = p_order_id AND o.status = 'planning' AND NOT o.is_archived
    AND (public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by))
      OR EXISTS (SELECT 1 FROM public.order_participants op
                 WHERE op.order_id = o.id AND op.user_id = auth.uid()));
$$;

CREATE OR REPLACE FUNCTION public.accept_split_invite(p_order_id uuid, p_invite uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  ws uuid;
  me uuid := auth.uid();
  person uuid;
BEGIN
  SELECT workspace_id INTO ws FROM public.orders
  WHERE id = p_order_id AND split_invite = p_invite
    AND status = 'planning' AND NOT is_archived FOR UPDATE;
  IF me IS NULL OR ws IS NULL THEN
    RAISE EXCEPTION 'This invite is invalid or the order is closed.';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id = me FOR UPDATE;
  SELECT id INTO person FROM public.people WHERE workspace_id = ws AND linked_user_id = me;
  IF person IS NULL THEN
    INSERT INTO public.people (workspace_id, name, linked_user_id, linked_at, link_source)
    SELECT ws, coalesce(nullif(btrim(full_name), ''), 'Friend'), me, now(), 'manual'
    FROM public.profiles WHERE id = me RETURNING id INTO person;
    IF person IS NULL THEN RAISE EXCEPTION 'Sign in to join this order.'; END IF;
  END IF;
  INSERT INTO public.order_participants (order_id, user_id, joined_split) VALUES (p_order_id, me, true)
  ON CONFLICT (order_id, user_id) DO UPDATE SET joined_split = true;
END;
$$;

-- Keep the existing personal projection for settlement data and closed orders.
CREATE OR REPLACE FUNCTION public.get_my_shared_orders()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT to_jsonb(s) || jsonb_build_object(
    'status', o.status, 'list_currency', o.list_currency,
    'lots', CASE WHEN o.status = 'planning' AND NOT o.is_archived THEN o.lots ELSE s.lots END,
    'goods_total_zar', CASE WHEN o.status = 'planning' AND NOT o.is_archived THEN o.goods_total_zar ELSE s.goods_total_zar END,
    'shared_plan', o.status = 'planning' AND NOT o.is_archived,
    'payer_id', CASE WHEN o.status = 'planning' AND NOT o.is_archived THEN o.payer_id ELSE s.payer_id END,
    'split_people', CASE WHEN o.status = 'planning' AND NOT o.is_archived THEN (
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'workspace_id', p.workspace_id,
                                         'created_at', p.created_at, 'updated_at', p.updated_at))
      FROM public.people p WHERE p.workspace_id = o.workspace_id AND (
        EXISTS (SELECT 1 FROM public.order_participants op WHERE op.order_id = o.id AND op.user_id = p.linked_user_id)
        OR EXISTS (SELECT 1 FROM public.order_participant_people(o.payer_id, o.lots) buyer WHERE buyer.person_id = p.id)
      )
    ) END
  )
  FROM public.get_my_participant_orders() s JOIN public.orders o ON o.id = s.id
  WHERE EXISTS (SELECT 1 FROM public.people p WHERE p.workspace_id = o.workspace_id AND p.linked_user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.edit_shared_plan(p_order_id uuid, p_patch jsonb, p_previous jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  person uuid;
  next_order public.orders%ROWTYPE;
  hidden_fees jsonb;
  visible_fees jsonb;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id AND status = 'planning' AND NOT is_archived FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.order_participants op WHERE op.order_id = p_order_id AND op.user_id = auth.uid()
  ) THEN RAISE EXCEPTION 'This split is no longer open for editing.'; END IF;
  SELECT id INTO person FROM public.people WHERE workspace_id = o.workspace_id AND linked_user_id = auth.uid();
  IF person IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR
     p_patch - ARRAY['name','order_date','roaster_id','roaster_snapshot','payer_id','payer_bank',
                     'list_currency','goods_total_zar','lots','fees'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Only the shared order details can be edited.';
  END IF;
  next_order := jsonb_populate_record(o, p_patch);
  IF next_order.payer_id IS DISTINCT FROM o.payer_id AND next_order.payer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.people WHERE id = next_order.payer_id AND workspace_id = o.workspace_id
  ) THEN RAISE EXCEPTION 'Choose a payer from this group.'; END IF;
  IF next_order.roaster_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.roasters WHERE id = next_order.roaster_id AND workspace_id = o.workspace_id
  ) THEN RAISE EXCEPTION 'Choose a roaster from this group.'; END IF;
  IF p_patch ? 'lots' AND (o.lots IS DISTINCT FROM p_previous->'lots' OR jsonb_typeof(next_order.lots) <> 'array') THEN
    RAISE EXCEPTION 'The coffee list changed. Refresh before editing it again.';
  END IF;
  IF p_patch ? 'lots' AND EXISTS (
    SELECT 1 FROM public.order_participant_people(NULL, next_order.lots) a
    WHERE NOT EXISTS (SELECT 1 FROM public.people p WHERE p.id = a.person_id AND p.workspace_id = o.workspace_id)
  ) THEN RAISE EXCEPTION 'Choose people from this group.'; END IF;
  IF p_patch ? 'fees' THEN
    SELECT coalesce(jsonb_agg(f) FILTER (WHERE visible), '[]'::jsonb),
           coalesce(jsonb_agg(f) FILTER (WHERE visible IS NOT TRUE), '[]'::jsonb)
    INTO visible_fees, hidden_fees
    FROM (
      SELECT f, f->>'allocationType' IN ('equal_per_person','proportional_by_value','fixed_shared','value_based')
        OR (f->>'allocationType' = 'specific_person' AND f->>'personId' = person::text) AS visible
      FROM jsonb_array_elements(o.fees) f
    ) fee_rows;
    IF visible_fees IS DISTINCT FROM p_previous->'fees' THEN
      RAISE EXCEPTION 'The fees changed. Refresh before editing them again.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(next_order.fees) f
      WHERE (f->>'allocationType' IN ('equal_per_person','proportional_by_value','fixed_shared','value_based')
        OR (f->>'allocationType' = 'specific_person' AND f->>'personId' = person::text)) IS NOT TRUE)
    THEN RAISE EXCEPTION 'Only the organiser can assign fees to another friend.'; END IF;
    next_order.fees := next_order.fees || hidden_fees;
  END IF;
  UPDATE public.orders SET name = next_order.name, order_date = next_order.order_date,
    roaster_id = next_order.roaster_id, roaster_snapshot = next_order.roaster_snapshot,
    payer_id = next_order.payer_id, payer_bank = next_order.payer_bank,
    list_currency = next_order.list_currency, goods_total_zar = next_order.goods_total_zar,
    lots = next_order.lots, fees = next_order.fees
  WHERE id = p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_split_invite(uuid), public.accept_split_invite(uuid, uuid),
  public.get_my_shared_orders(), public.edit_shared_plan(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_split_invite(uuid), public.accept_split_invite(uuid, uuid),
  public.get_my_shared_orders(), public.edit_shared_plan(uuid, jsonb, jsonb) TO authenticated;

CREATE INDEX IF NOT EXISTS orders_workspace_date ON public.orders (workspace_id, is_archived, order_date DESC);
CREATE INDEX IF NOT EXISTS orders_owner ON public.orders (workspace_id, owner_id);
CREATE INDEX IF NOT EXISTS orders_creator ON public.orders (workspace_id, created_by);
CREATE INDEX IF NOT EXISTS participants_user_order ON public.order_participants (user_id, order_id);
CREATE INDEX IF NOT EXISTS people_workspace_name ON public.people (workspace_id, name);
CREATE INDEX IF NOT EXISTS people_user_workspace ON public.people (linked_user_id, workspace_id);
CREATE INDEX IF NOT EXISTS people_workspace_email ON public.people (workspace_id, lower(trim(email)));
CREATE INDEX IF NOT EXISTS members_user_workspace ON public.workspace_members (user_id, workspace_id);
CREATE INDEX IF NOT EXISTS profiles_email ON public.profiles (email);
CREATE INDEX IF NOT EXISTS profiles_email_lower ON public.profiles (lower(email));

CREATE TABLE IF NOT EXISTS public.order_people (
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  person_id uuid NOT NULL,
  directory_visible boolean NOT NULL,
  split_member boolean NOT NULL,
  PRIMARY KEY (order_id, person_id)
);
ALTER TABLE public.order_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_people FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS order_people_lookup ON public.order_people (workspace_id, person_id, order_id);

-- Directory access follows payer and shares. Planning also includes positive bag allocations.
CREATE OR REPLACE FUNCTION public.order_people_flags(p_payer uuid, p_lots jsonb)
RETURNS TABLE(person_id uuid, directory_visible boolean, split_member boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH directory AS (
    SELECT p_payer AS id WHERE p_payer IS NOT NULL
    UNION
    SELECT (share->>'personId')::uuid
    FROM jsonb_array_elements(p_lots) lot
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
    WHERE share->>'personId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
  SELECT coalesce(d.id, b.person_id), d.id IS NOT NULL, b.person_id IS NOT NULL
  FROM directory d FULL JOIN public.order_participant_people(p_payer, p_lots) b ON b.person_id = d.id;
$$;
REVOKE ALL ON FUNCTION public.order_people_flags(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_order_people()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.order_people WHERE order_id = NEW.id;
  INSERT INTO public.order_people
    SELECT NEW.id, NEW.workspace_id, pp.person_id, pp.directory_visible, pp.split_member
    FROM public.order_people_flags(NEW.payer_id, NEW.lots) pp;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_order_people() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sync_order_people ON public.orders;
CREATE TRIGGER sync_order_people AFTER INSERT OR UPDATE OF workspace_id, payer_id, lots
ON public.orders FOR EACH ROW EXECUTE FUNCTION public.sync_order_people();

INSERT INTO public.order_people
SELECT o.id, o.workspace_id, pp.person_id, pp.directory_visible, pp.split_member FROM public.orders o
CROSS JOIN LATERAL public.order_people_flags(o.payer_id, o.lots) pp
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.can_access_person(
  p_workspace_id uuid,
  p_person_id uuid
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT
    public.is_workspace_member(p_workspace_id)
    OR EXISTS (
      SELECT 1
      FROM public.people p
      WHERE p.id = p_person_id
        AND p.linked_user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1
      FROM public.order_participants op
      JOIN public.order_people o
        ON o.order_id = op.order_id
       AND o.workspace_id = p_workspace_id
      WHERE op.user_id = auth.uid()
        AND o.directory_visible AND o.person_id = p_person_id
    );
$$;

CREATE OR REPLACE FUNCTION public.get_my_shared_orders(p_active_only boolean)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH eligible AS MATERIALIZED (
    SELECT o.*, p.id AS person_id FROM public.orders o
    JOIN public.order_participants op ON op.order_id = o.id AND op.user_id = auth.uid()
    JOIN public.people p ON p.workspace_id = o.workspace_id AND p.linked_user_id = auth.uid()
    WHERE (NOT p_active_only OR NOT o.is_archived)
      AND NOT public.is_order_full_viewer(o.workspace_id, coalesce(o.owner_id, o.created_by))
  ), projected AS (
  SELECT
    o.id,
    o.workspace_id,
    o.name,
    o.order_date,
    o.roaster_id,
    o.roaster_snapshot,
    CASE WHEN o.payer_id = o.person_id THEN o.payer_id ELSE NULL END AS payer_id,
    o.payer_bank,
    o.reference_template,
    o.payer_note,
    CASE WHEN (o.status = 'planning' AND NOT o.is_archived) THEN o.goods_total_zar ELSE coalesce((
      SELECT sum(coalesce((lot->>'foreignPricePerBag')::numeric, 0) * coalesce((
        SELECT sum(coalesce((buyer->>'grams')::numeric, 0)) / nullif(coalesce((lot->>'gramsPerBag')::numeric, 1), 0)
        FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = o.person_id::text
      ), 0))
      FROM jsonb_array_elements(o.lots) lot
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = o.person_id::text
      ) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = o.person_id::text
      )
    ), o.goods_total_zar) END AS goods_total_zar,
    CASE WHEN (o.status = 'planning' AND NOT o.is_archived) THEN o.lots ELSE coalesce((
      SELECT jsonb_agg(
        jsonb_set(
          jsonb_set(
            lot,
            '{shares}',
            coalesce((
              SELECT jsonb_agg(share)
              FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
              WHERE share->>'personId' = o.person_id::text
            ), '[]'::jsonb)
          ),
          '{bags}',
          coalesce((
            SELECT jsonb_agg(
              jsonb_set(
                bag,
                '{buyers}',
                coalesce((
                  SELECT jsonb_agg(buyer)
                  FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
                  WHERE buyer->>'personId' = o.person_id::text
                ), '[]'::jsonb)
              )
            )
            FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
            WHERE EXISTS (
              SELECT 1
              FROM jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
              WHERE buyer->>'personId' = o.person_id::text
            )
          ), '[]'::jsonb)
        )
      )
      FROM jsonb_array_elements(o.lots) lot
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'shares', '[]'::jsonb)) share
        WHERE share->>'personId' = o.person_id::text
      )
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(coalesce(lot->'bags', '[]'::jsonb)) bag
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(bag->'buyers', '[]'::jsonb)) buyer
        WHERE buyer->>'personId' = o.person_id::text
      )
    ), '[]'::jsonb) END AS lots,
    coalesce((
      SELECT jsonb_agg(fee)
      FROM jsonb_array_elements(o.fees) fee
      WHERE fee->>'allocationType' IN ('equal_per_person', 'proportional_by_value', 'fixed_shared', 'value_based')
         OR (fee->>'allocationType' = 'specific_person' AND fee->>'personId' = o.person_id::text)
    ), '[]'::jsonb) AS fees,
    CASE
      WHEN o.payments ? o.person_id::text THEN jsonb_build_object(o.person_id::text, o.payments -> o.person_id::text)
      ELSE '{}'::jsonb
    END AS payments,
    o.is_archived,
    NULL::uuid AS owner_id,
    NULL::uuid AS created_by,
    o.created_at,
    o.updated_at,
    o.list_currency
  FROM eligible o
  )
  SELECT to_jsonb(s) || jsonb_build_object(
    'status', o.status, 'list_currency', o.list_currency,
    'shared_plan', o.status = 'planning' AND NOT o.is_archived,
    'payer_id', CASE WHEN o.status = 'planning' AND NOT o.is_archived THEN o.payer_id ELSE s.payer_id END,
    'split_people', CASE WHEN o.status = 'planning' AND NOT o.is_archived THEN (
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'workspace_id', p.workspace_id,
                                         'created_at', p.created_at, 'updated_at', p.updated_at))
      FROM (
        SELECT x.person_id FROM public.order_people x WHERE x.order_id = o.id AND x.split_member
        UNION
        SELECT linked.id FROM public.order_participants op
        JOIN public.people linked ON linked.linked_user_id = op.user_id AND linked.workspace_id = o.workspace_id
        WHERE op.order_id = o.id
      ) ids
      JOIN public.people p ON p.id = ids.person_id AND p.workspace_id = o.workspace_id
    ) END
  )
  FROM projected s JOIN eligible o ON o.id = s.id;
$$;

CREATE OR REPLACE FUNCTION public.get_my_shared_orders()
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT * FROM public.get_my_shared_orders(false);
$$;
REVOKE ALL ON FUNCTION public.get_my_shared_orders(boolean), public.get_my_shared_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_shared_orders(boolean), public.get_my_shared_orders() TO authenticated;
