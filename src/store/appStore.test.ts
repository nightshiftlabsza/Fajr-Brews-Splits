/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order, Person } from '../types';
import {
  clearStartupSnapshot,
  readStartupSnapshot,
  saveStartupSnapshot,
  type StartupSnapshot,
} from '../lib/startupSnapshot';

const testLocalStorage = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: testLocalStorage,
  configurable: true,
  writable: true,
});
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'localStorage', {
    value: testLocalStorage,
    configurable: true,
    writable: true,
  });
}

type QueryResult = {
  data: unknown;
  error: { message: string; code?: string } | null;
};

type StoreTestConfig = {
  session?: { user?: { id: string; email?: string | null; user_metadata?: { full_name?: string } } } | null;
  getSession?: () => Promise<{ data: { session: unknown }; error?: unknown }>;
  workspaceMember?: QueryResult;
  linkResolution?: QueryResult;
  people?: QueryResult | Promise<QueryResult>;
  orders?: QueryResult;
  sharedOrders?: QueryResult;
  roasters?: QueryResult;
  userSettings?: QueryResult;
  roasterInsert?: QueryResult;
  roasterUpdate?: QueryResult;
  orderUpdate?: QueryResult;
  orderInsert?: QueryResult;
  orderDelete?: QueryResult;
  logoUploadError?: { message: string; code?: string } | null;
};

function makeAwaitable<T>(result: Promise<T> | T) {
  const promise = Promise.resolve(result);
  return {
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
}

function createSelectBuilder(result: QueryResult | Promise<QueryResult>) {
  const builder: {
    eq: ReturnType<typeof vi.fn>;
    or: ReturnType<typeof vi.fn>;
    order: ReturnType<typeof vi.fn>;
    maybeSingle: ReturnType<typeof vi.fn>;
    single: ReturnType<typeof vi.fn>;
  } = {
    eq: vi.fn(),
    or: vi.fn(),
    order: vi.fn(),
    maybeSingle: vi.fn(),
    single: vi.fn(),
  };

  builder.eq.mockImplementation(() => builder);
  builder.or.mockImplementation(() => builder);
  builder.order.mockImplementation(() => makeAwaitable(result));
  builder.maybeSingle.mockImplementation(() => makeAwaitable(result));
  builder.single.mockImplementation(() => makeAwaitable(result));

  return builder;
}

function createSupabaseMock(config: StoreTestConfig) {
  const workspaceMember = config.workspaceMember ?? { data: null, error: null };
  const linkResolution = config.linkResolution ?? {
    data: { status: 'none', linkedPersonId: null, matchedBy: null, person: null, candidates: [] },
    error: null,
  };
  const people = config.people ?? { data: [], error: null };
  const orders = config.orders ?? { data: [], error: null };
  const roasters = config.roasters ?? { data: [], error: null };
  const userSettings = config.userSettings ?? {
    data: null,
    error: {
      code: 'PGRST116',
      message: 'No rows found',
    },
  };
  const roasterInsert = config.roasterInsert ?? { data: null, error: null };
  const roasterUpdate = config.roasterUpdate ?? { data: null, error: null };
  const orderUpdate = config.orderUpdate ?? { data: null, error: null };
  const orderInsert = config.orderInsert ?? { data: null, error: null };
  const orderDelete = config.orderDelete ?? { data: null, error: null };
  const orderUpdateMock = vi.fn().mockImplementation(() => ({
    eq: vi.fn().mockResolvedValue(orderUpdate),
  }));
  const orderDeleteMock = vi.fn().mockImplementation(() => ({
    eq: vi.fn().mockResolvedValue(orderDelete),
  }));
  const orderInsertMock = vi.fn().mockImplementation((payload: any) => ({
    select: vi.fn().mockReturnValue(Array.isArray(payload)
      ? { data: payload.map(row => ({ ...row, created_at: '2026-08-15', updated_at: '2026-08-15' })), error: orderInsert.error }
      : {
      single: vi.fn().mockImplementation(() => {
        if (orderInsert.error) {
          return Promise.resolve(orderInsert);
        }
        const row = orderInsert.data ?? {
          id: payload.id || `order-${Math.random().toString(36).slice(2, 8)}`,
          workspace_id: payload.workspace_id,
          name: payload.name,
          order_date: payload.order_date,
          status: payload.status,
          roaster_id: payload.roaster_id,
          roaster_snapshot: payload.roaster_snapshot,
          payer_id: payload.payer_id,
          payer_bank: payload.payer_bank,
          reference_template: payload.reference_template,
          payer_note: payload.payer_note,
          goods_total_zar: String(payload.goods_total_zar ?? 0),
          lots: payload.lots,
          fees: payload.fees,
          payments: payload.payments,
          is_archived: payload.is_archived,
          owner_id: payload.owner_id,
          created_by: payload.created_by,
          created_at: '2026-08-15T08:00:00.000Z',
          updated_at: '2026-08-15T08:00:00.000Z',
        };
        return Promise.resolve({ data: row, error: null });
      }),
    }),
  }));

  const storageApi = {
    upload: vi.fn().mockResolvedValue({ error: config.logoUploadError ?? null }),
    remove: vi.fn().mockResolvedValue({ error: null }),
    getPublicUrl: vi.fn().mockReturnValue({ data: { publicUrl: 'https://example.com/logo.png' } }),
  };

  return {
    auth: {
      getSession: config.getSession
        ? vi.fn().mockImplementation(config.getSession)
        : vi.fn().mockResolvedValue({ data: { session: config.session ?? null } }),
      signUp: vi.fn().mockResolvedValue({ error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    rpc: vi.fn().mockImplementation((name: string) => {
      if (name === 'get_my_shared_orders') return Promise.resolve(config.sharedOrders);
      if (name === 'resolve_my_person_link') {
        return Promise.resolve(linkResolution);
      }

      return Promise.resolve({ data: null, error: null });
    }),
    storage: {
      from: vi.fn().mockReturnValue(storageApi),
    },
    from: vi.fn().mockImplementation((table: string) => {
      if (table === 'workspace_members') {
        return {
          select: vi.fn().mockImplementation(() => createSelectBuilder(workspaceMember)),
        };
      }

      if (table === 'people') {
        return {
          select: vi.fn().mockImplementation(() => createSelectBuilder(people)),
          insert: vi.fn().mockImplementation((payload: any) => ({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockImplementation(() => {
                const row = {
                  id: `person-${Math.random().toString(36).slice(2, 8)}`,
                  workspace_id: payload.workspace_id,
                  name: payload.name,
                  phone: payload.phone ?? null,
                  email: payload.email ?? null,
                  note: payload.note ?? null,
                  created_at: '2026-03-18T00:00:00.000Z',
                  updated_at: '2026-03-18T00:00:00.000Z',
                };
                return Promise.resolve({ data: row, error: null });
              }),
            }),
          })),
        };
      }

      if (table === 'orders') {
        return {
          select: vi.fn().mockImplementation(() => createSelectBuilder(orders)),
          update: orderUpdateMock,
          insert: orderInsertMock,
          delete: orderDeleteMock,
        };
      }

      if (table === 'user_settings') {
        return {
          select: vi.fn().mockImplementation(() => createSelectBuilder(userSettings)),
          upsert: vi.fn().mockResolvedValue({ error: null }),
        };
      }

      if (table === 'roasters') {
        return {
          select: vi.fn().mockImplementation(() => createSelectBuilder(roasters)),
          insert: vi.fn().mockImplementation((payload: any) => ({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockImplementation(() => {
                if (roasterInsert.data || roasterInsert.error) {
                  return Promise.resolve(roasterInsert);
                }
                const row = {
                  id: `roaster-${Math.random().toString(36).slice(2, 8)}`,
                  workspace_id: payload.workspace_id,
                  name: payload.name,
                  logo_path: payload.logo_path ?? null,
                  logo_url: payload.logo_url ?? null,
                  created_at: '2026-03-18T00:00:00.000Z',
                  updated_at: '2026-03-18T00:00:00.000Z',
                };
                return Promise.resolve({ data: row, error: null });
              }),
            }),
          })),
          update: vi.fn().mockImplementation(() => ({
            eq: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue(roasterUpdate),
              }),
            }),
          })),
        };
      }

      throw new Error(`Unexpected table mock: ${table}`);
    }),
    channel: vi.fn().mockReturnValue({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
      unsubscribe: vi.fn(),
    }),
    removeChannel: vi.fn(),
    __mocks: {
      orderUpdate: orderUpdateMock,
    },
  };
}

