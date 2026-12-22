// ─── Theme ───────────────────────────────────────────────────
export type Theme = 'emerald' | 'yinmn';
export type ThemeMode = 'light' | 'dark' | 'auto';

// ─── Fee allocation types ─────────────────────────────────────
export type FeeAllocationType =
  | 'equal_per_person'       // Equal split across all participants
  | 'proportional_by_value'  // By each person's share of foreign list value
  | 'specific_person'
  | 'fixed_shared'           // Legacy alias for equal_per_person
  | 'value_based';           // Legacy alias for proportional_by_value

// ─── Payment ──────────────────────────────────────────────────
export type PaymentStatus = 'unpaid' | 'paid' | 'partial';

export interface PaymentRecord {
  status: PaymentStatus;
  amountPaid?: number;
  datePaid?: string; // ISO date string
}

// ─── People Directory ─────────────────────────────────────────
export interface Person {
  id: string;
  workspaceId: string;
  name: string;
  phone?: string;
  email?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Roasters ─────────────────────────────────────────────────
export interface Roaster {
  id: string;
  workspaceId: string;
  name: string;
  logoPath?: string;
  logoUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoasterSnapshot {
  id?: string | null;
  name: string;
  logoUrl?: string;
}

export type RoasterFeatureStatus =
  | 'idle'
  | 'ready'
  | 'empty'
  | 'unavailable'
  | 'unsupported-for-user';

// ─── Coffee Lots ──────────────────────────────────────────────
export interface ShareLine {
  id: string;
  personId: string;
  shareGrams: number; // must be integer >= 1
  bagIndex?: number;
}

export interface LotBagParticipant {
  id: string;
  personId: string;
  shareGrams: number;
  sourceShareId: string;
}

export interface LotBagAllocation {
  id: string;
  bagIndex: number;
  mode: 'single' | 'split';
  participants: LotBagParticipant[];
}

// ─── Bag-First Model ────────────────────────────────────────────
export type BagSplitMode = 'full' | 'equal' | 'custom' | 'unassigned';

export interface BagBuyer {
  id: string;
  personId: string;
  grams: number; // auto-calculated for full/equal, manual for custom
}

export interface Bag {
  id: string;
  splitMode: BagSplitMode;
  buyers: BagBuyer[];
}

export interface CoffeeLot {
  id: string;
  name: string;
  foreignPricePerBag: number; // > 0, original list price in foreign currency
  gramsPerBag: number;        // integer >= 1
  quantity: number;           // integer >= 1 (kept for backward compat; derived from bags.length when bags present)
  shares: ShareLine[];
  bagAllocations?: LotBagAllocation[];
  bags?: Bag[];               // new bag-first model — preferred when present
  country?: string;
  region?: string;
  variety?: string;
  process?: string;
  tastingNotes?: string[];
  productUrl?: string;
  roastDate?: string;         // YYYY-MM-DD
}

// ─── Fees ─────────────────────────────────────────────────────
export interface Fee {
  id: string;
  label: string;
  amountZar: number;
  allocationType: FeeAllocationType;
  personId?: string | null;
}

// ─── Payer Bank Details ───────────────────────────────────────
export interface PayerBank {
  bankName: string;
  accountNumber: string;
  beneficiary: string;
  branch?: string;
}

// ─── Order ────────────────────────────────────────────────────
export type OrderStatus = 'planning' | 'locked' | 'completed' | 'archived';

export interface Order {
  id: string;
  workspaceId: string;
  name: string;
  orderDate: string;         // ISO date string (YYYY-MM-DD)
  status?: OrderStatus;      // Canonical order status
  roasterId: string | null;
  roasterSnapshot: RoasterSnapshot | null;
  payerId: string | null;    // references people.id
  payerBank: PayerBank;
  referenceTemplate: string; // e.g. "FAJR-{ORDER}-{NAME}"
  payerNote?: string;
  goodsTotalZar: number;
  lots: CoffeeLot[];
  fees: Fee[];
  payments: Record<string, PaymentRecord>; // personId → PaymentRecord
  isArchived: boolean;       // kept in sync with status === 'archived'
  listCurrency?: string | null; // Roaster catalog currency (ISO 4217, e.g. 'EUR')
  participantView?: boolean;
  sharedPlan?: boolean; // Defined only on participant projections.
  ownerId?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Order Participants ───────────────────────────────────────
export interface OrderParticipant {
  id: string;
  orderId: string;
  userId: string;
  addedAt: string;
}

// ─── Supabase DB row types ────────────────────────────────────
export interface DbOrder {
  id: string;
  workspace_id: string;
  name: string;
  order_date: string;
  status?: OrderStatus | null;
  roaster_id: string | null;
  roaster_snapshot: RoasterSnapshot | null;
  payer_id: string | null;
  payer_bank: PayerBank;
  reference_template: string;
  payer_note: string | null;
  goods_total_zar: number;
  lots: CoffeeLot[];
  fees: Fee[];
  payments: Record<string, PaymentRecord>;
  is_archived: boolean;
  list_currency?: string | null;
  shared_plan?: boolean;
  split_people?: DbPerson[] | null;
  owner_id?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbPerson {
  id: string;
  workspace_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  linked_user_id?: string | null;
  linked_at?: string | null;
  link_source?: 'email' | 'phone' | 'name' | 'manual' | null;
  created_at: string;
  updated_at: string;
}

export interface DbRoaster {
  id: string;
  workspace_id: string;
  name: string;
  logo_path: string | null;
  logo_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbWorkspace {
  id: string;
  name: string;
  slug: string;
  created_at: string;
}

export interface DbWorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'member';
  created_at: string;
  profiles?: {
    email: string;
    full_name: string | null;
  };
}

export interface DbProfile {
  id: string;
  email: string;
  full_name: string | null;
  phone?: string | null;
  created_at: string;
}

export interface DbUserSettings {
  id: string;
  user_id: string;
  theme: Theme;
  theme_mode: ThemeMode;
  last_export_date: string | null;
  updated_at: string;
}

// ─── Calculation Results ─────────────────────────────────────
export interface LotPersonBreakdown {
  id: string;
  lotId: string;
  lotName: string;
  bagIndex: number;
  bagMode: BagSplitMode;
  shareGrams: number;
  gramsPerBag: number;
  lotQuantity: number;
  goodsZar: number;
  feesZar: number;
  totalZar: number;
  splitWith: string[]; // names of other people sharing this specific bag
}

export interface LotCalculation {
  lotId: string;
  lotName: string;
  quantity: number;
  gramsPerBag: number;
  totalGrams: number;
  goodsZar: number;
  feesZar: number;
  totalZar: number;
  finalZarPerBag: number;
}

export interface FeePersonBreakdown {
  feeId: string;
  label: string;
  allocationType: FeeAllocationType;
  amountZar: number;
  personId?: string | null;
}

export interface PersonCalculation {
  personId: string;
  totalGrams: number;
  goodsZar: number;               // full precision
  feesZar: number;                // full precision
  totalPreRound: number;          // full precision
  totalFinal: number;             // rounded
  coffeeValueForeignShare: number; // 0..1 ratio
  lotBreakdowns: LotPersonBreakdown[];
  feeBreakdowns: FeePersonBreakdown[];
}

export interface CalculationResult {
  personIds: string[];
  personCalcs: Record<string, PersonCalculation>;
  totalOrderZar: number;
  totalGoodsZar: number;
  totalFeesZar: number;
  roundingAbsorbed: number; // positive = payer paid more, negative = payer paid less
  lotGoodsZar: Record<string, number>; // lotId → allocated ZAR amount
  lotCalcs: LotCalculation[];
  isValid: boolean;
  validationErrors: string[];
}

// ─── App Settings ─────────────────────────────────────────────
export interface AppSettings {
  theme: Theme;
  themeMode: ThemeMode;
  lastExportDate?: string;
}

// ─── Workspace Membership ─────────────────────────────────────
export type AccessStatus = 'checking' | 'member' | 'participant' | 'none' | 'error';

export type PersonMatchReason = 'email' | 'phone' | 'name' | 'manual';

export interface PersonLinkCandidate {
  personId: string;
  workspaceId?: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  matchReason: Exclude<PersonMatchReason, 'manual'>;
}

export interface PersonLinkResolution {
  status: 'idle' | 'linked' | 'auto-linked' | 'needs-confirmation' | 'ambiguous' | 'none';
  linkedPersonId: string | null;
  matchedBy: PersonMatchReason | null;
  person: PersonLinkCandidate | null;
  candidates: PersonLinkCandidate[];
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'member';
  createdAt: string;
  email?: string;
  fullName?: string;
}

// ─── Auth ─────────────────────────────────────────────────────
export interface AuthUser {
  id: string;
  email: string;
  fullName?: string;
  phone?: string;
}

// ─── App Tab Navigation ───────────────────────────────────────
export type AppTab = 'order' | 'people' | 'my-stats' | 'history' | 'settings';
