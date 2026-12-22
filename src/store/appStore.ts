import { create } from 'zustand';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { APP_URL, RESET_PASSWORD_PATH } from '../lib/appConfig';
import type { OrderWizardStep } from '../lib/orderWizard';
import { supabase, WORKSPACE_ID } from '../lib/supabase';
import {
  dedupePeopleById,
  mergeConcurrentOrderUpdate,
  mergeOrders,
  sortRoasters,
  mergeOrderPatch,
  sortPeopleByName,
  upsertOrderById,
  upsertPersonById,
  upsertRoasterById,
} from '../lib/storeState';
import { assertCanPersistOrder } from '../lib/orderIntegrity';
import type { StickerCoffeeDetails } from '../lib/stickerSheet';
import { getNextActiveOrderId, getPreferredActiveOrderId, normalizeOrderStatus, syncOrderStatusFlags } from '../lib/orderLifecycle';
import { createRoasterSnapshot, normalizeRoasterName } from '../lib/roasters';
import {
  capString,
  formatImportSummary,
  isValidDatabaseId,
  sanitizeListCurrency,
  validateBackupFileStructure,
  STRING_LIMITS,
  type ImportSummary,
} from '../lib/importValidation';
import {
  clearStartupSnapshot,
  readStartupSnapshot,
  saveStartupSnapshot,
} from '../lib/startupSnapshot';
import type {
  Person,
  Order,
  OrderStatus,
  CoffeeLot,
  Fee,
  PaymentRecord,
  PayerBank,
  RoasterSnapshot,
  AppSettings,
  Theme,
  ThemeMode,
  AccessStatus,
  AuthUser,
  WorkspaceMember,
  DbPerson,
  DbOrder,
  DbRoaster,
  DbWorkspaceMember,
  PersonLinkResolution,
  PersonLinkCandidate,
  PersonMatchReason,
  Roaster,
  RoasterFeatureStatus,
} from '../types';

// ─── Mappers (DB row → App type) ─────────────────────────────

function mapPerson(row: DbPerson): Person {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    phone: row.phone ?? undefined,
    email: row.email ?? undefined,
    note: row.note ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseJsonField<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return (parsed !== null && parsed !== undefined ? parsed : fallback) as T;
    } catch (err) {
      console.warn('parseJsonField: Failed to parse JSON payload', value, err);
      return fallback;
    }
  }
  return value as T;
}

function parseJsonArray<T>(value: unknown, fallback: T[] = []): T[] {
  const parsed = parseJsonField(value, fallback);
  if (Array.isArray(parsed)) {
    return parsed;
  }
  console.warn('parseJsonArray: Expected array but received', typeof parsed, value);
  return fallback;
}

function parseJsonObject<T extends object | null>(value: unknown, fallback: T): T {
  const parsed = parseJsonField(value, fallback);
  if (parsed === null && fallback === null) return null as T;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as T;
  }
  if (parsed === null) return fallback;
  console.warn('parseJsonObject: Expected object but received', typeof parsed, value);
  return fallback;
}

function mapOrder(row: DbOrder, existingOrder?: Order | null): Order {
  const status = normalizeOrderStatus(row.status, row.is_archived);
  const lots = parseJsonArray<CoffeeLot>(row.lots, existingOrder?.lots ?? []);
  const fees = parseJsonArray<Fee>(row.fees, existingOrder?.fees ?? []);
  const payments = parseJsonObject<Record<string, PaymentRecord>>(row.payments, existingOrder?.payments ?? {});
  const payerBank = parseJsonObject<PayerBank>(
    row.payer_bank,
    existingOrder?.payerBank ?? { bankName: '', accountNumber: '', beneficiary: '' },
  );
  const roasterSnapshot = parseJsonObject<RoasterSnapshot | null>(
    row.roaster_snapshot,
    existingOrder?.roasterSnapshot ?? null,
  );

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    orderDate: row.order_date,
    status,
    roasterId: row.roaster_id ?? null,
    roasterSnapshot,
    payerId: row.payer_id,
    payerBank,
    referenceTemplate: row.reference_template,
    payerNote: row.payer_note ?? undefined,
    goodsTotalZar: Number(row.goods_total_zar),
    lots,
    fees,
    payments,
    isArchived: status === 'archived',
    listCurrency: row.list_currency || undefined,
    participantView: row.shared_plan !== undefined,
    sharedPlan: row.shared_plan,
    ownerId: row.owner_id ?? row.created_by ?? undefined,
    createdBy: row.created_by ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRoaster(row: DbRoaster): Roaster {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    logoPath: row.logo_path ?? undefined,
    logoUrl: row.logo_url ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ─── Store Interface ──────────────────────────────────────────

function orderPayload(data: Parameters<AppStore['createOrder']>[0], userId?: string) {
  const initialStatus = normalizeOrderStatus(data.status, data.isArchived ?? false);
  const isArchived = initialStatus === 'archived' || Boolean(data.isArchived);
  const defaultCurrency = safeLocalStorage.getItem('fb_last_list_currency') || 'EUR';
  const listCurrency = data.listCurrency !== undefined ? data.listCurrency : defaultCurrency;
  if (listCurrency) {
    safeLocalStorage.setItem('fb_last_list_currency', listCurrency);
  }
  const insertPayload: Record<string, unknown> = {
    workspace_id: WORKSPACE_ID,
    name: data.name,
    order_date: data.orderDate,
    status: initialStatus,
    roaster_id: data.roasterId,
    roaster_snapshot: data.roasterSnapshot,
    payer_id: data.payerId,
    payer_bank: data.payerBank,
    reference_template: data.referenceTemplate,
    payer_note: data.payerNote || null,
    goods_total_zar: data.goodsTotalZar,
    lots: data.lots,
    fees: data.fees,
    payments: data.payments,
    is_archived: isArchived,
    list_currency: listCurrency ?? null,
    owner_id: userId ?? null,
    created_by: userId ?? null,
  };
  if (data.id) {
    insertPayload.id = data.id;
  }

  return insertPayload;
}

async function insertBackupRows<T>(table: 'people' | 'roasters' | 'orders', rows: Record<string, unknown>[]) {
  const saved: T[] = [];
  async function insert(chunk: Record<string, unknown>[]) {
    const request = async () => {
      const query = supabase.from(table).insert(chunk.length === 1 ? chunk[0] : chunk).select();
      return chunk.length === 1 ? await query.single() : await query;
    };
    const { data, error } = await request().catch((error: unknown) => ({ data: null, error }));
    if (error && table === 'orders' && 'list_currency' in chunk[0] && isListCurrencyColumnMissingError(error)) {
      for (const row of chunk) delete row.list_currency;
      await insert(chunk);
    } else if (error && chunk.length > 1) {
      for (const row of chunk) await insert([row]);
    } else if (!error && data) {
      saved.push(...(Array.isArray(data) ? data : [data]) as T[]);
    }
  }
  for (let i = 0; i < rows.length; i += 100) await insert(rows.slice(i, i + 100));
  return saved;
}

const orderColumns = 'id,workspace_id,name,order_date,status,roaster_id,roaster_snapshot,payer_id,payer_bank,reference_template,payer_note,goods_total_zar,lots,fees,payments,is_archived,list_currency,owner_id,created_by,created_at,updated_at';
async function fetchOrders(userId: string, all: boolean, archived: boolean, start = 0) {
  function query(columns: string) {
    let orders = supabase.from('orders').select<string, DbOrder>(columns)
      .eq('workspace_id', WORKSPACE_ID).eq('is_archived', archived);
    if (!all) orders = orders.or('owner_id.eq.' + userId + ',created_by.eq.' + userId);
    const sorted = orders.order('order_date', { ascending: false });
    return archived ? sorted.order('id').range(start, start + 499) : sorted;
  }
  const result = await query(orderColumns);
  return result.error && isListCurrencyColumnMissingError(result.error)
    ? await query(orderColumns.replace(',list_currency', ''))
    : result;
}

let archiveRequest: Promise<void> | undefined;
let lastSnapshot: unknown[] = [];

interface AppStore {
  archivesLoaded: boolean;
  loadArchives: () => Promise<void>;
  refreshParticipantPlans: () => Promise<boolean>;
  // ── Auth ──────────────────────────────────────────────────
  user: AuthUser | null;
  accessStatus: AccessStatus;
  memberRole: 'owner' | 'admin' | 'member' | null;
  linkedPersonId: string | null;
  linkResolution: PersonLinkResolution;
  workspaceMembers: WorkspaceMember[];

  // ── Data ──────────────────────────────────────────────────
  people: Person[];
  roasters: Roaster[];
  orders: Order[];
  currentOrderId: string | null;
  roasterFeatureStatus: RoasterFeatureStatus;
  roasterFeatureMessage: string | null;

  // ── Settings ──────────────────────────────────────────────
  settings: AppSettings;

  // ── UI ────────────────────────────────────────────────────
  isInitialized: boolean;
  isLoading: boolean;
  isSyncing: boolean;
  error: string | null;
  snapshotSavedAt: string | null;
  sessionUi: {
    orderWizardSteps: Record<string, OrderWizardStep>;
    orderProtectionOpen: Record<string, boolean>;
  };

  // ── Realtime channel ──────────────────────────────────────
  _realtimeChannel: RealtimeChannel | null;

  // ── Auth Actions ──────────────────────────────────────────
  initialize: (options?: { silent?: boolean }) => Promise<void>;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string, fullName: string, phone?: string) => Promise<{ error: string | null; signedIn: boolean }>;
  requestPasswordReset: (email: string) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  confirmPersonLink: (personId: string) => Promise<string | null>;
  dismissLinkResolution: () => void;

  // ── People Actions ────────────────────────────────────────
  addPerson: (data: Omit<Person, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>) => Promise<Person>;
  updatePerson: (id: string, data: Partial<Pick<Person, 'name' | 'phone' | 'email' | 'note'>>) => Promise<void>;
  deletePerson: (id: string) => Promise<void>;

  // ── Roaster Actions ───────────────────────────────────────
  createRoaster: (data: { name: string; logoFile?: File | null; logoUrl?: string | null }) => Promise<Roaster>;
  updateRoaster: (id: string, data: { name?: string; logoFile?: File | null; removeLogo?: boolean }) => Promise<Roaster>;

  // ── Order Actions ─────────────────────────────────────────
  createOrder: (data: Omit<Order, 'id' | 'workspaceId' | 'status' | 'isArchived' | 'createdBy' | 'createdAt' | 'updatedAt'> & { id?: string; status?: OrderStatus; isArchived?: boolean }) => Promise<Order | null>;
  updateOrder: (id: string, data: Partial<Order>, expectedLots?: CoffeeLot[]) => Promise<void>;
  patchOrder: (id: string, data: Partial<Order>) => Promise<void>;
  saveCoffeeStickerDetails: (orderId: string, lotId: string, details: StickerCoffeeDetails) => Promise<void>;
  updateOrderStatus: (id: string, status: OrderStatus) => Promise<void>;
  archiveOrder: (id: string) => Promise<void>;
  deleteOrder: (id: string) => Promise<void>;
  getSplitInvite: (orderId: string) => Promise<string>;
  joinOrder: (orderId: string, invite?: string) => Promise<void>;
  leaveOrder: (orderId: string) => Promise<void>;
  setCurrentOrderId: (id: string | null) => void;
  setOrderWizardStep: (orderId: string, step: OrderWizardStep) => void;
  flushOrderWrites: (orderId: string) => Promise<void>;

  // ── Workspace member actions ──────────────────────────────
  fetchWorkspaceMembers: () => Promise<void>;
  addMemberByEmail: (email: string, role?: 'admin' | 'member') => Promise<string | null>;
  removeMember: (userId: string) => Promise<void>;

  // ── Settings Actions ──────────────────────────────────────
  setTheme: (theme: Theme) => Promise<void>;
  setThemeMode: (mode: ThemeMode) => Promise<void>;
  setLastExportDate: (date: string) => Promise<void>;

  // ── Import/Export ─────────────────────────────────────────
  exportJSON: () => string;
  importJSON: (json: string) => Promise<ImportSummary>;
  saveSnapshot: () => void;

  // ── Internal ──────────────────────────────────────────────
  _setupRealtime: (workspaceId: string) => void;
  _teardownRealtime: () => void;
  _loadSettings: (userId: string) => Promise<void>;
  _saveSettings: (userId: string, settings: Partial<AppSettings>) => Promise<void>;
}

// ─── Safe localStorage (private-browsing guard) ──────────────

const memoryStorage: Map<string, string> = (() => {
  const g = globalThis as unknown as { __fb_memory_storage__?: Map<string, string> };
  if (!g.__fb_memory_storage__) {
    g.__fb_memory_storage__ = new Map<string, string>();
  }
  return g.__fb_memory_storage__;
})();

let probedStorage: Storage | null | undefined;
function getStorage(): Storage | null {
  if (probedStorage === null) return null;
  if (typeof window !== 'undefined') {
    try {
      const storage = window.localStorage;
      if (probedStorage === storage) return storage;
      storage.setItem('__fb_test__', '1');
      storage.removeItem('__fb_test__');
      return probedStorage = storage;
    } catch {
      probedStorage = null;
    }
  }
  return null;
}

export const safeLocalStorage = {
  getItem: (key: string): string | null => {
    try {
      const storage = getStorage();
      if (storage) return storage.getItem(key);
    } catch {
      /* ignore */
    }
    return memoryStorage.get(key) ?? null;
  },
  setItem: (key: string, value: string): void => {
    try {
      const storage = getStorage();
      if (storage) {
        storage.setItem(key, value);
        return;
      }
    } catch {
      /* ignore */
    }
    memoryStorage.set(key, value);
  },
  removeItem: (key: string): void => {
    try {
      const storage = getStorage();
      if (storage) {
        storage.removeItem(key);
      }
    } catch {
      /* ignore */
    }
    memoryStorage.delete(key);
  },
};

function normalizeAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();

  if (
    normalized.includes('networkerror') ||
    normalized.includes('failed to fetch') ||
    normalized.includes('fetch resource')
  ) {
    return 'Fajr Brews could not reach Supabase. Please check that the Supabase project URL and publishable key are correct.';
  }

  return message;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizePhone(phone?: string): string | undefined {
  const trimmed = phone?.trim();
  return trimmed ? trimmed : undefined;
}

function sanitizeLogoFilename(name: string): string {
  const trimmed = name.trim().toLowerCase();
  return trimmed.replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'logo';
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }

  return String(error);
}

function getErrorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }

  return null;
}

function isRoasterBackendUnavailableError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase();
  const code = getErrorCode(error);

  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    message.includes("public.roasters") ||
    message.includes("table 'public.roasters'") ||
    message.includes('relation "public.roasters" does not exist') ||
    message.includes('schema cache')
  );
}

function isListCurrencyColumnMissingError(error: unknown): boolean {
  const code = getErrorCode(error);
  return (
    getErrorMessage(error).toLowerCase().includes('list_currency') &&
    (code === 'PGRST204' || code === '42703' || getErrorMessage(error).toLowerCase().includes('schema cache') || getErrorMessage(error).toLowerCase().includes('does not exist'))
  );
}

function isRoasterDuplicateError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase();
  const code = getErrorCode(error);

  return (
    code === '23505' ||
    message.includes('roasters_workspace_normalized_name_key') ||
    message.includes('duplicate key value')
  );
}

function isRoasterLogoStorageUnavailableError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase();

  return (
    message.includes('roaster-logos') ||
    message.includes('bucket') ||
    message.includes('storage') ||
    message.includes('object not found')
  );
}

function isRoasterPermissionError(error: unknown): boolean {
  const message = getErrorMessage(error).toLowerCase();

  return (
    message.includes('row-level security') ||
    message.includes('permission denied') ||
    message.includes('not allowed')
  );
}

function getRoasterBackendUnavailableMessage(): string {
  return 'Roaster saving is not available yet because the database migration has not been applied.';
}

function normalizeRoasterMutationError(error: unknown, options: { roasterName?: string } = {}): Error {
  if (isRoasterBackendUnavailableError(error)) {
    return new Error(getRoasterBackendUnavailableMessage());
  }

  if (isRoasterDuplicateError(error)) {
    const safeName = options.roasterName?.trim();
    return new Error(safeName ? `A roaster named "${safeName}" already exists.` : 'That roaster already exists.');
  }

  if (isRoasterPermissionError(error)) {
    return new Error('You do not have permission to manage roasters in this workspace.');
  }

  return new Error(getErrorMessage(error));
}

function getRoasterLoadFailureMessage(error: unknown): string {
  if (isRoasterBackendUnavailableError(error)) {
    return 'Roasters are unavailable because the Supabase roaster migration has not been applied yet.';
  }

  if (isRoasterPermissionError(error)) {
    return 'Roasters could not be loaded because this account does not have permission to read them.';
  }

  return 'Roasters could not be loaded right now. Check the Supabase roaster table and policies.';
}

function getRoasterLogoFailureMessage(error: unknown): string {
  if (isRoasterLogoStorageUnavailableError(error)) {
    return 'The roaster was saved, but the logo could not be added because logo storage is not set up yet.';
  }

  if (isRoasterPermissionError(error)) {
    return 'The roaster was saved, but the logo could not be added because logo uploads are not switched on for your account yet.';
  }

  return 'The roaster was saved, but the logo could not be added. Please try again later.';
}

async function deleteRoasterLogoBestEffort(logoPath: string): Promise<void> {
  try {
    await supabase.storage.from('roaster-logos').remove([logoPath]);
  } catch (error) {
    console.error('deleteRoasterLogoBestEffort failed', error);
  }
}

const defaultLinkResolution: PersonLinkResolution = {
  status: 'idle',
  linkedPersonId: null,
  matchedBy: null,
  person: null,
  candidates: [],
};

function mapLinkCandidate(value: unknown): PersonLinkCandidate | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const row = value as Record<string, unknown>;
  const personId = typeof row.personId === 'string' ? row.personId : null;
  const name = typeof row.name === 'string' ? row.name : null;
  const matchReason = row.matchReason;

  if (
    !personId ||
    !name ||
    (matchReason !== 'email' && matchReason !== 'phone' && matchReason !== 'name')
  ) {
    return null;
  }

  return {
    personId,
    workspaceId: typeof row.workspaceId === 'string' ? row.workspaceId : undefined,
    name,
    email: typeof row.email === 'string' ? row.email : undefined,
    phone: typeof row.phone === 'string' ? row.phone : undefined,
    matchReason,
  };
}

function mapLinkResolution(payload: unknown): PersonLinkResolution {
  if (!payload || typeof payload !== 'object') {
    return defaultLinkResolution;
  }

  const row = payload as Record<string, unknown>;
  const candidates = Array.isArray(row.candidates)
    ? row.candidates.map(mapLinkCandidate).filter((candidate): candidate is PersonLinkCandidate => candidate !== null)
    : [];
  const person = mapLinkCandidate(row.person);
  const status = row.status;
  const matchedBy = row.matchedBy;

  return {
    status:
      status === 'linked' ||
      status === 'auto-linked' ||
      status === 'needs-confirmation' ||
      status === 'ambiguous' ||
      status === 'none'
        ? status
        : 'idle',
    linkedPersonId: typeof row.linkedPersonId === 'string' ? row.linkedPersonId : null,
    matchedBy:
      matchedBy === 'email' ||
      matchedBy === 'phone' ||
      matchedBy === 'name' ||
      matchedBy === 'manual'
        ? (matchedBy as PersonMatchReason)
        : null,
    person,
    candidates,
  };
}

