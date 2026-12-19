import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');
const finalAccessSection = schema.slice(schema.indexOf('DROP FUNCTION IF EXISTS public.set_order_pin(uuid, text);'));

describe('supabase schema access rules', () => {
  it('installs order and late account-link access sync on existing databases as well as fresh ones', () => {
    const migration = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261219_order_participant_sync.sql'), 'utf8').trim();
    expect(schema.replaceAll('\r\n', '\n')).toContain(migration.replaceAll('\r\n', '\n'));
    expect(migration).toContain('AFTER INSERT OR UPDATE OF lots, payer_id, fees, payments, workspace_id ON public.orders');
    expect(migration).toContain('AFTER INSERT OR UPDATE OF linked_user_id, workspace_id OR DELETE ON public.people');
    expect(migration).toContain('PERFORM public.sync_linked_person_orders(NEW.id)');
    expect(migration).toContain('OLD.lots, OLD.fees, OLD.payments');
    expect(migration).toContain('NEW.lots, NEW.fees, NEW.payments');
    expect(migration).toContain('p.workspace_id = NEW.workspace_id');
    expect(migration).toContain('ON CONFLICT (order_id, user_id) DO NOTHING');
  });

  it('uses a PIN-free can_access_order signature and decision', () => {
    expect(finalAccessSection).toContain('DROP FUNCTION IF EXISTS public.can_access_order(uuid, uuid, boolean);');
    expect(finalAccessSection).toContain('CREATE OR REPLACE FUNCTION public.can_access_order(');
    expect(finalAccessSection).toContain('p_workspace_id uuid,');
    expect(finalAccessSection).toContain('p_order_id uuid');
    expect(finalAccessSection).not.toContain('AND NOT coalesce(p_pin_required, false)');
    expect(finalAccessSection).toContain('public.is_workspace_member(p_workspace_id)');
    expect(finalAccessSection).toContain('FROM public.order_participants op');
  });

  it('removes legacy PIN RPCs from the final schema surface', () => {
    expect(finalAccessSection).toContain('DROP FUNCTION IF EXISTS public.set_order_pin(uuid, text);');
    expect(finalAccessSection).toContain('DROP FUNCTION IF EXISTS public.clear_order_pin(uuid);');
    expect(finalAccessSection).toContain('DROP FUNCTION IF EXISTS public.verify_order_pin(uuid, text);');
    expect(finalAccessSection).toContain('Deprecated compatibility column. Finalized-order access no longer depends on PIN state.');
  });

  it('keeps participant matching priority in email, phone, then unique-safe name order', () => {
    expect(schema).toContain("'email'::text AS match_reason");
    expect(schema).toContain('1 AS match_rank');
    expect(schema).toContain("'phone'::text AS match_reason");
    expect(schema).toContain('2 AS match_rank');
    expect(schema).toContain("'name'::text AS match_reason");
    expect(schema).toContain('3 AS match_rank');
    expect(schema).toContain('AND NOT EXISTS (');
    expect(schema).toContain('FROM email_matches');
    expect(schema).toContain('FROM phone_matches');
    expect(schema).toContain('dup.normalized_name = ep.normalized_name');
  });

  it('syncs participant access from payer, lot shares, bag allocations, and bag buyers', () => {
    expect(finalAccessSection).toContain("SELECT p_payer_id AS person_id");
    expect(finalAccessSection).toContain("lot->'shares'");
    expect(finalAccessSection).toContain("lot->'bagAllocations'");
    expect(finalAccessSection).toContain("allocation->'participants'");
    expect(finalAccessSection).toContain("lot->'bags'");
    expect(finalAccessSection).toContain("bag->'buyers'");
    expect(finalAccessSection).toContain('order_participant_people_for_order');
    expect(finalAccessSection).toContain("fee->>'allocationType' IN ('specific_person')");
    expect(finalAccessSection).toContain("value->>'status' IN ('paid', 'partial')");
  });

  it('updates order policies to use the PIN-free access helper', () => {
    expect(finalAccessSection).toContain('CREATE OR REPLACE FUNCTION public.get_my_participant_orders()');
    expect(finalAccessSection).toContain('USING (public.is_order_full_viewer(workspace_id, coalesce(owner_id, created_by)))');
    expect(finalAccessSection).toContain('WHERE NOT public.is_order_full_viewer');
  });

  it('shares the full coffee plan only during planning and always restricts private fees and payments', () => {
    const start = schema.lastIndexOf('CREATE OR REPLACE FUNCTION public.get_my_participant_orders()');
    const rpcDefinition = schema.slice(start, schema.indexOf('$;', start) + 3);
    const migration = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261219_shared_planning_coffees.sql'), 'utf8');
    expect(rpcDefinition.trim().replaceAll('\r\n', '\n')).toEqual(migration.trim().replaceAll('\r\n', '\n'));
    expect(rpcDefinition).toContain("o.status = 'planning' AND NOT o.is_archived AS share_plan");
    expect(rpcDefinition).toContain('op.user_id = auth.uid()');
    expect(rpcDefinition).toContain('lp.workspace_id = o.workspace_id');
    expect(rpcDefinition).toContain('CASE WHEN po.share_plan THEN po.lots ELSE');
    expect(rpcDefinition).toContain('CASE WHEN po.share_plan THEN po.goods_total_zar ELSE');
    expect(rpcDefinition).toContain("fee->>'personId' = po.me_id::text");
    expect(rpcDefinition).toContain("share->>'personId' = po.me_id::text");
    expect(rpcDefinition).toContain("buyer->>'personId' = po.me_id::text");
    expect(rpcDefinition).toContain("CASE WHEN po.payer_id = po.me_id THEN po.payer_id ELSE NULL END AS payer_id");
    expect(rpcDefinition).toContain("po.payments ? po.me_id::text THEN jsonb_build_object(po.me_id::text, po.payments -> po.me_id::text)");
  });

  it('checks planning membership, locks the row and compares the original coffee list before saving', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261219_shared_planning_editor.sql'), 'utf8');
    expect(schema.replaceAll('\r\n', '\n')).toContain(sql.trim().replaceAll('\r\n', '\n'));
    expect(sql).toContain('op.order_id = o.id AND op.user_id = auth.uid()');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain("plan.status IS DISTINCT FROM 'planning'");
    expect(sql).toContain('plan.lots IS DISTINCT FROM p_expected');
    expect(sql).toContain('UPDATE public.orders SET lots = p_lots WHERE id = plan.id RETURNING updated_at');
  });

  it('includes nullable list_currency in orders table and get_my_participant_orders projection', () => {
    expect(schema).toContain('list_currency        text,');
    const rpcDefinition = schema.slice(schema.indexOf('CREATE OR REPLACE FUNCTION public.get_my_participant_orders()'));
    expect(rpcDefinition).toContain('list_currency text');
    expect(rpcDefinition).toContain('po.list_currency');
  });
});

