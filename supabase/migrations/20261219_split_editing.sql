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