async function uploadRoasterLogo(roasterId: string, file: File): Promise<{ logoPath: string; logoUrl: string }> {
  const extension = file.name.includes('.') ? file.name.split('.').pop() ?? 'png' : 'png';
  const fileName = sanitizeLogoFilename(file.name.replace(/\.[^.]+$/, ''));
  const logoPath = `workspace/${WORKSPACE_ID}/roasters/${roasterId}/${Date.now()}-${fileName}.${extension.toLowerCase()}`;

  const { error: uploadError } = await supabase.storage
    .from('roaster-logos')
    .upload(logoPath, file, {
      // Paths are timestamped, so replacing is never needed; upsert would also require a SELECT policy on storage.objects.
      upsert: false,
      contentType: file.type || undefined,
    });

  if (uploadError) {
    throw new Error(uploadError.message);
  }

  const { data } = supabase.storage.from('roaster-logos').getPublicUrl(logoPath);
  return {
    logoPath,
    logoUrl: data.publicUrl,
  };
}

const orderWriteChains = new Map<string, Promise<void>>();
const optimisticOrderSnapshots = new Map<string, Order>();
let initializePromise: Promise<void> | null = null;
let isAwaitingFreshData = false;

function maybeWaitForFreshData(): Promise<void> | void {
  if (isAwaitingFreshData && initializePromise) {
    return initializePromise.catch(() => {});
  }
}

// ─── Computed getter ─────────────────────────────────────────

export const getCurrentOrder = (state: AppStore): Order | null => {
  if (!state.currentOrderId) return null;
  return state.orders.find((o) => o.id === state.currentOrderId) ?? null;
};

// ─── Store ────────────────────────────────────────────────────