const storePeople: Person[] = [
  {
    id: 'person-1',
    workspaceId: 'workspace-1',
    name: 'Abdul',
    createdAt: '2026-03-18T00:00:00.000Z',
    updatedAt: '2026-03-18T00:00:00.000Z',
  },
];

function makeStoreOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: overrides.id || 'order-1',
    workspaceId: 'workspace-1',
    name: overrides.name || 'Saved Order',
    orderDate: overrides.orderDate || '2026-03-18',
    roasterId: overrides.roasterId ?? null,
    roasterSnapshot: overrides.roasterSnapshot ?? null,
    payerId: overrides.payerId ?? 'person-1',
    payerBank: overrides.payerBank ?? { bankName: '', accountNumber: '', beneficiary: '' },
    referenceTemplate: overrides.referenceTemplate || 'FAJR-{ORDER}-{NAME}',
    goodsTotalZar: overrides.goodsTotalZar ?? 240,
    lots: overrides.lots ?? [
      {
        id: 'lot-1',
        name: 'Pastel Hour',
        foreignPricePerBag: 20,
        gramsPerBag: 250,
        quantity: 1,
        shares: [{ id: 'share-1', personId: 'person-1', shareGrams: 250, bagIndex: 0 }],
        bagAllocations: [
          {
            id: 'bag-1',
            bagIndex: 0,
            mode: 'single',
            participants: [{ id: 'participant-1', personId: 'person-1', shareGrams: 250, sourceShareId: 'share-1' }],
          },
        ],
      },
    ],
    fees: overrides.fees ?? [],
    payments: overrides.payments ?? {},
    status: overrides.status ?? (overrides.isArchived ? 'archived' : 'planning'),
    isArchived: overrides.isArchived ?? true,
    ownerId: overrides.ownerId,
    createdBy: overrides.createdBy,
    createdAt: overrides.createdAt || '2026-03-18T00:00:00.000Z',
    updatedAt: overrides.updatedAt || '2026-03-18T00:00:00.000Z',
  };
}

async function loadStore(config: StoreTestConfig = {}) {
  const supabase = createSupabaseMock(config);

  vi.doMock('../lib/supabase', () => ({
    WORKSPACE_ID: 'workspace-1',
    supabase,
  }));

  const { useAppStore } = await import('./appStore');
  return { useAppStore, supabase };
}

