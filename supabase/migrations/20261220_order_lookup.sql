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
