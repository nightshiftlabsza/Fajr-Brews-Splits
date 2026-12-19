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