export const useAppStore = create<AppStore>((set, get) => ({
  user: null,
  archivesLoaded: false,
  accessStatus: 'checking',
  memberRole: null,
  linkedPersonId: null,
  linkResolution: defaultLinkResolution,
  workspaceMembers: [],
  people: [],
  roasters: [],
  orders: [],
  currentOrderId: safeLocalStorage.getItem('fb_current_order_id'),
  roasterFeatureStatus: 'idle',
  roasterFeatureMessage: null,
  settings: { theme: 'emerald', themeMode: 'light' },
  isInitialized: false,
  isLoading: false,
  isSyncing: false,
  error: null,
  snapshotSavedAt: null,
  sessionUi: {
    orderWizardSteps: {},
    orderProtectionOpen: {},
  },
  _realtimeChannel: null,

  // ── Initialize ────────────────────────────────────────────
  initialize: async (options) => {
    if (initializePromise) {
      return initializePromise;
    }

    initializePromise = (async () => {
      const silent = options?.silent ?? false;
      const isFirstPass = !silent && !get().isInitialized;
      let showingSnapshot = false;

      if (isFirstPass) {
        const snapshot = readStartupSnapshot(safeLocalStorage);
        if (snapshot) {
          showingSnapshot = true;
          isAwaitingFreshData = true;

          const currentTheme = snapshot.settings.theme;
          const currentMode = snapshot.settings.themeMode;
          document.documentElement.setAttribute('data-theme', currentTheme);
          document.documentElement.setAttribute('data-mode', currentMode);

          const currentOrderId = getPreferredActiveOrderId(
            snapshot.orders,
            safeLocalStorage.getItem('fb_current_order_id'),
          );

          set({
            user: snapshot.user,
            accessStatus: snapshot.accessStatus,
            memberRole: snapshot.memberRole,
            linkedPersonId: snapshot.linkedPersonId,
            people: snapshot.people,
            orders: snapshot.orders,
            roasters: snapshot.roasters,
            roasterFeatureStatus: snapshot.roasterFeatureStatus,
            roasterFeatureMessage: null,
            settings: snapshot.settings,
            currentOrderId,
            snapshotSavedAt: snapshot.savedAt,
            isInitialized: true,
            isLoading: false,
            isSyncing: true,
            error: null,
          });
        } else {
          set({ isLoading: true, isSyncing: false, error: null });
        }
      } else if (silent) {
        set({ isSyncing: true, error: null });
      } else {
        set({ isLoading: true, isSyncing: false, error: null });
      }

      try {
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          throw sessionError;
        }

        if (!session?.user) {
          clearStartupSnapshot(safeLocalStorage);
          isAwaitingFreshData = false;
          get()._teardownRealtime();
          set({
            user: null,
            accessStatus: 'none',
            memberRole: null,
            linkedPersonId: null,
            linkResolution: defaultLinkResolution,
            people: [],
            roasters: [],
            orders: [],
            currentOrderId: null,
            roasterFeatureStatus: 'idle',
            roasterFeatureMessage: null,
            snapshotSavedAt: null,
            isInitialized: true,
            isLoading: false,
            isSyncing: false,
            error: null,
          });
          return;
        }

        if (showingSnapshot && session.user.id !== get().user?.id) {
          clearStartupSnapshot(safeLocalStorage);
          showingSnapshot = false;
          set({
            people: [],
            orders: [],
            roasters: [],
            currentOrderId: null,
            snapshotSavedAt: null,
          });
        }

      const user: AuthUser = {
        id: session.user.id,
        email: session.user.email ?? '',
        fullName: session.user.user_metadata?.full_name,
        phone: session.user.user_metadata?.phone,
      };

      const [{ data: memberRow, error: memberErr }, { data: linkPayload, error: linkErr }] = await Promise.all([
        supabase
          .from('workspace_members')
          .select('role')
          .eq('workspace_id', WORKSPACE_ID)
          .eq('user_id', session.user.id)
          .maybeSingle(),
        supabase.rpc('resolve_my_person_link'),
      ]);

      if (memberErr) {
        throw new Error(memberErr.message);
      }

      if (linkErr) {
        throw new Error(linkErr.message);
      }

      const linkResolution = mapLinkResolution(linkPayload);
      const linkedPersonId = linkResolution.linkedPersonId ?? linkResolution.person?.personId ?? null;
      const hasWorkspaceAccess = Boolean(memberRow) || Boolean(linkedPersonId);

      if (!hasWorkspaceAccess) {
        clearStartupSnapshot(safeLocalStorage);
      }

      if (memberRow) {
        // Setup Realtime before fetch so no events are missed during the fetch window
        get()._setupRealtime(WORKSPACE_ID);
      } else {
        get()._teardownRealtime();
      }

      let peopleRows: DbPerson[] | null = [];
      let orderRows: DbOrder[] | null = [];
      let roasters: Roaster[] = [];
      let roasterFeatureStatus: RoasterFeatureStatus = memberRow
        ? 'empty'
        : linkedPersonId
          ? 'unsupported-for-user'
          : 'idle';
      let roasterFeatureMessage: string | null = null;

      if (hasWorkspaceAccess) {
        const canFetchAllOrders = memberRow?.role === 'owner' || memberRow?.role === 'admin';

        const peopleQuery = supabase
          .from('people')
          .select('id,workspace_id,name,phone,email,note,linked_user_id,linked_at,link_source,created_at,updated_at')
          .eq('workspace_id', WORKSPACE_ID)
          .order('name');

        const primaryOrdersQuery = memberRow ? fetchOrders(session.user.id, canFetchAllOrders, false) : null;

        const participantOrdersQuery = linkedPersonId && !canFetchAllOrders
          ? supabase.rpc('get_my_shared_orders')
          : null;

        const roastersQuery = memberRow
          ? supabase
              .from('roasters')
              .select('id,workspace_id,name,logo_path,logo_url,created_at,updated_at')
              .eq('workspace_id', WORKSPACE_ID)
              .order('updated_at', { ascending: false })
          : null;

        const [
          { data: fetchedPeopleRows, error: peopleError },
          primaryOrdersResult,
          participantOrdersResult,
          roastersResult,
        ] = await Promise.all([
          peopleQuery,
          primaryOrdersQuery,
          participantOrdersQuery,
          roastersQuery,
          get()._loadSettings(session.user.id),
        ]);

        if (peopleError) {
          throw new Error(getErrorMessage(peopleError));
        }

        peopleRows = fetchedPeopleRows as DbPerson[] | null;

        const fetchedOrdersById = new Map<string, DbOrder>();

        if (primaryOrdersResult) {
          const { data: fetchedOrderRows, error: orderError } = primaryOrdersResult;
          if (orderError) {
            throw new Error(getErrorMessage(orderError));
          }

          for (const row of (fetchedOrderRows as DbOrder[] | null) ?? []) {
            fetchedOrdersById.set(row.id, row);
          }
        }

        if (participantOrdersResult) {
          const { data: scopedOrderRows, error: scopedOrderError } = participantOrdersResult.error?.code === 'PGRST202'
            ? await supabase.rpc('get_my_participant_orders')
            : participantOrdersResult;
          if (scopedOrderError) {
            throw new Error(getErrorMessage(scopedOrderError));
          }

          for (const row of (scopedOrderRows as DbOrder[] | null) ?? []) {
            if (row.workspace_id !== WORKSPACE_ID) continue;
            fetchedOrdersById.set(row.id, { ...row, shared_plan: row.shared_plan === true });
            if (row.split_people) {
              const known = new Set(peopleRows?.map(person => person.id));
              peopleRows = [...(peopleRows ?? []), ...row.split_people.filter(person => !known.has(person.id))];
            }
          }
        }

        orderRows = Array.from(fetchedOrdersById.values());

        if (roastersResult) {
          const { data: fetchedRoasterRows, error: roasterError } = roastersResult;
          if (roasterError) {
            console.error('initialize: failed to load roasters', roasterError);
            roasterFeatureStatus = 'unavailable';
            roasterFeatureMessage = getRoasterLoadFailureMessage(roasterError);
          } else {
            roasters = (fetchedRoasterRows as DbRoaster[] | null ?? []).map(mapRoaster);
            roasterFeatureStatus = roasters.length > 0 ? 'ready' : 'empty';
          }
        }
      } else {
        await get()._loadSettings(session.user.id);
      }

      const people = sortPeopleByName(dedupePeopleById((peopleRows ?? []).map(mapPerson)));
      const orders = (orderRows ?? []).map((row) => mapOrder(row));

      // Apply saved theme + mode to DOM
      const currentTheme = get().settings.theme;
      const currentMode = get().settings.themeMode;
      document.documentElement.setAttribute('data-theme', currentTheme);
      document.documentElement.setAttribute('data-mode', currentMode);
      safeLocalStorage.setItem('fb_theme', currentTheme);
      safeLocalStorage.setItem('fb_theme_mode', currentMode);

      // Validate saved currentOrderId against fetched orders (Bug 4B)
      const savedId = safeLocalStorage.getItem('fb_current_order_id');
      const currentOrderId = getPreferredActiveOrderId(orders, savedId);
      if (currentOrderId && currentOrderId !== savedId) {
        safeLocalStorage.setItem('fb_current_order_id', currentOrderId);
      } else if (!currentOrderId) {
        safeLocalStorage.removeItem('fb_current_order_id');
      }

      const accessStatus = memberRow ? 'member' : linkedPersonId ? 'participant' : 'none';

      if (accessStatus === 'none') {
        clearStartupSnapshot(safeLocalStorage);
      }

      set({
        user,
        accessStatus,
        archivesLoaded: !memberRow,
        memberRole: memberRow?.role ?? null,
        linkedPersonId,
        linkResolution,
        people,
        roasters,
        orders,
        currentOrderId,
        roasterFeatureStatus,
        roasterFeatureMessage,
        isInitialized: true,
        isLoading: false,
        isSyncing: false,
        error: null,
        snapshotSavedAt: null,
      });

      archiveRequest = undefined;
      isAwaitingFreshData = false;

      if (accessStatus === 'member' || accessStatus === 'participant') {
        get().saveSnapshot();
      }
    } catch (err) {
      isAwaitingFreshData = false;
      const message = String(err);
      if (showingSnapshot || get().snapshotSavedAt) {
        set({ isSyncing: false, error: message });
      } else {
        set({ error: message, isInitialized: true, isLoading: false, isSyncing: false });
      }
    } finally {
      initializePromise = null;
    }
    })();

    return initializePromise;
  },

  // ── Auth ──────────────────────────────────────────────────
  signIn: async (email, password) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: normalizeEmail(email),
        password,
      });
      if (error) return normalizeAuthError(error);
      await get().initialize();
      return null;
    } catch (error) {
      return normalizeAuthError(error);
    }
  },

  signUp: async (email, password, fullName, phone) => {
    try {
      const params = new URLSearchParams(window.location.search);
      const joinOrder = params.get('joinOrder');
      const invite = params.get('invite');
      const redirect = new URL(APP_URL);
      if (joinOrder && invite) {
        redirect.searchParams.set('joinOrder', joinOrder);
        redirect.searchParams.set('invite', invite);
      }
      const { data, error } = await supabase.auth.signUp({
        email: normalizeEmail(email),
        password,
        options: {
          ...(joinOrder && invite && { emailRedirectTo: redirect.href }),
          data: {
            full_name: fullName.trim(),
            ...(normalizePhone(phone) ? { phone: normalizePhone(phone) } : {}),
          },
        },
      });
      if (error) return { error: normalizeAuthError(error), signedIn: false };
      return { error: null, signedIn: Boolean(data.session) };
    } catch (error) {
      return { error: normalizeAuthError(error), signedIn: false };
    }
  },

  requestPasswordReset: async (email) => {
    const redirectTo = `${APP_URL}${RESET_PASSWORD_PATH}`;

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizeEmail(email), {
        redirectTo,
      });
      if (error) return normalizeAuthError(error);
      return null;
    } catch (error) {
      return normalizeAuthError(error);
    }
  },

  updatePassword: async (password) => {
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return normalizeAuthError(error);
      await get().initialize();
      return null;
    } catch (error) {
      return normalizeAuthError(error);
    }
  },

  signOut: async () => {
    get()._teardownRealtime();
    archiveRequest = undefined;
    lastSnapshot = [];
    orderWriteChains.clear();
    optimisticOrderSnapshots.clear();
    clearStartupSnapshot(safeLocalStorage);
    isAwaitingFreshData = false;
    await supabase.auth.signOut();
    set({
      user: null,
      accessStatus: 'none',
      memberRole: null,
      linkedPersonId: null,
      linkResolution: defaultLinkResolution,
      people: [],
      roasters: [],
      orders: [],
      currentOrderId: null,
      roasterFeatureStatus: 'idle',
      roasterFeatureMessage: null,
      snapshotSavedAt: null,
      isInitialized: true,
      isLoading: false,
      isSyncing: false,
      sessionUi: {
        orderWizardSteps: {},
        orderProtectionOpen: {},
      },
    });
  },

  confirmPersonLink: async (personId) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    try {
      const { error } = await supabase.rpc('confirm_my_person_link', {
        p_person_id: personId,
      });

      if (error) {
        return error.message;
      }

      await get().initialize({ silent: true });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  },

  dismissLinkResolution: () => {
    set((state) => ({
      linkResolution: {
        ...state.linkResolution,
        status: state.linkResolution.linkedPersonId ? 'linked' : 'idle',
      },
    }));
  },

  // ── People ────────────────────────────────────────────────
  addPerson: async (data) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const { data: row, error } = await supabase
      .from('people')
      .insert({
        workspace_id: WORKSPACE_ID,
        name: data.name,
        phone: data.phone || null,
        email: data.email || null,
        note: data.note || null,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    if (row) {
      const person = mapPerson(row as DbPerson);
      set((s) => ({ people: upsertPersonById(s.people, person) }));
      return person;
    }
    throw new Error('Failed to create person.');
  },

  updatePerson: async (id, data) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const { error } = await supabase
      .from('people')
      .update({
        name: data.name,
        phone: data.phone ?? null,
        email: data.email ?? null,
        note: data.note ?? null,
      })
      .eq('id', id);

    if (error) throw new Error(error.message);
    set((s) => {
      const current = s.people.find((person) => person.id === id);
      if (!current) {
        return { people: s.people };
      }

      return {
        people: upsertPersonById(s.people, { ...current, ...data }),
      };
    });
  },

  deletePerson: async (id) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const { error } = await supabase.from('people').delete().eq('id', id);
    if (error) throw new Error(error.message);
    set((s) => ({ people: s.people.filter((p) => p.id !== id) }));
  },

  // ── Roasters ──────────────────────────────────────────────
  createRoaster: async ({ name, logoFile, logoUrl }) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const trimmedName = name.trim().replace(/\s+/g, ' ');
    if (!trimmedName) {
      throw new Error('Roaster name is required.');
    }

    if (get().accessStatus !== 'member') {
      throw new Error('Only workspace members can manage roasters.');
    }

    if (get().roasterFeatureStatus === 'unavailable') {
      throw new Error(getRoasterBackendUnavailableMessage());
    }

    const duplicate = get().roasters.find((roaster) => normalizeRoasterName(roaster.name) === normalizeRoasterName(trimmedName));
    if (duplicate) {
      throw new Error(`A roaster named "${duplicate.name}" already exists.`);
    }

    const { data: row, error } = await supabase
      .from('roasters')
      .insert({
        workspace_id: WORKSPACE_ID,
        name: trimmedName,
        logo_url: logoUrl || null,
      })
      .select()
      .single();

    if (error) {
      console.error('createRoaster: failed to insert roaster', error);
      const normalizedError = normalizeRoasterMutationError(error, { roasterName: trimmedName });
      if (isRoasterBackendUnavailableError(error)) {
        set({
          roasterFeatureStatus: 'unavailable',
          roasterFeatureMessage: normalizedError.message,
        });
      }
      throw normalizedError;
    }

    let roaster = mapRoaster(row as DbRoaster);
    let roasterFeatureMessage: string | null = null;

    if (logoFile) {
      try {
        const upload = await uploadRoasterLogo(roaster.id, logoFile);
        const { data: updatedRow, error: updateError } = await supabase
          .from('roasters')
          .update({
            logo_path: upload.logoPath,
            logo_url: upload.logoUrl,
          })
          .eq('id', roaster.id)
          .select()
          .single();

        if (updateError) {
          await deleteRoasterLogoBestEffort(upload.logoPath);
          throw updateError;
        }
        roaster = mapRoaster(updatedRow as DbRoaster);
      } catch (uploadError) {
        console.error('createRoaster: logo upload/update failed, keeping roaster without logo', uploadError);
        roasterFeatureMessage = getRoasterLogoFailureMessage(uploadError);
      }
    }

    set((state) => ({
      roasters: upsertRoasterById(state.roasters, roaster),
      roasterFeatureStatus: 'ready',
      roasterFeatureMessage,
    }));
    return roaster;
  },

  updateRoaster: async (id, data) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    if (get().accessStatus !== 'member') {
      throw new Error('Only workspace members can manage roasters.');
    }

    if (get().roasterFeatureStatus === 'unavailable') {
      throw new Error(getRoasterBackendUnavailableMessage());
    }

    const currentRoaster = get().roasters.find((roaster) => roaster.id === id);
    if (!currentRoaster) {
      throw new Error('Roaster not found.');
    }

    const nextName = data.name?.trim().replace(/\s+/g, ' ') || currentRoaster.name;
    const duplicate = get().roasters.find((roaster) => (
      roaster.id !== id &&
      normalizeRoasterName(roaster.name) === normalizeRoasterName(nextName)
    ));

    if (duplicate) {
      throw new Error(`A roaster named "${duplicate.name}" already exists.`);
    }

    const dbPatch: Record<string, unknown> = {};
    if (data.name !== undefined) dbPatch.name = nextName;

    let uploadedLogo: { logoPath: string; logoUrl: string } | null = null;

    if (data.removeLogo) {
      dbPatch.logo_path = null;
      dbPatch.logo_url = null;
    } else if (data.logoFile) {
      try {
        uploadedLogo = await uploadRoasterLogo(id, data.logoFile);
      } catch (error) {
        console.error('updateRoaster: failed to upload replacement logo', error);
        throw new Error(getRoasterLogoFailureMessage(error));
      }
      dbPatch.logo_path = uploadedLogo.logoPath;
      dbPatch.logo_url = uploadedLogo.logoUrl;
    }

    const { data: row, error } = await supabase
      .from('roasters')
      .update(dbPatch)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('updateRoaster: failed to update roaster', error);
      if (uploadedLogo?.logoPath) {
        await deleteRoasterLogoBestEffort(uploadedLogo.logoPath);
      }
      const normalizedError = normalizeRoasterMutationError(error, { roasterName: nextName });
      if (isRoasterBackendUnavailableError(error)) {
        set({
          roasterFeatureStatus: 'unavailable',
          roasterFeatureMessage: normalizedError.message,
        });
      }
      throw normalizedError;
    }

    if (data.removeLogo && currentRoaster.logoPath) {
      await deleteRoasterLogoBestEffort(currentRoaster.logoPath);
    }

    if (uploadedLogo?.logoPath && currentRoaster.logoPath && currentRoaster.logoPath !== uploadedLogo.logoPath) {
      await deleteRoasterLogoBestEffort(currentRoaster.logoPath);
    }

    const roaster = mapRoaster(row as DbRoaster);
    set((state) => ({
      roasters: upsertRoasterById(state.roasters, roaster),
      roasterFeatureStatus: 'ready',
      roasterFeatureMessage: null,
      orders: state.orders.map((order) => (
        order.roasterId === roaster.id
          ? { ...order, roasterSnapshot: createRoasterSnapshot(roaster) }
          : order
      )),
    }));

    return roaster;
  },

  // ── Orders ────────────────────────────────────────────────
  createOrder: async (data) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const userId = get().user?.id;
    const insertPayload = orderPayload(data, userId);
    let { data: row, error } = await supabase
      .from('orders')
      .insert(insertPayload)
      .select()
      .single();

    if (error && isListCurrencyColumnMissingError(error)) {
      delete insertPayload.list_currency;
      ({ data: row, error } = await supabase
        .from('orders')
        .insert(insertPayload)
        .select()
        .single());
    }

    if (error) throw new Error(error.message);
    if (row) {
      const order = mapOrder(row as DbOrder);
      set((s) => {
        const orderIsArchived = order.isArchived || order.status === 'archived';
        const nextCurrentOrderId = orderIsArchived ? s.currentOrderId : order.id;
        if (nextCurrentOrderId && !orderIsArchived) {
          safeLocalStorage.setItem('fb_current_order_id', nextCurrentOrderId);
        }
        return {
          orders: upsertOrderById(s.orders, order),
          currentOrderId: nextCurrentOrderId,
        };
      });
      return order;
    }
    return null;
  },

  updateOrder: async (id, data, expectedLots) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const targetOrder = get().orders.find((order) => order.id === id);
    if (!targetOrder) {
      if (expectedLots) throw new Error('This order is no longer available.');
      return;
    }

    if (expectedLots) {
      if (!data.lots || orderWriteChains.has(id)) throw new Error('Wait for the current save to finish.');
      const lots = data.lots;
      const userId = get().user?.id;
      const write = (async () => {
        const { data: savedAt, error } = await supabase.rpc('save_planning_coffees', {
          p_order_id: id, p_expected: expectedLots, p_lots: lots,
        });
        if (error || typeof savedAt !== 'string') {
          throw new Error(error?.message || 'The server did not confirm this save.');
        }
        if (get().user?.id !== userId) return;
        set(s => ({ orders: s.orders.map(order =>
          order.id === id && order.updatedAt === targetOrder.updatedAt
            ? { ...order, lots, updatedAt: savedAt } : order) }));
      })();
      orderWriteChains.set(id, write);
      try {
        await write;
      } finally {
        if (orderWriteChains.get(id) === write) orderWriteChains.delete(id);
      }
      return;
    }
    if (targetOrder.participantView && (!targetOrder.sharedPlan || data.payments !== undefined || data.status !== undefined || data.isArchived !== undefined || data.ownerId !== undefined)) throw new Error('Only the organiser can change order settings.');

    const mergedOrder = syncOrderStatusFlags(mergeOrderPatch(targetOrder, data));
    if (targetOrder.isArchived && mergedOrder.status !== 'archived') {
      throw new Error('Saved historical orders cannot be moved back to active order status.');
    }

    const strictIntegrity = targetOrder.isArchived || mergedOrder.isArchived;
    const optimisticOrder = assertCanPersistOrder(mergedOrder, {
      people: get().people,
      strict: strictIntegrity,
    });
    if (!optimisticOrderSnapshots.has(id)) {
      optimisticOrderSnapshots.set(id, targetOrder);
    }
    set((s) => ({
      orders: s.orders.map((order) => (order.id === id ? optimisticOrder : order)),
      error: null,
    }));

    const dbData: Record<string, unknown> = {};
    if (data.name !== undefined) dbData.name = optimisticOrder.name;
    if (data.orderDate !== undefined) dbData.order_date = optimisticOrder.orderDate;
    if (data.status !== undefined || data.isArchived !== undefined) {
      dbData.status = optimisticOrder.status;
      dbData.is_archived = optimisticOrder.isArchived;
    }
    if (data.roasterId !== undefined) dbData.roaster_id = optimisticOrder.roasterId;
    if (data.roasterSnapshot !== undefined) dbData.roaster_snapshot = optimisticOrder.roasterSnapshot;
    if (data.payerId !== undefined) dbData.payer_id = optimisticOrder.payerId;
    if (data.payerBank !== undefined) dbData.payer_bank = optimisticOrder.payerBank;
    if (data.referenceTemplate !== undefined) dbData.reference_template = optimisticOrder.referenceTemplate;
    if (data.payerNote !== undefined) dbData.payer_note = optimisticOrder.payerNote || null;
    if (data.goodsTotalZar !== undefined) dbData.goods_total_zar = optimisticOrder.goodsTotalZar;
    if (data.lots !== undefined || strictIntegrity) dbData.lots = optimisticOrder.lots;
    if (data.fees !== undefined || strictIntegrity) dbData.fees = optimisticOrder.fees;
    if (data.payments !== undefined || strictIntegrity) dbData.payments = optimisticOrder.payments;
    if (data.isArchived !== undefined || strictIntegrity) dbData.is_archived = optimisticOrder.isArchived;
    if (data.listCurrency !== undefined) {
      dbData.list_currency = optimisticOrder.listCurrency ?? null;
      if (optimisticOrder.listCurrency) {
        safeLocalStorage.setItem('fb_last_list_currency', optimisticOrder.listCurrency);
      }
    }
    if (data.ownerId !== undefined) dbData.owner_id = optimisticOrder.ownerId;

    const previousChain = orderWriteChains.get(id) ?? Promise.resolve();
    const nextChain = previousChain
      .catch(() => undefined)
      .then(async () => {
        if (targetOrder.sharedPlan !== undefined) {
          if (!targetOrder.sharedPlan || targetOrder.status !== 'planning') throw new Error('This order is closed.');
          const { error } = await supabase.rpc('edit_shared_plan', {
            p_order_id: id,
            p_patch: dbData,
            p_previous: {
              ...(data.lots !== undefined && { lots: targetOrder.lots }),
              ...(data.fees !== undefined && { fees: targetOrder.fees }),
            },
          });
          if (error) throw new Error(error.message);
          return;
        }
        let { error } = await supabase.from('orders').update(dbData).eq('id', id);
        if (error && isListCurrencyColumnMissingError(error) && 'list_currency' in dbData) {
          delete dbData.list_currency;
          if (Object.keys(dbData).length === 0) return;
          ({ error } = await supabase.from('orders').update(dbData).eq('id', id));
        }
        if (error) throw new Error(error.message);
      })
      .catch((err) => {
        const rollbackOrder = optimisticOrderSnapshots.get(id);
        if (rollbackOrder) {
          set((s) => ({
            orders: s.orders.map((order) => (order.id === id ? rollbackOrder : order)),
            error: getErrorMessage(err),
          }));
        } else {
          set({ error: getErrorMessage(err) });
        }
        throw err;
      })
      .finally(() => {
        if (orderWriteChains.get(id) === nextChain) {
          orderWriteChains.delete(id);
          optimisticOrderSnapshots.delete(id);
        }
      });

    orderWriteChains.set(id, nextChain);
    await nextChain;
  },

  patchOrder: async (id, data) => {
    await get().updateOrder(id, data);
  },

  saveCoffeeStickerDetails: async (orderId, lotId, details) => {
    const order = get().orders.find((candidate) => candidate.id === orderId);
    if (!order?.lots.some((lot) => lot.id === lotId)) throw new Error('This coffee is no longer in the order.');
    const lots = order.lots.map((lot) => (lot.id === lotId ? { ...lot, ...details } : lot));
    // While friends can still pick bags, save only if nobody changed the coffees since this copy was loaded.
    const open = normalizeOrderStatus(order.status, order.isArchived) === 'planning';
    await get().updateOrder(orderId, { lots }, open ? order.lots : undefined);
  },

  updateOrderStatus: async (id, status) => {
    try {
      set({ error: null });
      await get().updateOrder(id, { status, isArchived: status === 'archived' });
    } catch (err) {
      set({ error: getErrorMessage(err) });
      throw err;
    }
  },

  archiveOrder: async (id) => {
    try {
      set({ error: null });
      await get().updateOrderStatus(id, 'archived');
    } catch (err) {
      set({ error: getErrorMessage(err) });
      throw err;
    }
  },

  getSplitInvite: async (orderId) => {
    const { data, error } = await supabase.rpc('get_split_invite', { p_order_id: orderId });
    if (error || !data) throw new Error('Could not create a link. Check that the order is open.');
    return data;
  },

  joinOrder: async (orderId, invite) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const { error } = invite
      ? await supabase.rpc('accept_split_invite', { p_order_id: orderId, p_invite: invite })
      : await supabase.rpc('join_planned_order', { p_order_id: orderId });
    if (error) throw new Error(error.message);
    await get().initialize({ silent: true });
    if (!get().orders.some(order => order.id === orderId)) throw new Error('Refresh to open the shared order.');
    get().setCurrentOrderId(orderId);
  },

  leaveOrder: async (orderId) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const { error } = await supabase.rpc('leave_planned_order', { p_order_id: orderId });
    if (error) throw new Error(error.message);
    await get().initialize({ silent: true });
  },

  deleteOrder: async (id) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    try {
      set({ error: null });
      const { error } = await supabase.from('orders').delete().eq('id', id);
      if (error) throw new Error(error.message);
      orderWriteChains.delete(id);
      optimisticOrderSnapshots.delete(id);
      set((s) => {
        const orders = s.orders.filter((o) => o.id !== id);
        const currentOrderId = s.currentOrderId === id
          ? getNextActiveOrderId(orders)
          : s.currentOrderId;
        if (currentOrderId) safeLocalStorage.setItem('fb_current_order_id', currentOrderId);
        else safeLocalStorage.removeItem('fb_current_order_id');
        const { [id]: _removedStep, ...orderWizardSteps } = s.sessionUi.orderWizardSteps;
        return {
          orders,
          currentOrderId,
          sessionUi: {
            ...s.sessionUi,
            orderWizardSteps,
          },
        };
      });
    } catch (err) {
      set({ error: getErrorMessage(err) });
      throw err;
    }
  },

  setCurrentOrderId: (id) => {
    set({ currentOrderId: id });
    if (id) safeLocalStorage.setItem('fb_current_order_id', id);
    else safeLocalStorage.removeItem('fb_current_order_id');
  },

  setOrderWizardStep: (orderId, step) => {
    set((s) => ({
      sessionUi: {
        ...s.sessionUi,
        orderWizardSteps: {
          ...s.sessionUi.orderWizardSteps,
          [orderId]: step,
        },
      },
    }));
  },

  // ── Workspace Members ─────────────────────────────────────
  flushOrderWrites: async (orderId) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    await (orderWriteChains.get(orderId) ?? Promise.resolve());
  },

  fetchWorkspaceMembers: async () => {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('*, profiles(email, full_name)')
      .eq('workspace_id', WORKSPACE_ID);

    if (error) throw new Error(error.message);
    const members: WorkspaceMember[] = (data as DbWorkspaceMember[]).map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
      role: row.role,
      createdAt: row.created_at,
      email: row.profiles?.email,
      fullName: row.profiles?.full_name ?? undefined,
    }));
    set({ workspaceMembers: members });
  },

  addMemberByEmail: async (email, role = 'member') => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    // Look up profile by email
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('id, email')
      .eq('email', email.toLowerCase().trim())
      .single();

    if (profileErr || !profile) {
      return 'No registered user found with that email address.';
    }

    const { error } = await supabase.from('workspace_members').insert({
      workspace_id: WORKSPACE_ID,
      user_id: profile.id,
      role,
    });

    if (error) {
      if (error.code === '23505') return 'This user is already a member.';
      return error.message;
    }

    await get().fetchWorkspaceMembers();
    return null;
  },

  removeMember: async (userId) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const { error } = await supabase
      .from('workspace_members')
      .delete()
      .eq('workspace_id', WORKSPACE_ID)
      .eq('user_id', userId);
    if (error) throw new Error(error.message);
    await get().fetchWorkspaceMembers();
  },

  // ── Settings ──────────────────────────────────────────────
  _loadSettings: async (userId) => {
    const { data, error } = await supabase
      .from('user_settings')
      .select('theme,theme_mode,last_export_date')
      .eq('user_id', userId)
      .single();

    // PGRST116 = no row found — perfectly fine for first-time users
    if (error && error.code !== 'PGRST116') throw new Error(error.message);
    if (data) {
      set({
        settings: {
          theme: data.theme ?? 'emerald',
          themeMode: (data as { theme_mode?: ThemeMode }).theme_mode ?? 'light',
          lastExportDate: data.last_export_date ?? undefined,
        },
      });
    }
  },

  _saveSettings: async (userId, settings) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;
    const current = get().settings;
    const merged = { ...current, ...settings };

    const { error } = await supabase.from('user_settings').upsert({
      user_id: userId,
      theme: merged.theme,
      theme_mode: merged.themeMode,
      last_export_date: merged.lastExportDate ?? null,
    });
    if (error) throw new Error(error.message);
  },

  setTheme: async (theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    set((s) => ({ settings: { ...s.settings, theme } }));
    safeLocalStorage.setItem('fb_theme', theme);
    const userId = get().user?.id;
    if (userId) await get()._saveSettings(userId, { theme });
  },

  setThemeMode: async (mode) => {
    document.documentElement.setAttribute('data-mode', mode);
    set((s) => ({ settings: { ...s.settings, themeMode: mode } }));
    safeLocalStorage.setItem('fb_theme_mode', mode);
    const userId = get().user?.id;
    if (userId) await get()._saveSettings(userId, { themeMode: mode });
  },

  setLastExportDate: async (date) => {
    set((s) => ({ settings: { ...s.settings, lastExportDate: date } }));
    const userId = get().user?.id;
    if (userId) await get()._saveSettings(userId, { lastExportDate: date });
  },

  // ── Export / Import ───────────────────────────────────────
  loadArchives: async () => {
    const pending = maybeWaitForFreshData();
    if (pending) await pending;
    const { user, memberRole, archivesLoaded, accessStatus, snapshotSavedAt } = get();
    if (snapshotSavedAt || get().isSyncing) throw new Error('Refresh before using a backup.');
    if (!user || archivesLoaded || accessStatus !== 'member') return;
    if (archiveRequest) return archiveRequest;
    const load = async () => {
      const archived: Order[] = [];
      for (let start = 0; ; start += 500) {
        const { data, error } = await fetchOrders(user.id, memberRole === 'owner' || memberRole === 'admin', true, start);
        if (error || !data) throw new Error('Could not load archived orders. Please retry.');
        if (get().user !== user) throw new Error('Account changed. Please retry.');
        archived.push(...(data as DbOrder[]).map(row => mapOrder(row)));
        if (data.length < 500) break;
      }
      const known = new Set(get().orders.map(o => o.id));
      set({ archivesLoaded: true, orders: [...get().orders, ...archived.filter(o => !known.has(o.id))] });
    };
    const request = load();
    archiveRequest = request;
    try { await request; } finally { if (request === archiveRequest) archiveRequest = undefined; }
  },

  refreshParticipantPlans: async () => {
    const before = get();
    if (!before.user || !before.linkedPersonId || before.isSyncing || orderWriteChains.size ||
        before.memberRole === 'owner' || before.memberRole === 'admin') return false;
    const { data, error } = await supabase.rpc('get_my_shared_orders', { p_active_only: true });
    if (error || !Array.isArray(data)) throw new Error('Unable to refresh the coffee plan.');
    if (get().user !== before.user ||
        get().orders !== before.orders || orderWriteChains.size) return false;
    const rows = (data as DbOrder[]).filter(row => row.workspace_id === WORKSPACE_ID && !row.is_archived);
    const plans = new Map(rows.map(row => [row.id, row]));
    const orders = before.orders.filter(o => !o.participantView || o.isArchived || plans.has(o.id));
    const removed = orders.length !== before.orders.length;
    let changed = removed;
    const indexes = new Map(orders.map((o, i) => [o.id, i]));
    for (const row of rows) {
      const index = indexes.get(row.id);
      if (index !== undefined && (!orders[index].participantView || orders[index].updatedAt === row.updated_at)) continue;
      orders[index ?? orders.length] = mapOrder(row);
      changed = true;
    }
    const people = dedupePeopleById([...get().people, ...rows.flatMap(row => (row.split_people ?? []).map(mapPerson))]);
    if (people.length !== get().people.length) set({ people: sortPeopleByName(people) });
    if (changed) set({ orders });
    if (removed) await get().initialize({ silent: true });
    return changed;
  },

  exportJSON: () => {
    const { people, roasters, orders, settings } = get();
    return JSON.stringify({ version: '2', people, roasters, orders, settings, exportedAt: new Date().toISOString() }, null, 2);
  },

  importJSON: async (json) => {
    const pendingRefresh = maybeWaitForFreshData();
    if (pendingRefresh) await pendingRefresh;

    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      throw new Error('Invalid backup file. Expected a valid JSON object.');
    }

    const parsed = validateBackupFileStructure(raw);
    await get().loadArchives();

    let importedCount = 0;
    let skippedCount = 0;
    const skipReasons: string[] = [];

    const previousCurrentOrderId = get().currentOrderId;

    if (parsed.settings) {
      const { theme, themeMode } = parsed.settings;
      const settings = { ...get().settings };
      if (theme && typeof theme === 'string') settings.theme = theme as Theme;
      if (themeMode === 'auto' || themeMode === 'light' || themeMode === 'dark') settings.themeMode = themeMode;
      const userId = get().user?.id;
      try {
        set({ settings });
        document.documentElement.dataset.theme = settings.theme;
        document.documentElement.dataset.mode = settings.themeMode;
        safeLocalStorage.setItem('fb_theme', settings.theme);
        safeLocalStorage.setItem('fb_theme_mode', settings.themeMode);
        if (userId) await get()._saveSettings(userId, settings);
      } catch (err) {
        console.error('importJSON: skipping settings restore due to error', err);
      }
    }

    const importedPersonIdMap = new Map<string, string>();
    if (parsed.people && Array.isArray(parsed.people)) {
      // Import people — insert any that don't exist by name
      const key = (name: string) => name.trim().toLowerCase();
      const known = new Map(get().people.map(item => [key(item.name), item]));
      const pending = new Map<string, Record<string, unknown>>();
      const links: [string, unknown][] = [];
      for (const p of parsed.people) {
        if (!p || typeof p !== 'object') {
          skippedCount++;
          skipReasons.push('invalid person record');
          continue;
        }
        const rawPerson = p as Record<string, unknown>;
        const personName = capString(rawPerson.name, STRING_LIMITS.shortName);
        if (!personName) {
          skippedCount++;
          skipReasons.push('person missing name');
          continue;
        }
        const normalized = key(personName);
        links.push([normalized, rawPerson.id]);
        if (!known.has(normalized) && !pending.has(normalized)) pending.set(normalized, {
          workspace_id: WORKSPACE_ID, name: personName,
          phone: capString(rawPerson.phone, STRING_LIMITS.phone) ?? null,
          email: capString(rawPerson.email, STRING_LIMITS.email) ?? null,
          note: capString(rawPerson.note, STRING_LIMITS.note) ?? null,
        });
      }
      const added = pending.size
        ? (await insertBackupRows<DbPerson>('people', [...pending.values()])).map(mapPerson) : [];
      for (const item of added) known.set(key(item.name), item);
      if (added.length) set(state => ({ people: sortPeopleByName(dedupePeopleById([...state.people, ...added])) }));
      for (const [normalized, id] of links) {
        const item = known.get(normalized);
        if (item) {
          if (id) importedPersonIdMap.set(String(id), item.id);
          importedCount++;
        } else {
          skippedCount++;
          skipReasons.push('failed to save person');
        }
      }
    }

    const mapPersonId = (oldId: unknown): string | null => {
      if (typeof oldId !== 'string' || !oldId) return null;
      return importedPersonIdMap.get(oldId) ?? oldId;
    };

    const importedRoasterIdMap = new Map<string, Roaster>();
    if (parsed.version === '2' && parsed.roasters && Array.isArray(parsed.roasters)) {
      const key = normalizeRoasterName;
      const known = new Map(get().roasters.map(item => [key(item.name), item]));
      const pending = new Map<string, Record<string, unknown>>();
      const links: [string, unknown][] = [];
      for (const r of parsed.roasters) {
        if (!r || typeof r !== 'object') {
          skippedCount++;
          skipReasons.push('invalid roaster record');
          continue;
        }
        const rawRoaster = r as Record<string, unknown>;
        const roasterName = capString(rawRoaster.name, STRING_LIMITS.shortName);
        if (!roasterName) {
          skippedCount++;
          skipReasons.push('roaster missing name');
          continue;
        }
        const normalized = key(roasterName);
        links.push([normalized, rawRoaster.id]);
        if (!known.has(normalized) && !pending.has(normalized)) pending.set(normalized, {
          workspace_id: WORKSPACE_ID, name: roasterName.replace(/\s+/g, ' '),
          logo_url: capString(rawRoaster.logoUrl, STRING_LIMITS.url) ?? null,
        });
      }
      const added = pending.size && get().accessStatus === 'member' && get().roasterFeatureStatus !== 'unavailable'
        ? (await insertBackupRows<DbRoaster>('roasters', [...pending.values()])).map(mapRoaster) : [];
      for (const item of added) known.set(key(item.name), item);
      if (added.length) set(state => ({ roasters: sortRoasters([...new Map([...state.roasters, ...added].map(r => [r.id, r])).values()]),
        roasterFeatureStatus: 'ready' }));
      for (const [normalized, id] of links) {
        const item = known.get(normalized);
        if (item) {
          if (id) importedRoasterIdMap.set(String(id), item);
          importedCount++;
        } else {
          skippedCount++;
          skipReasons.push('failed to save roaster');
        }
      }
    }

    if (parsed.orders && Array.isArray(parsed.orders)) {
      const inserts: Record<string, unknown>[] = [];
      const updates: (() => Promise<void>)[] = [];
      const byId = new Map(get().orders.map(order => [order.id, order]));
      const byNameDate = new Map(get().orders.map(order => [order.orderDate + ':' + order.name, order]));
      for (const o of parsed.orders) {
        if (!o || typeof o !== 'object') {
          skippedCount++;
          skipReasons.push('invalid order record');
          continue;
        }
        const rawOrder = o as Record<string, unknown>;
        if (typeof rawOrder.id !== 'string' || !isValidDatabaseId(rawOrder.id)) {
          skippedCount++;
          skipReasons.push('invalid ID');
          continue;
        }

        const orderName = capString(rawOrder.name, STRING_LIMITS.shortName);
        if (!orderName) {
          skippedCount++;
          skipReasons.push('missing order name');
          continue;
        }

        const orderDate = capString(rawOrder.orderDate, STRING_LIMITS.date) ?? new Date().toISOString().split('T')[0];
        const referenceTemplate = capString(rawOrder.referenceTemplate, STRING_LIMITS.template) ?? 'FAJR-{ORDER}-{NAME}';
        const payerNote = capString(rawOrder.payerNote, STRING_LIMITS.note);

        try {
          const importedRoaster = typeof rawOrder.roasterId === 'string' ? importedRoasterIdMap.get(rawOrder.roasterId) : undefined;
          const rawSnapshot = rawOrder.roasterSnapshot && typeof rawOrder.roasterSnapshot === 'object'
            ? (rawOrder.roasterSnapshot as Record<string, unknown>)
            : null;
          const rawSnapshotName = capString(rawSnapshot?.name ?? importedRoaster?.name ?? '', STRING_LIMITS.shortName);
          const roasterSnapshot = rawSnapshotName
            ? {
              id: typeof rawSnapshot?.id === 'string'
                ? rawSnapshot.id
                : importedRoaster?.id ?? null,
              name: rawSnapshotName,
              logoUrl: capString(rawSnapshot?.logoUrl, STRING_LIMITS.url) ?? importedRoaster?.logoUrl,
            }
            : null;

          const rawLots = Array.isArray(rawOrder.lots) ? rawOrder.lots : [];
          const mappedLots = rawLots.map((lot: any) => ({
            ...lot,
            name: capString(lot?.name, STRING_LIMITS.lotName) ?? 'Coffee',
            shares: Array.isArray(lot?.shares) ? lot.shares.map((s: any) => ({
              ...s,
              personId: mapPersonId(s?.personId) ?? s?.personId,
            })) : [],
            bags: Array.isArray(lot?.bags) ? lot.bags.map((b: any) => ({
              ...b,
              buyers: Array.isArray(b?.buyers) ? b.buyers.map((buyer: any) => ({
                ...buyer,
                personId: mapPersonId(buyer?.personId) ?? buyer?.personId,
              })) : [],
            })) : [],
            bagAllocations: Array.isArray(lot?.bagAllocations) ? lot.bagAllocations.map((alloc: any) => ({
              ...alloc,
              participants: Array.isArray(alloc?.participants) ? alloc.participants.map((p: any) => ({
                ...p,
                personId: mapPersonId(p?.personId) ?? p?.personId,
              })) : [],
            })) : lot?.bagAllocations,
          }));

          const rawFees = Array.isArray(rawOrder.fees) ? rawOrder.fees : [];
          const mappedFees = rawFees.map((fee: any) => ({
            ...fee,
            label: capString(fee?.label, STRING_LIMITS.feeLabel) ?? 'Fee',
            personId: mapPersonId(fee?.personId),
          }));

          const mappedPayments: Record<string, any> = {};
          if (rawOrder.payments && typeof rawOrder.payments === 'object' && !Array.isArray(rawOrder.payments)) {
            for (const [oldPid, payment] of Object.entries(rawOrder.payments)) {
              const newPid = mapPersonId(oldPid) ?? oldPid;
              mappedPayments[newPid] = payment;
            }
          }

          const resolvedStatus = rawOrder.status
            ? normalizeOrderStatus(String(rawOrder.status), rawOrder.isArchived as boolean | undefined)
            : (rawOrder.isArchived ? 'archived' : 'planning');
          const resolvedIsArchived = rawOrder.isArchived !== undefined
            ? Boolean(rawOrder.isArchived)
            : resolvedStatus === 'archived';

          const importedListCurrency = sanitizeListCurrency(rawOrder.listCurrency ?? rawOrder.list_currency);

          const rawBank = rawOrder.payerBank && typeof rawOrder.payerBank === 'object'
            ? (rawOrder.payerBank as Record<string, unknown>)
            : null;
          const sanitizedBank: PayerBank = rawBank ? {
            bankName: capString(rawBank.bankName, STRING_LIMITS.bankField) ?? '',
            accountNumber: capString(rawBank.accountNumber, STRING_LIMITS.bankField) ?? '',
            beneficiary: capString(rawBank.beneficiary, STRING_LIMITS.bankField) ?? '',
          } : { bankName: '', accountNumber: '', beneficiary: '' };

          const existing = byId.get(rawOrder.id) ?? byNameDate.get(orderDate + ':' + orderName);
          if (existing) {
            updates.push(async () => {
              if (!get().orders.some(order => order.id === existing.id)) throw new Error('Order was not saved.');
              await get().updateOrder(existing.id, {
                name: orderName,
                orderDate,
                status: resolvedStatus,
                isArchived: resolvedIsArchived,
                roasterId: importedRoaster?.id ?? existing.roasterId,
                roasterSnapshot: roasterSnapshot ?? existing.roasterSnapshot,
                payerId: mapPersonId(rawOrder.payerId) ?? existing.payerId,
                payerBank: rawBank ? sanitizedBank : existing.payerBank,
                referenceTemplate,
                payerNote: payerNote !== undefined ? payerNote : existing.payerNote,
                goodsTotalZar: rawOrder.goodsTotalZar !== undefined ? Number(rawOrder.goodsTotalZar) : existing.goodsTotalZar,
                lots: mappedLots,
                fees: mappedFees,
                payments: mappedPayments,
                listCurrency: importedListCurrency !== undefined ? importedListCurrency : existing.listCurrency,
              });
            });
          } else {
            const draft = {
              id: rawOrder.id,
              name: orderName,
              orderDate,
              status: resolvedStatus,
              isArchived: resolvedIsArchived,
              roasterId: importedRoaster?.id ?? null,
              roasterSnapshot,
              payerId: mapPersonId(rawOrder.payerId),
              payerBank: sanitizedBank,
              referenceTemplate,
              payerNote,
              goodsTotalZar: Number(rawOrder.goodsTotalZar ?? 0),
              lots: mappedLots,
              fees: mappedFees,
              payments: mappedPayments,
              listCurrency: importedListCurrency ?? null,
            };
            inserts.push(orderPayload(draft, get().user?.id));
            const staged: Order = { ...draft, workspaceId: WORKSPACE_ID, createdAt: '', updatedAt: '' };
            byId.set(staged.id, staged);
            byNameDate.set(orderDate + ':' + orderName, staged);
          }
        } catch (err) {
          console.error('importJSON: skipping order due to error', rawOrder.id, err);
          skippedCount++;
          skipReasons.push('failed to save order');
        }
      }
      const added = (await insertBackupRows<DbOrder>('orders', inserts)).map(row => mapOrder(row));
      if (added.length) set(state => ({ orders: mergeOrders(state.orders, added) }));
      importedCount += added.length;
      const failures = inserts.length - added.length;
      skippedCount += failures;
      for (let i = 0; i < failures; i++) skipReasons.push('failed to save order');
      for (let i = 0; i < updates.length; i += 4) {
        const results = await Promise.allSettled(updates.slice(i, i + 4).map(update => update()));
        for (const result of results) {
          if (result.status === 'fulfilled') importedCount++;
          else {
            skippedCount++;
            skipReasons.push('failed to save order');
          }
        }
      }
    }

    const currentOrders = get().orders;
    const preferredId = getPreferredActiveOrderId(currentOrders, previousCurrentOrderId);
    set({ currentOrderId: preferredId });
    if (preferredId) safeLocalStorage.setItem('fb_current_order_id', preferredId);
    else safeLocalStorage.removeItem('fb_current_order_id');

    return formatImportSummary(importedCount, skippedCount, skipReasons);
  },

  saveSnapshot: () => {
    const state = get();
    if (!state.user || (state.accessStatus !== 'member' && state.accessStatus !== 'participant')) {
      return;
    }
    const refs = [state.user, state.accessStatus, state.memberRole, state.linkedPersonId,
      state.people, state.orders, state.roasters, state.roasterFeatureStatus, state.settings];
    if (refs.every((value, i) => value === lastSnapshot[i])) return;
    lastSnapshot = refs;
    saveStartupSnapshot(safeLocalStorage, {
      version: 1,
      savedAt: new Date().toISOString(),
      userId: state.user.id,
      user: state.user,
      accessStatus: state.accessStatus,
      memberRole: state.memberRole,
      linkedPersonId: state.linkedPersonId,
      people: state.people,
      orders: state.orders,
      roasters: state.roasters,
      roasterFeatureStatus: state.roasterFeatureStatus,
      settings: state.settings,
    });
  },

  // ── Realtime ──────────────────────────────────────────────
  _setupRealtime: (workspaceId) => {
    const existing = get()._realtimeChannel;
    // Already subscribed — no need to rebuild the WebSocket channel
    if (existing) return;

    const channel = supabase
      .channel(`workspace:${workspaceId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'people', filter: `workspace_id=eq.${workspaceId}` },
        (payload) => {
          try {
              const { eventType, new: newRow, old: oldRow } = payload;
              if (eventType === 'INSERT') {
                const person = mapPerson(newRow as DbPerson);
                set((s) => ({
                  people: upsertPersonById(s.people, person),
                }));
              } else if (eventType === 'UPDATE') {
                const person = mapPerson(newRow as DbPerson);
                set((s) => ({ people: upsertPersonById(s.people, person) }));
              } else if (eventType === 'DELETE') {
                set((s) => ({ people: s.people.filter((p) => p.id !== (oldRow as DbPerson).id) }));
              }
          } catch (err) {
            console.error('Realtime people error:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `workspace_id=eq.${workspaceId}` },
        (payload) => {
          try {
              const { eventType, new: newRow, old: oldRow } = payload;
              if (eventType === 'INSERT') {
                const existing = get().orders.find((o) => o.id === (newRow as DbOrder).id);
                const order = mapOrder(newRow as DbOrder, existing);
                const snapshot = optimisticOrderSnapshots.get(order.id);
                const nextOrder = snapshot
                  ? mergeConcurrentOrderUpdate(order, existing, snapshot)
                  : order;
                set((s) => ({
                  orders: upsertOrderById(s.orders, nextOrder),
                }));
              } else if (eventType === 'UPDATE') {
                const existing = get().orders.find((o) => o.id === (newRow as DbOrder).id);
                const order = mapOrder(newRow as DbOrder, existing);
                const snapshot = optimisticOrderSnapshots.get(order.id);
                const nextOrder = snapshot
                  ? mergeConcurrentOrderUpdate(order, existing, snapshot)
                  : order;
                set((s) => ({ orders: upsertOrderById(s.orders, nextOrder) }));
              } else if (eventType === 'DELETE') {
                const deletedOrderId = (oldRow as DbOrder).id;
                optimisticOrderSnapshots.delete(deletedOrderId);
                orderWriteChains.delete(deletedOrderId);
                set((s) => {
                  const remainingOrders = s.orders.filter((o) => o.id !== deletedOrderId);
                  const nextOrderId = s.currentOrderId === deletedOrderId
                    ? getNextActiveOrderId(remainingOrders, deletedOrderId)
                    : s.currentOrderId;
                  return { orders: remainingOrders, currentOrderId: nextOrderId };
                });
              }
          } catch (err) {
            console.error('Realtime orders error:', err);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'roasters', filter: `workspace_id=eq.${workspaceId}` },
        (payload) => {
          try {
              const { eventType, new: newRow, old: oldRow } = payload;
              if (eventType === 'INSERT') {
                const roaster = mapRoaster(newRow as DbRoaster);
                set((s) => ({
                  roasters: upsertRoasterById(s.roasters, roaster),
                  roasterFeatureStatus: 'ready',
                  roasterFeatureMessage: null,
                }));
              } else if (eventType === 'UPDATE') {
                const roaster = mapRoaster(newRow as DbRoaster);
                set((s) => ({
                  roasters: upsertRoasterById(s.roasters, roaster),
                  roasterFeatureStatus: 'ready',
                  roasterFeatureMessage: null,
                  orders: s.orders.map((order) => (
                    order.roasterId === roaster.id
                      ? { ...order, roasterSnapshot: createRoasterSnapshot(roaster) }
                      : order
                  )),
                }));
              } else if (eventType === 'DELETE') {
                const deletedRoasterId = (oldRow as DbRoaster).id;
                set((s) => ({
                  roasters: s.roasters.filter((roaster) => roaster.id !== deletedRoasterId),
                  roasterFeatureStatus: s.roasters.length <= 1 ? 'empty' : 'ready',
                  roasterFeatureMessage: null,
                }));
              }
          } catch (err) {
            console.error('Realtime roasters error:', err);
          }
        }
      )
      .subscribe();

    set({ _realtimeChannel: channel });
  },

  _teardownRealtime: () => {
    const channel = get()._realtimeChannel;
    if (channel) {
      channel.unsubscribe();
      set({ _realtimeChannel: null });
    }
  },
}));