describe('shared split permissions', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261219_split_editing.sql'), 'utf8');
  it('mirrors the migration and scopes invite acceptance to one open split', () => {
    expect(schema.replaceAll('\r\n', '\n')).toContain(sql.trim().replaceAll('\r\n', '\n'));
    expect(sql).toContain('id = p_order_id AND split_invite = p_invite');
    expect(sql).toContain("status = 'planning' AND NOT is_archived FOR UPDATE");
    expect(sql).toContain('AND NOT op.joined_split');
    expect(sql).not.toContain('INSERT INTO public.workspace_members');
    expect(sql).toContain('FROM PUBLIC, anon');
  });

  it('keeps payment records outside the shared write path and preserves private fees', () => {
    const edit = sql.slice(sql.indexOf('FUNCTION public.edit_shared_plan'));
    expect(edit).toContain('op.order_id = p_order_id AND op.user_id = auth.uid()');
    expect(edit).toContain("p_patch - ARRAY['name','order_date'");
    expect(edit).not.toContain('payments');
    expect(edit).toContain('next_order.fees || hidden_fees');
    expect(edit).toContain("o.lots IS DISTINCT FROM p_previous->'lots'");
  });
});

it('keeps the private lookup indexed, backfilled and synchronized', () => {
  const migration = readFileSync('supabase/migrations/20261220_order_lookup.sql', 'utf8');
  expect(schema).toContain(migration.trim());
  expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
  expect(migration).toContain('AFTER INSERT OR UPDATE OF workspace_id, payer_id, lots');
  expect(migration).toContain('ON DELETE CASCADE');
  expect(migration).toContain('CROSS JOIN LATERAL public.order_people_flags');
  expect(migration).toContain('FULL JOIN public.order_participant_people');
  expect(migration).toContain('AND x.split_member');
  expect(migration).toContain('AND o.directory_visible');
  expect(migration).toContain("THEN o.goods_total_zar ELSE coalesce((");
  expect(migration).toContain("WHERE buyer->>'personId' = o.person_id::text");
  const access = migration.split('FUNCTION public.can_access_person')[1].split('$$;')[0];
  expect(access).toContain('public.order_people');
  expect(access).toContain('op.user_id = auth.uid()');
  expect(access).not.toMatch(/lots|jsonb/);
  expect(migration.indexOf('NOT p_active_only OR NOT o.is_archived')).toBeLessThan(migration.indexOf('jsonb_agg'));
  expect(migration).not.toContain('order_includes_person');
});