afterEach(() => {
  clearStartupSnapshot(localStorage);
  try {
    localStorage.clear();
  } catch {
    // ignore
  }
  vi.resetModules();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('appStore.signUp', () => {
  it.each([true, false])('reports whether signup issued a session (%s)', async (signedIn) => {
    const { useAppStore, supabase } = await loadStore();
    supabase.auth.signUp.mockResolvedValue({ data: { session: signedIn ? { user: { id: 'new' } } : null }, error: null });
    const result = await useAppStore.getState().signUp('new@example.com', 'test-password', 'New');
    expect(result).toEqual({ error: null, signedIn });
  });

  it('keeps signup failures distinct from confirmation requests', async () => {
    const { useAppStore, supabase } = await loadStore();
    supabase.auth.signUp.mockResolvedValue({ error: new Error('Already registered') });
    expect(await useAppStore.getState().signUp('new@example.com', 'test-password', 'New'))
      .toEqual({ error: 'Already registered', signedIn: false });
  });
});

describe('appStore.initialize', () => {
  it('does not trigger the blocking loader during silent reinitialization', async () => {
    const { useAppStore } = await loadStore();

    useAppStore.setState({ isInitialized: true, isLoading: false });

    const initializePromise = useAppStore.getState().initialize({ silent: true });
    expect(useAppStore.getState().isLoading).toBe(false);

    await initializePromise;

    expect(useAppStore.getState().isInitialized).toBe(true);
    expect(useAppStore.getState().isLoading).toBe(false);
  });

  it('still shows the blocking loader during the first initialize pass', async () => {
    const { useAppStore } = await loadStore();

    useAppStore.setState({ isInitialized: false, isLoading: false });

    const initializePromise = useAppStore.getState().initialize();
    expect(useAppStore.getState().isLoading).toBe(true);

    await initializePromise;

    expect(useAppStore.getState().isInitialized).toBe(true);
    expect(useAppStore.getState().isLoading).toBe(false);
  });

  it('marks the roaster backend ready when member roasters load successfully', async () => {
    const { useAppStore } = await loadStore({
      session: { user: { id: 'user-1', email: 'owner@example.com' } },
      workspaceMember: { data: { role: 'owner' }, error: null },
      roasters: {
        data: [
          {
            id: 'roaster-1',
            workspace_id: 'workspace-1',
            name: 'Father Coffee',
            logo_path: null,
            logo_url: null,
            created_at: '2026-03-18T00:00:00.000Z',
            updated_at: '2026-03-18T00:00:00.000Z',
          },
        ],
        error: null,
      },
    });

    await useAppStore.getState().initialize();

    expect(useAppStore.getState().roasterFeatureStatus).toBe('ready');
    expect(useAppStore.getState().roasterFeatureMessage).toBeNull();
    expect(useAppStore.getState().roasters).toHaveLength(1);
  });

  it('distinguishes an empty roaster list from a broken backend', async () => {
    const { useAppStore } = await loadStore({
      session: { user: { id: 'user-1', email: 'owner@example.com' } },
      workspaceMember: { data: { role: 'owner' }, error: null },
      roasters: { data: [], error: null },
    });

    await useAppStore.getState().initialize();

    expect(useAppStore.getState().roasterFeatureStatus).toBe('empty');
    expect(useAppStore.getState().roasterFeatureMessage).toBeNull();
    expect(useAppStore.getState().roasters).toEqual([]);
  });

  it('keeps startup working and marks roasters unavailable when the table is missing', async () => {
    const { useAppStore } = await loadStore({
      session: { user: { id: 'user-1', email: 'owner@example.com' } },
      workspaceMember: { data: { role: 'owner' }, error: null },
      roasters: {
        data: null,
        error: {
          code: 'PGRST205',
          message: "Could not find the table 'public.roasters' in the schema cache",
        },
      },
    });

    await useAppStore.getState().initialize();

    expect(useAppStore.getState().accessStatus).toBe('member');
    expect(useAppStore.getState().roasterFeatureStatus).toBe('unavailable');
    expect(useAppStore.getState().roasterFeatureMessage).toBe('Roasters are unavailable because the Supabase roaster migration has not been applied yet.');
    expect(useAppStore.getState().roasters).toEqual([]);
    expect(useAppStore.getState().error).toBeNull();
  });

  it('requests people, orders, roasters, and settings concurrently during owner initialization', async () => {
    let resolvePeople!: (val: QueryResult) => void;
    const peoplePromise = new Promise<QueryResult>((resolve) => {
      resolvePeople = resolve;
    });

    const { useAppStore, supabase } = await loadStore({
      session: { user: { id: 'user-1', email: 'owner@example.com' } },
      workspaceMember: { data: { role: 'owner' }, error: null },
      people: peoplePromise,
    });

    const initializePromise = useAppStore.getState().initialize();

    // Allow microtasks to run so session & workspace check complete and parallel queries launch
    await new Promise((resolve) => setTimeout(resolve, 20));

    const queriedTables = supabase.from.mock.calls.map(([table]: [string]) => table);
    expect(queriedTables).toContain('people');
    expect(queriedTables).toContain('orders');
    expect(queriedTables).toContain('roasters');
    expect(queriedTables).toContain('user_settings');

    resolvePeople({ data: [], error: null });
    await initializePromise;
  });

  it('fails startup and sets error when people query fails', async () => {
    const { useAppStore } = await loadStore({
      session: { user: { id: 'user-1', email: 'owner@example.com' } },
      workspaceMember: { data: { role: 'owner' }, error: null },
      people: {
        data: null,
        error: {
          code: 'PGRST500',
          message: 'Database query failed for people',
        },
      },
    });

    await useAppStore.getState().initialize();

    expect(useAppStore.getState().error).toBe('Error: Database query failed for people');
    expect(useAppStore.getState().isLoading).toBe(false);
    expect(useAppStore.getState().isInitialized).toBe(true);
  });

  it('fails startup and sets error when user settings fails with non-PGRST116 error', async () => {
    const { useAppStore } = await loadStore({
      session: { user: { id: 'user-1', email: 'owner@example.com' } },
      workspaceMember: { data: { role: 'owner' }, error: null },
      userSettings: {
        data: null,
        error: {
          code: 'PGRST500',
          message: 'Permission denied on user_settings',
        },
      },
    });

    await useAppStore.getState().initialize();

    expect(useAppStore.getState().error).toBe('Error: Permission denied on user_settings');
    expect(useAppStore.getState().isLoading).toBe(false);
    expect(useAppStore.getState().isInitialized).toBe(true);
  });
});

describe('shared planning orders', () => {
  it('keeps the split invite through email confirmation without passing unrelated URL parameters', async () => {
    const { useAppStore, supabase } = await loadStore();
    const original = window.location.href;
    try {
      window.history.replaceState({}, '', '/?joinOrder=split&invite=token&extra=ignored');
      await useAppStore.getState().signUp('friend@example.com', 'test-only', 'Friend');
      const redirect = new URL(supabase.auth.signUp.mock.calls[0][0].options.emailRedirectTo);
      expect(redirect.search).toBe('?joinOrder=split&invite=token');
    } finally {
      window.history.replaceState({}, '', original);
    }
  });

  it('opens a joined split without workspace membership and sends only the edited fields', async () => {
    const { useAppStore, supabase } = await loadStore({
      session: { user: { id: 'friend-5', email: 'friend@example.com' } },
      linkResolution: { data: { status: 'linked', linkedPersonId: 'p5' }, error: null },
      sharedOrders: {
        data: [{
          id: 'split', workspace_id: 'workspace-1', name: 'Coffee', order_date: '2026-12-19',
          status: 'planning', shared_plan: true, lots: [], fees: [], payments: {}, goods_total_zar: 0,
          payer_bank: { bankName: 'FNB' }, payer_id: 'p5',
          split_people: [{ id: 'p5', workspace_id: 'workspace-1', name: 'Friend' }],
        }],
        error: null,
      },
    });
    await useAppStore.getState().joinOrder('split', 'invite');
    expect(supabase.rpc).toHaveBeenCalledWith('accept_split_invite', { p_order_id: 'split', p_invite: 'invite' });
    expect(useAppStore.getState()).toMatchObject({
      accessStatus: 'participant', currentOrderId: 'split',
      orders: [{ sharedPlan: true, payerBank: { bankName: 'FNB' } }],
      people: [{ id: 'p5' }],
    });
    await useAppStore.getState().refreshParticipantPlans();
    expect(supabase.rpc).toHaveBeenCalledWith('get_my_shared_orders');
    expect(supabase.rpc).toHaveBeenCalledWith('get_my_shared_orders', { p_active_only: true });
    await useAppStore.getState().updateOrder('split', { name: 'Friends coffee' });
    expect(supabase.rpc).toHaveBeenCalledWith('edit_shared_plan', {
      p_order_id: 'split', p_patch: { name: 'Friends coffee' }, p_previous: {},
    });
  });
});

describe('appStore.updateOrder integrity', () => {

  it('waits for the server and saves only the coffee plan against the version shown', async () => {
    const { useAppStore, supabase } = await loadStore();
    const plan = { ...makeStoreOrder({ isArchived: false }), participantView: true };
    useAppStore.setState({ orders: [plan] });
    const lots = plan.lots.map(lot => ({ ...lot, name: 'Seventh coffee' }));
    const savedAt = '2026-12-19T11:00:00Z';
    supabase.rpc.mockResolvedValueOnce({ data: savedAt, error: null });
    const pending = useAppStore.getState().updateOrder(plan.id, { lots }, plan.lots);
    expect(useAppStore.getState().orders[0]).toEqual(plan);
    await pending;
    expect(supabase.rpc).toHaveBeenCalledWith('save_planning_coffees', {
      p_order_id: plan.id, p_expected: plan.lots, p_lots: lots,
    });
    expect(useAppStore.getState().orders[0]).toEqual({ ...plan, lots, updatedAt: savedAt });
    expect(supabase.__mocks.orderUpdate).not.toHaveBeenCalled();
  });

  it('rejects unconfirmed saves, stale splits and participant payment edits', async () => {
    const { useAppStore, supabase } = await loadStore();
    const plan = { ...makeStoreOrder({ isArchived: false }), participantView: true };
    useAppStore.setState({ orders: [plan] });
    const save = () => useAppStore.getState().updateOrder(plan.id, { lots: [] }, plan.lots);
    await expect(save()).rejects.toThrow('did not confirm');
    supabase.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Plan changed' } });
    await expect(save()).rejects.toThrow('Plan changed');
    await expect(useAppStore.getState().updateOrder(plan.id, { payments: {} })).rejects.toThrow('organiser');
    expect(useAppStore.getState().orders).toEqual([plan]);
    expect(supabase.__mocks.orderUpdate).not.toHaveBeenCalled();
  });

  it('rejects destructive archived-order writes before local state or Supabase are touched', async () => {
    const { useAppStore, supabase } = await loadStore();
    const archivedOrder = makeStoreOrder({ id: 'archived-order', isArchived: true });
    const currentDraft = makeStoreOrder({ id: 'current-draft', name: 'Current Draft', isArchived: false });

    useAppStore.setState({
      people: storePeople,
      orders: [archivedOrder, currentDraft],
      currentOrderId: currentDraft.id,
    });

    await expect(useAppStore.getState().updateOrder('archived-order', { lots: [] }))
      .rejects.toThrow('Saved orders must keep at least one coffee lot.');

    expect(useAppStore.getState().orders).toEqual([archivedOrder, currentDraft]);
    expect(useAppStore.getState().currentOrderId).toBe('current-draft');
    expect(supabase.__mocks.orderUpdate).not.toHaveBeenCalled();
  });

  it('saves a roast date on a coffee after the order is locked or finished, changing nothing else', async () => {
    const { useAppStore, supabase } = await loadStore();
    const locked = { ...makeStoreOrder({ id: 'locked-order', isArchived: false }), status: 'locked' as const };
    const finished = makeStoreOrder({ id: 'finished-order', isArchived: true });
    useAppStore.setState({ people: storePeople, orders: [locked, finished] });

    for (const order of [locked, finished]) {
      await useAppStore.getState().saveCoffeeStickerDetails(order.id, 'lot-1', {
        roastDate: '2026-12-20', country: 'Colombia', tastingNotes: ['Cherry'],
      });
      const saved = useAppStore.getState().orders.find((candidate) => candidate.id === order.id);
      expect(saved?.lots[0]).toMatchObject({ roastDate: '2026-12-20', country: 'Colombia', tastingNotes: ['Cherry'] });
      expect(saved?.lots[0].gramsPerBag).toBe(order.lots[0].gramsPerBag);
      expect(saved?.status).toBe(order.status);
    }
    expect(supabase.__mocks.orderUpdate).toHaveBeenCalledTimes(2);
    await expect(useAppStore.getState().saveCoffeeStickerDetails('locked-order', 'missing', {}))
      .rejects.toThrow('no longer in the order');
  });

  it('saves sticker details on an open order only against the coffees it was shown', async () => {
    const { useAppStore, supabase } = await loadStore();
    const plan = makeStoreOrder({ isArchived: false });
    useAppStore.setState({ people: storePeople, orders: [plan] });
    supabase.rpc.mockResolvedValueOnce({ data: '2026-12-19T11:00:00Z', error: null });
    await useAppStore.getState().saveCoffeeStickerDetails(plan.id, plan.lots[0].id, { roastDate: '2026-12-20' });
    expect(supabase.rpc).toHaveBeenCalledWith('save_planning_coffees', {
      p_order_id: plan.id, p_expected: plan.lots,
      p_lots: plan.lots.map((lot, index) => (index === 0 ? { ...lot, roastDate: '2026-12-20' } : lot)),
    });
    expect(supabase.__mocks.orderUpdate).not.toHaveBeenCalled();
  });

  it('updates the targeted archived order without using or changing the current draft', async () => {
    const { useAppStore, supabase } = await loadStore();
    const archivedOrder = makeStoreOrder({ id: 'archived-order', isArchived: true });
    const currentDraft = makeStoreOrder({ id: 'current-draft', name: 'Current Draft', isArchived: false });

    useAppStore.setState({
      people: storePeople,
      orders: [currentDraft, archivedOrder],
      currentOrderId: currentDraft.id,
    });

    await useAppStore.getState().updateOrder('archived-order', {
      name: 'Corrected Saved Order',
      isArchived: true,
    });

    const state = useAppStore.getState();
    expect(state.currentOrderId).toBe('current-draft');
    expect(state.orders.find((order) => order.id === 'current-draft')).toEqual(currentDraft);
    expect(state.orders.find((order) => order.id === 'archived-order')).toEqual(expect.objectContaining({
      id: 'archived-order',
      name: 'Corrected Saved Order',
      isArchived: true,
      lots: [
        expect.objectContaining({
          id: 'lot-1',
          bags: [
            expect.objectContaining({
              buyers: [expect.objectContaining({ personId: 'person-1', grams: 250 })],
            }),
          ],
        }),
      ],
    }));
    expect(supabase.__mocks.orderUpdate).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Corrected Saved Order',
      is_archived: true,
      lots: expect.any(Array),
    }));
  });
});

