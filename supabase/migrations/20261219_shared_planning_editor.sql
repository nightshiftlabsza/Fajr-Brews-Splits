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