describe('appStore roaster actions', () => {
  it('creates a roaster successfully without a logo', async () => {
    const { useAppStore } = await loadStore({
      roasterInsert: {
        data: {
          id: 'roaster-2',
          workspace_id: 'workspace-1',
          name: 'Rosetta',
          logo_path: null,
          logo_url: null,
          created_at: '2026-03-18T00:00:00.000Z',
          updated_at: '2026-03-18T00:00:00.000Z',
        },
        error: null,
      },
    });

    useAppStore.setState({
      accessStatus: 'member',
      roasterFeatureStatus: 'empty',
      roasterFeatureMessage: null,
      roasters: [],
    });

    const roaster = await useAppStore.getState().createRoaster({ name: 'Rosetta', logoFile: null });

    expect(roaster.name).toBe('Rosetta');
    expect(useAppStore.getState().roasterFeatureStatus).toBe('ready');
    expect(useAppStore.getState().roasters.map((entry) => entry.name)).toContain('Rosetta');
  });

  it('rejects duplicate roasters before hitting Supabase', async () => {
    const { useAppStore } = await loadStore();

    useAppStore.setState({
      accessStatus: 'member',
      roasterFeatureStatus: 'ready',
      roasters: [
        {
          id: 'roaster-1',
          workspaceId: 'workspace-1',
          name: 'Father Coffee',
          createdAt: '2026-03-18T00:00:00.000Z',
          updatedAt: '2026-03-18T00:00:00.000Z',
        },
      ],
    });

    await expect(useAppStore.getState().createRoaster({ name: ' Father   Coffee ', logoFile: null }))
      .rejects
      .toThrow('A roaster named "Father Coffee" already exists.');
  });

  it('normalizes a missing roasters table into a friendly admin message', async () => {
    const { useAppStore } = await loadStore({
      roasterInsert: {
        data: null,
        error: {
          code: 'PGRST205',
          message: "Could not find the table 'public.roasters' in the schema cache",
        },
      },
    });

    useAppStore.setState({
      accessStatus: 'member',
      roasterFeatureStatus: 'empty',
      roasterFeatureMessage: null,
    });

    await expect(useAppStore.getState().createRoaster({ name: 'Rosetta', logoFile: null }))
      .rejects
      .toThrow('Roaster saving is not available yet because the database migration has not been applied.');

    expect(useAppStore.getState().roasterFeatureStatus).toBe('unavailable');
    expect(useAppStore.getState().roasterFeatureMessage).toBe('Roaster saving is not available yet because the database migration has not been applied.');
  });

  it('keeps the roaster row when logo upload fails and surfaces a friendly warning', async () => {
    const { useAppStore, supabase } = await loadStore({
      roasterInsert: {
        data: {
          id: 'roaster-3',
          workspace_id: 'workspace-1',
          name: 'Rosetta',
          logo_path: null,
          logo_url: null,
          created_at: '2026-03-18T00:00:00.000Z',
          updated_at: '2026-03-18T00:00:00.000Z',
        },
        error: null,
      },
      logoUploadError: {
        message: 'Bucket not found: roaster-logos',
      },
    });

    useAppStore.setState({
      accessStatus: 'member',
      roasterFeatureStatus: 'empty',
      roasterFeatureMessage: null,
      roasters: [],
    });

    const roaster = await useAppStore.getState().createRoaster({
      name: 'Rosetta',
      logoFile: new File(['logo'], 'logo.png', { type: 'image/png' }),
    });

    const storageApi = supabase.storage.from('roaster-logos') as { upload: ReturnType<typeof vi.fn> };
    expect(storageApi.upload).toHaveBeenCalledWith(
      expect.stringContaining('/roasters/roaster-3/'),
      expect.any(File),
      expect.objectContaining({ upsert: false }),
    );
    expect(roaster.name).toBe('Rosetta');
    expect(roaster.logoUrl).toBeUndefined();
    expect(useAppStore.getState().roasters).toHaveLength(1);
    expect(useAppStore.getState().roasterFeatureMessage).toBe(
      'The roaster was saved, but the logo could not be added because logo storage is not set up yet.',
    );
  });
});

describe('appStore Realtime JSONB Hydration & Data Integrity', () => {
  it('correctly hydrates stringified JSONB columns delivered by Supabase Realtime', async () => {
    let realtimeCallback: ((payload: unknown) => void) | null = null;

    const { useAppStore, supabase } = await loadStore();
    const channelObj: any = {
      on: vi.fn().mockImplementation((event: string, filter: any, callback: any) => {
        if (filter?.table === 'orders') {
          realtimeCallback = callback;
        }
        return channelObj;
      }),
      subscribe: vi.fn().mockImplementation(() => channelObj),
      unsubscribe: vi.fn(),
    };
    (supabase.channel as any).mockReturnValue(channelObj);

    useAppStore.setState({ _realtimeChannel: null, orders: [] });
    useAppStore.getState()._setupRealtime('workspace-1');

    expect(realtimeCallback).toBeTruthy();

    const stringifiedPayload = {
      eventType: 'UPDATE',
      new: {
        id: 'order-realtime-1',
        workspace_id: 'workspace-1',
        name: 'Realtime March Drop',
        order_date: '2026-08-15',
        status: 'planning',
        roaster_id: 'roaster-1',
        roaster_snapshot: JSON.stringify({ id: 'roaster-1', name: 'Father Coffee' }),
        payer_id: 'person-1',
        payer_bank: JSON.stringify({ bankName: 'Investec', accountNumber: '987654321', beneficiary: 'Alice' }),
        reference_template: 'FAJR-{ORDER}-{NAME}',
        payer_note: 'Please pay ASAP',
        goods_total_zar: '1200.0000',
        lots: JSON.stringify([
          {
            id: 'lot-realtime-1',
            name: 'Kenya AA Nyeri',
            foreignPricePerBag: 22,
            gramsPerBag: 250,
            quantity: 2,
            bags: [
              { id: 'bag-1', splitMode: 'full', buyers: [{ id: 'b-1', personId: 'person-1', grams: 250 }] },
              { id: 'bag-2', splitMode: 'full', buyers: [{ id: 'b-2', personId: 'person-2', grams: 250 }] },
            ],
            shares: [
              { id: 'b-1', personId: 'person-1', shareGrams: 250, bagIndex: 0 },
              { id: 'b-2', personId: 'person-2', shareGrams: 250, bagIndex: 1 },
            ],
            bagAllocations: [
              { id: 'bag-1', bagIndex: 0, mode: 'single', participants: [{ id: 'b-1', personId: 'person-1', shareGrams: 250, sourceShareId: 'b-1' }] },
              { id: 'bag-2', bagIndex: 1, mode: 'single', participants: [{ id: 'b-2', personId: 'person-2', shareGrams: 250, sourceShareId: 'b-2' }] },
            ],
          },
        ]),
        fees: JSON.stringify([
          { id: 'fee-1', label: 'Shipping', amountZar: 200, allocationType: 'equal_per_person', personId: null },
        ]),
        payments: JSON.stringify({
          'person-1': { status: 'paid', amountPaid: 700 },
        }),
        is_archived: false,
        created_at: '2026-08-15T08:00:00.000Z',
        updated_at: '2026-08-15T08:30:00.000Z',
      },
      old: { id: 'order-realtime-1' },
    };

    realtimeCallback!(stringifiedPayload);

    const orders = useAppStore.getState().orders;
    expect(orders).toHaveLength(1);
    const order = orders[0];

    // Assert lots, bags, shares, fees, payments, bank, roasterSnapshot are all correctly parsed
    expect(order.lots).toHaveLength(1);
    expect(order.lots[0]!.name).toBe('Kenya AA Nyeri');
    expect(order.lots[0]!.bags).toHaveLength(2);
    expect(order.lots[0]!.bags![0]!.buyers[0]!.personId).toBe('person-1');
    expect(order.fees).toHaveLength(1);
    expect(order.fees[0]!.label).toBe('Shipping');
    expect(order.fees[0]!.amountZar).toBe(200);
    expect(order.payments['person-1']?.status).toBe('paid');
    expect(order.payerBank.bankName).toBe('Investec');
    expect(order.roasterSnapshot?.name).toBe('Father Coffee');
  });

  it('preserves existing valid order state if Realtime payload is corrupted', async () => {
    let realtimeCallback: ((payload: unknown) => void) | null = null;

    const { useAppStore, supabase } = await loadStore();
    const channelObj: any = {
      on: vi.fn().mockImplementation((event: string, filter: any, callback: any) => {
        if (filter?.table === 'orders') {
          realtimeCallback = callback;
        }
        return channelObj;
      }),
      subscribe: vi.fn().mockImplementation(() => channelObj),
      unsubscribe: vi.fn(),
    };
    (supabase.channel as any).mockReturnValue(channelObj);

    const initialOrder = makeStoreOrder({
      id: 'order-existing-1',
      name: 'Existing Safe Order',
      lots: [
        {
          id: 'lot-safe',
          name: 'Panama Geisha',
          foreignPricePerBag: 45,
          gramsPerBag: 250,
          quantity: 1,
          bags: [{ id: 'b-1', splitMode: 'full', buyers: [{ id: 'buy-1', personId: 'person-1', grams: 250 }] }],
          shares: [{ id: 'buy-1', personId: 'person-1', shareGrams: 250, bagIndex: 0 }],
          bagAllocations: [{ id: 'b-1', bagIndex: 0, mode: 'single', participants: [{ id: 'buy-1', personId: 'person-1', shareGrams: 250, sourceShareId: 'buy-1' }] }],
        },
      ],
      fees: [{ id: 'fee-safe', label: 'Air freight', amountZar: 350, allocationType: 'equal_per_person', personId: null }],
    });

    useAppStore.setState({ _realtimeChannel: null, orders: [initialOrder] });
    useAppStore.getState()._setupRealtime('workspace-1');

    // Corrupted payload with invalid JSON
    const corruptedPayload = {
      eventType: 'UPDATE',
      new: {
        id: 'order-existing-1',
        workspace_id: 'workspace-1',
        name: 'Existing Safe Order',
        order_date: '2026-08-15',
        status: 'planning',
        roaster_id: null,
        roaster_snapshot: 'INVALID_JSON_ROASTER',
        payer_id: 'person-1',
        payer_bank: 'INVALID_JSON_BANK',
        reference_template: 'FAJR-{ORDER}-{NAME}',
        goods_total_zar: '1200',
        lots: 'CORRUPTED_JSON_STRING_THAT_CANNOT_BE_PARSED',
        fees: 'CORRUPTED_FEES_STRING',
        payments: 'CORRUPTED_PAYMENTS_STRING',
        is_archived: false,
        created_at: '2026-08-15T08:00:00.000Z',
        updated_at: '2026-08-15T08:35:00.000Z',
      },
      old: { id: 'order-existing-1' },
    };

    realtimeCallback!(corruptedPayload);

    const orders = useAppStore.getState().orders;
    expect(orders).toHaveLength(1);
    const order = orders[0];

    // Assert existing valid lots and fees were preserved, not wiped to []!
    expect(order.lots).toHaveLength(1);
    expect(order.lots[0].name).toBe('Panama Geisha');
    expect(order.fees).toHaveLength(1);
    expect(order.fees[0].label).toBe('Air freight');
  });

  it('updates currentOrderId when the currently selected order is deleted remotely via Realtime', async () => {
    let realtimeCallback: ((payload: any) => void) | null = null;
    const { useAppStore, supabase } = await loadStore();
    const channelObj: any = {
      on: vi.fn().mockImplementation((_event: string, _opts: any, callback: any) => {
        if (_opts?.table === 'orders') realtimeCallback = callback;
        return channelObj;
      }),
      subscribe: vi.fn().mockImplementation(() => channelObj),
      unsubscribe: vi.fn(),
    };
    (supabase.channel as any).mockReturnValue(channelObj);

    const orderA = makeStoreOrder({ id: 'order-a', name: 'Order A', isArchived: false, status: 'planning' });
    const orderB = makeStoreOrder({ id: 'order-b', name: 'Order B', isArchived: false, status: 'planning' });

    useAppStore.setState({
      _realtimeChannel: null,
      orders: [orderA, orderB],
      currentOrderId: 'order-a',
    });

    useAppStore.getState()._setupRealtime('workspace-1');

    expect(realtimeCallback).toBeTruthy();
    realtimeCallback!({
      eventType: 'DELETE',
      old: { id: 'order-a' },
    });

    const state = useAppStore.getState();
    expect(state.orders.map((o) => o.id)).toEqual(['order-b']);
    expect(state.currentOrderId).toBe('order-b');
  });

  describe('M3 Bug Fixes: State Sync, Persistence & Errors', () => {
    it('BUG-ORD-04: realtime UPDATE preserves concurrent remote updates when in-flight local snapshot exists', async () => {
      let realtimeCallback: ((payload: any) => void) | null = null;
      const { useAppStore, supabase } = await loadStore();
      const channelObj: any = {
        on: vi.fn().mockImplementation((_event: string, opts: any, callback: any) => {
          if (opts?.table === 'orders') realtimeCallback = callback;
          return channelObj;
        }),
        subscribe: vi.fn().mockImplementation(() => channelObj),
        unsubscribe: vi.fn(),
      };
      (supabase.channel as any).mockReturnValue(channelObj);

      const baseOrder = makeStoreOrder({
        id: 'order-concurrent-1',
        name: 'Initial Name',
        goodsTotalZar: 500,
        fees: [],
        status: 'planning',
        isArchived: false,
      });

      useAppStore.setState({
        _realtimeChannel: null,
        orders: [baseOrder],
        people: storePeople,
      });
      useAppStore.getState()._setupRealtime('workspace-1');

      let resolveUpdate: (val: any) => void;
      const updatePromise = new Promise((resolve) => {
        resolveUpdate = resolve;
      });
      (supabase.__mocks.orderUpdate as any).mockImplementation(() => ({
        eq: vi.fn().mockReturnValue(updatePromise),
      }));

      const writePromise = useAppStore.getState().patchOrder('order-concurrent-1', { name: 'Local In-Flight Name' });

      expect(useAppStore.getState().orders[0].name).toBe('Local In-Flight Name');

      realtimeCallback!({
        eventType: 'UPDATE',
        new: {
          id: 'order-concurrent-1',
          workspace_id: 'workspace-1',
          name: 'Initial Name',
          order_date: '2026-03-18',
          status: 'planning',
          roaster_id: null,
          roaster_snapshot: null,
          payer_id: 'person-1',
          payer_bank: { bankName: '', accountNumber: '', beneficiary: '' },
          reference_template: 'FAJR-{ORDER}-{NAME}',
          goods_total_zar: '500',
          lots: baseOrder.lots,
          fees: [{ id: 'fee-remote-1', label: 'Remote Courier Fee', amountZar: 150, allocationType: 'equal_per_person', personId: null }],
          payments: {},
          is_archived: false,
          created_at: '2026-03-18T00:00:00.000Z',
          updated_at: '2026-03-18T00:05:00.000Z',
        },
        old: { id: 'order-concurrent-1' },
      });

      const order = useAppStore.getState().orders.find((o) => o.id === 'order-concurrent-1')!;
      expect(order.name).toBe('Local In-Flight Name');
      expect(order.fees).toHaveLength(1);
      expect(order.fees[0].id).toBe('fee-remote-1');
      expect(order.fees[0].label).toBe('Remote Courier Fee');

      resolveUpdate!({ data: null, error: null });
      await writePromise;
    });

    it('BUG-ORD-06 / BUG-ERR-01 / BUG-ERR-02: patchOrder returns Promise, rolls back optimistic state and sets store error on failure', async () => {
      const { useAppStore } = await loadStore({
        orderUpdate: { data: null, error: { message: 'Database connection lost', code: 'PGRST001' } },
      });

      const order1 = makeStoreOrder({
        id: 'order-err-1',
        name: 'Pre-mutation Order Name',
        goodsTotalZar: 400,
      });

      useAppStore.setState({ orders: [order1], people: storePeople, error: null });

      const patchPromise = useAppStore.getState().patchOrder('order-err-1', {
        name: 'Failed Optimistic Name',
        goodsTotalZar: 9999,
      });

      expect(patchPromise).toBeInstanceOf(Promise);
      await expect(patchPromise).rejects.toThrow('Database connection lost');

      const orderAfterRollback = useAppStore.getState().orders.find((o) => o.id === 'order-err-1')!;
      expect(orderAfterRollback.name).toBe('Pre-mutation Order Name');
      expect(orderAfterRollback.goodsTotalZar).toBe(400);

      expect(useAppStore.getState().error).toBe('Database connection lost');
    });

    it('BUG-ERR-03: deleteOrder catches error, surfaces in store error state and throws', async () => {
      const { useAppStore } = await loadStore({
        orderDelete: { data: null, error: { message: 'Delete forbidden by RLS', code: '42501' } },
      });

      const order = makeStoreOrder({ id: 'order-del-err', name: 'Undeletable' });
      useAppStore.setState({ orders: [order], error: null });

      await expect(useAppStore.getState().deleteOrder('order-del-err')).rejects.toThrow('Delete forbidden by RLS');

      expect(useAppStore.getState().error).toBe('Delete forbidden by RLS');
      expect(useAppStore.getState().orders).toHaveLength(1);
    });

    it('BUG-ERR-04: archiveOrder catches error, surfaces in store error state, and rolls back optimistic state', async () => {
      const { useAppStore } = await loadStore({
        orderUpdate: { data: null, error: { message: 'Failed to archive: lock error', code: '500' } },
      });

      const order = makeStoreOrder({
        id: 'order-arch-err',
        name: 'Active Order',
        status: 'planning',
        isArchived: false,
      });

      useAppStore.setState({ orders: [order], error: null });

      await expect(useAppStore.getState().archiveOrder('order-arch-err')).rejects.toThrow('Failed to archive: lock error');

      expect(useAppStore.getState().error).toBe('Failed to archive: lock error');
      const current = useAppStore.getState().orders.find((o) => o.id === 'order-arch-err')!;
      expect(current.status).toBe('planning');
      expect(current.isArchived).toBe(false);
    });

    it('BUG-EDGE-01: importJSON preserves order status and isArchived, and does not overwrite currentOrderId for archived orders', async () => {
      const { useAppStore } = await loadStore();

      const activeOrder = makeStoreOrder({ id: 'active-stay', name: 'Active Working Order', status: 'planning', isArchived: false });
      useAppStore.setState({
        orders: [activeOrder],
        currentOrderId: 'active-stay',
      });

      const backupJSON = JSON.stringify({
        version: '2',
        people: [],
        roasters: [],
        orders: [
          {
            id: 'archived-imported-1',
            name: 'Historical Archive 2025',
            orderDate: '2025-05-10',
            status: 'archived',
            isArchived: true,
            goodsTotalZar: 800,
            lots: [],
            fees: [],
            payments: {},
          },
          {
            id: 'locked-imported-2',
            name: 'Locked Finalizing Batch',
            orderDate: '2026-01-15',
            status: 'locked',
            isArchived: false,
            goodsTotalZar: 1200,
            lots: [],
            fees: [],
            payments: {},
          },
        ],
      });

      await useAppStore.getState().importJSON(backupJSON);

      const orders = useAppStore.getState().orders;
      const importedArchived = orders.find((o) => o.id === 'archived-imported-1');
      expect(importedArchived).toBeDefined();
      expect(importedArchived?.status).toBe('archived');
      expect(importedArchived?.isArchived).toBe(true);

      const importedLocked = orders.find((o) => o.id === 'locked-imported-2');
      expect(importedLocked).toBeDefined();
      expect(importedLocked?.status).toBe('locked');
      expect(importedLocked?.isArchived).toBe(false);

      expect(useAppStore.getState().currentOrderId).toBe('active-stay');
    });

    it('BUG-EDGE-02: importJSON re-import does not duplicate existing orders', async () => {
      const { useAppStore } = await loadStore();

      const backupJSON = JSON.stringify({
        version: '2',
        people: [],
        roasters: [],
        orders: [
          {
            id: 'order-reimport-1',
            name: 'Single Order Backup',
            orderDate: '2026-03-20',
            status: 'planning',
            goodsTotalZar: 500,
            lots: [],
            fees: [],
            payments: {},
          },
        ],
      });

      await useAppStore.getState().importJSON(backupJSON);
      expect(useAppStore.getState().orders.filter((o) => o.name === 'Single Order Backup')).toHaveLength(1);

      await useAppStore.getState().importJSON(backupJSON);
      expect(useAppStore.getState().orders.filter((o) => o.name === 'Single Order Backup')).toHaveLength(1);
    });

    it('BUG-EDGE-03: importJSON remaps bagAllocations participant IDs, restores settings, and restores roaster logoUrl', async () => {
      const { useAppStore } = await loadStore();
      useAppStore.setState({ accessStatus: 'member' });

      const backupJSON = JSON.stringify({
        version: '2',
        settings: {
          theme: 'tokyo',
          themeMode: 'dark',
        },
        people: [
          { id: 'old-p-99', name: 'Zaid Zakariya', email: 'zaid@example.com' },
        ],
        roasters: [
          { id: 'old-r-99', name: 'Rosetta Roastery', logoUrl: 'https://images.example.com/rosetta.png' },
        ],
        orders: [
          {
            id: 'order-bag-alloc-test',
            name: 'Rosetta Order',
            orderDate: '2026-03-25',
            status: 'planning',
            roasterId: 'old-r-99',
            payerId: 'old-p-99',
            goodsTotalZar: 600,
            lots: [
              {
                id: 'lot-1',
                name: 'Kainamui',
                foreignPricePerBag: 25,
                gramsPerBag: 250,
                quantity: 1,
                shares: [{ id: 's-1', personId: 'old-p-99', shareGrams: 250, bagIndex: 0 }],
                bags: [{ id: 'b-1', splitMode: 'full', buyers: [{ id: 'b-1', personId: 'old-p-99', grams: 250 }] }],
                bagAllocations: [
                  {
                    id: 'alloc-1',
                    bagIndex: 0,
                    mode: 'single',
                    participants: [
                      { id: 'part-1', personId: 'old-p-99', shareGrams: 250, sourceShareId: 's-1' },
                    ],
                  },
                ],
              },
            ],
            fees: [],
            payments: {},
          },
        ],
      });

      await useAppStore.getState().importJSON(backupJSON);

      const state = useAppStore.getState();

      expect(state.settings.theme).toBe('tokyo');
      expect(state.settings.themeMode).toBe('dark');

      const roaster = state.roasters.find((r) => r.name === 'Rosetta Roastery');
      expect(roaster).toBeDefined();
      expect(roaster?.logoUrl).toBe('https://images.example.com/rosetta.png');

      const person = state.people.find((p) => p.name === 'Zaid Zakariya');
      expect(person).toBeDefined();
      expect(person?.id).not.toBe('old-p-99');

      const importedOrder = state.orders.find((o) => o.name === 'Rosetta Order')!;
      expect(importedOrder).toBeDefined();
      expect(importedOrder.payerId).toBe(person!.id);

      const alloc = importedOrder.lots[0].bagAllocations?.[0];
      expect(alloc).toBeDefined();
      expect(alloc?.participants[0].personId).toBe(person!.id);
      expect(alloc?.participants[0].personId).not.toBe('old-p-99');
    });
  });

  describe('startup snapshot and instant reopen', () => {
    function makeTestSnapshot(overrides: Partial<StartupSnapshot> = {}): StartupSnapshot {
      return {
        version: 1,
        savedAt: new Date().toISOString(),
        userId: 'user-a',
        user: {
          id: 'user-a',
          email: 'user-a@example.com',
          fullName: 'User A',
        },
        accessStatus: 'member',
        memberRole: 'owner',
        linkedPersonId: 'person-a',
        people: [
          {
            id: 'person-a',
            workspaceId: 'workspace-1',
            name: 'Snapshot Person',
            createdAt: '2026-03-18T00:00:00.000Z',
            updatedAt: '2026-03-18T00:00:00.000Z',
          },
        ],
        orders: [
          makeStoreOrder({
            id: 'order-1',
            name: 'Snapshot Order',
            payerNote: 'Snapshot note',
            goodsTotalZar: 150,
          }),
        ],
        roasters: [],
        roasterFeatureStatus: 'ready',
        settings: {
          theme: 'emerald',
          themeMode: 'light',
        },
        ...overrides,
      };
    }

    it('hydrates snapshot before getSession resolves, then updates with fresh data', async () => {
      const snapshot = makeTestSnapshot();
      saveStartupSnapshot(localStorage, snapshot);

      let resolveSession!: (value: any) => void;
      const sessionPromise = new Promise((resolve) => {
        resolveSession = resolve;
      });

      const { useAppStore } = await loadStore({
        getSession: () => sessionPromise as any,
        workspaceMember: { data: { role: 'owner' }, error: null },
        people: {
          data: [
            {
              id: 'person-fresh',
              workspace_id: 'workspace-1',
              name: 'Fresh Person',
              created_at: '2026-03-18T00:00:00.000Z',
              updated_at: '2026-03-18T00:00:00.000Z',
            },
          ],
          error: null,
        },
        orders: {
          data: [
            {
              id: 'order-fresh',
              workspace_id: 'workspace-1',
              name: 'Fresh Order',
              order_date: '2026-03-19',
              status: 'planning',
              roaster_id: null,
              roaster_snapshot: null,
              payer_id: 'person-fresh',
              payer_bank: { bankName: '', accountNumber: '', beneficiary: '' },
              reference_template: 'FAJR-{ORDER}-{NAME}',
              goods_total_zar: '300',
              lots: [],
              fees: [],
              payments: {},
              is_archived: false,
              created_at: '2026-03-19T00:00:00.000Z',
              updated_at: '2026-03-19T00:00:00.000Z',
            },
          ],
          error: null,
        },
      });

      const initPromise = useAppStore.getState().initialize();

      // Before getSession resolves
      expect(useAppStore.getState().isInitialized).toBe(true);
      expect(useAppStore.getState().isLoading).toBe(false);
      expect(useAppStore.getState().isSyncing).toBe(true);
      expect(useAppStore.getState().people).toHaveLength(1);
      expect(useAppStore.getState().people[0].name).toBe('Snapshot Person');
      expect(useAppStore.getState().orders).toHaveLength(1);
      expect(useAppStore.getState().orders[0].name).toBe('Snapshot Order');

      // Resolve getSession
      resolveSession({
        data: {
          session: {
            user: {
              id: 'user-a',
              email: 'user-a@example.com',
            },
          },
        },
      });

      await initPromise;

      // After resolving
      expect(useAppStore.getState().isSyncing).toBe(false);
      expect(useAppStore.getState().people[0].name).toBe('Fresh Person');
      expect(useAppStore.getState().orders[0].name).toBe('Fresh Order');

      const saved = readStartupSnapshot(localStorage);
      expect(saved).not.toBeNull();
      expect(saved?.orders[0].name).toBe('Fresh Order');
      expect(saved?.people[0].name).toBe('Fresh Person');
    });

    it('clears snapshot and falls through to sign-in when getSession returns no user', async () => {
      saveStartupSnapshot(localStorage, makeTestSnapshot());
      expect(readStartupSnapshot(localStorage)).not.toBeNull();

      const { useAppStore } = await loadStore({
        session: null,
      });

      await useAppStore.getState().initialize();

      expect(readStartupSnapshot(localStorage)).toBeNull();
      expect(useAppStore.getState().user).toBeNull();
      expect(useAppStore.getState().accessStatus).toBe('none');
      expect(useAppStore.getState().isLoading).toBe(false);
      expect(useAppStore.getState().isInitialized).toBe(true);
      expect(useAppStore.getState().orders).toHaveLength(0);
    });

    it('clears snapshot and loads user B data when getSession returns user B', async () => {
      saveStartupSnapshot(localStorage, makeTestSnapshot({ userId: 'user-a' }));

      const { useAppStore } = await loadStore({
        session: {
          user: {
            id: 'user-b',
            email: 'user-b@example.com',
          },
        },
        workspaceMember: { data: { role: 'owner' }, error: null },
        orders: {
          data: [
            {
              id: 'order-b',
              workspace_id: 'workspace-1',
              name: 'User B Order',
              order_date: '2026-03-20',
              status: 'planning',
              roaster_id: null,
              roaster_snapshot: null,
              payer_id: 'person-b',
              payer_bank: { bankName: '', accountNumber: '', beneficiary: '' },
              reference_template: 'FAJR-{ORDER}-{NAME}',
              goods_total_zar: '400',
              lots: [],
              fees: [],
              payments: {},
              is_archived: false,
              created_at: '2026-03-20T00:00:00.000Z',
              updated_at: '2026-03-20T00:00:00.000Z',
            },
          ],
          error: null,
        },
      });

      await useAppStore.getState().initialize();

      expect(useAppStore.getState().user?.id).toBe('user-b');
      expect(useAppStore.getState().orders[0].name).toBe('User B Order');

      const saved = readStartupSnapshot(localStorage);
      expect(saved?.userId).toBe('user-b');
      expect(saved?.orders[0].name).toBe('User B Order');
    });

    it('keeps snapshot data on screen with error set and isSyncing false when refresh fails', async () => {
      saveStartupSnapshot(localStorage, makeTestSnapshot());

      const { useAppStore } = await loadStore({
        session: { user: { id: 'user-a', email: 'user-a@example.com' } },
        workspaceMember: { data: { role: 'owner' }, error: null },
        people: { data: null, error: { message: 'Network offline' } },
      });

      await useAppStore.getState().initialize();

      expect(useAppStore.getState().orders[0].name).toBe('Snapshot Order');
      expect(useAppStore.getState().people[0].name).toBe('Snapshot Person');
      expect(useAppStore.getState().isSyncing).toBe(false);
      expect(useAppStore.getState().error).toBe('Error: Network offline');
      expect(useAppStore.getState().snapshotSavedAt).not.toBeNull();
    });

    it('defers updateOrder called while refresh is in flight until refresh resolves and patches fresh data', async () => {
      const snapshotOrder = makeStoreOrder({
        id: 'order-gated-1',
        name: 'Snapshot Gated Order',
        payerNote: 'Original Note',
        goodsTotalZar: 100,
      });
      saveStartupSnapshot(localStorage, makeTestSnapshot({ orders: [snapshotOrder] }));

      let resolveSession!: (value: any) => void;
      const sessionPromise = new Promise((resolve) => {
        resolveSession = resolve;
      });

      const { useAppStore, supabase } = await loadStore({
        getSession: () => sessionPromise as any,
        workspaceMember: { data: { role: 'owner' }, error: null },
        orders: {
          data: [
            {
              id: 'order-gated-1',
              workspace_id: 'workspace-1',
              name: 'Fresh Server Order',
              order_date: '2026-03-18',
              status: 'planning',
              roaster_id: null,
              roaster_snapshot: null,
              payer_id: 'person-1',
              payer_bank: { bankName: '', accountNumber: '', beneficiary: '' },
              reference_template: 'FAJR-{ORDER}-{NAME}',
              payer_note: 'Original Note',
              goods_total_zar: '250',
              lots: snapshotOrder.lots,
              fees: [],
              payments: {},
              is_archived: false,
              created_at: '2026-03-18T00:00:00.000Z',
              updated_at: '2026-03-18T00:00:00.000Z',
            },
          ],
          error: null,
        },
      });

      const initPromise = useAppStore.getState().initialize();

      // Verified hydrated from snapshot
      expect(useAppStore.getState().orders[0].name).toBe('Snapshot Gated Order');

      // Call updateOrder while refresh is in flight
      const updatePromise = useAppStore.getState().updateOrder('order-gated-1', {
        payerNote: 'Edited while syncing',
      });

      // Supabase update has not been invoked yet
      expect(supabase.__mocks.orderUpdate).not.toHaveBeenCalled();

      // Resolve background refresh
      resolveSession({
        data: {
          session: {
            user: {
              id: 'user-a',
              email: 'user-a@example.com',
            },
          },
        },
      });

      await initPromise;
      await updatePromise;

      // Update was sent to Supabase on top of fresh order
      expect(supabase.__mocks.orderUpdate).toHaveBeenCalled();
      const updatedOrder = useAppStore.getState().orders.find((o) => o.id === 'order-gated-1')!;
      expect(updatedOrder.name).toBe('Fresh Server Order');
      expect(updatedOrder.payerNote).toBe('Edited while syncing');
      expect(updatedOrder.goodsTotalZar).toBe(250);
    });

    it('clears the startup snapshot on signOut', async () => {
      saveStartupSnapshot(localStorage, makeTestSnapshot());
      expect(readStartupSnapshot(localStorage)).not.toBeNull();

      const { useAppStore } = await loadStore({
        session: { user: { id: 'user-a', email: 'user-a@example.com' } },
        workspaceMember: { data: { role: 'owner' }, error: null },
      });

      await useAppStore.getState().signOut();

      expect(readStartupSnapshot(localStorage)).toBeNull();
      expect(useAppStore.getState().snapshotSavedAt).toBeNull();
    });
  });
});

it('projects startup columns, loads only active rows and shares one paged archive request', async () => {
  const { useAppStore, supabase } = await loadStore({
    session: { user: { id: 'u', email: 'user@example.com' } },
    workspaceMember: { data: { role: 'owner' }, error: null },
  });
  await useAppStore.getState().initialize();
  for (const table of ['people', 'orders', 'roasters', 'user_settings']) {
    const index = supabase.from.mock.calls.findIndex(([name]) => name === table);
    const select = supabase.from.mock.results[index].value.select;
    const columns = select.mock.calls[0][0];
    expect(columns).toContain(',');
    expect(columns).not.toMatch(/\*|pin_hash|invite_token/);
    if (table === 'orders') expect(select.mock.results[0].value.eq).toHaveBeenCalledWith('is_archived', false);
  }
  const range = vi.fn().mockResolvedValue({ data: [{
    id: 'old', name: 'Archived', order_date: '2025-01-01', is_archived: true, lots: [], payments: {}, fees: [],
  }], error: null });
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range };
  supabase.from.mockReturnValueOnce(query);
  const load = useAppStore.getState().loadArchives;
  await Promise.all([load(), load()]);
  await load();
  expect(query.eq).toHaveBeenCalledWith('is_archived', true);
  expect(range).toHaveBeenCalledOnce();
  expect(JSON.parse(useAppStore.getState().exportJSON()).orders[0].id).toBe('old');
});

it('does one storage probe and skips identical pagehide snapshots', async () => {
  const spy = vi.spyOn(testLocalStorage, 'setItem');
  const { useAppStore } = await loadStore();
  useAppStore.setState({ user: { id: 'u', email: 'u@example.com' }, accessStatus: 'member' });
  const save = useAppStore.getState().saveSnapshot;
  save();
  save();
  expect(spy.mock.calls.filter(([key]) => key === 'fb_startup_snapshot_v1')).toHaveLength(1);
  useAppStore.setState({ orders: [makeStoreOrder()] });
  save();
  expect(spy.mock.calls.filter(([key]) => key === '__fb_test__')).toHaveLength(1);
  expect(spy.mock.calls.filter(([key]) => key === 'fb_startup_snapshot_v1')).toHaveLength(2);
  spy.mockRestore();
});
