export type Language = 'en' | 'hi';

export type AccountingNotation = 'mahajani' | 'western';

export type SyncEntityType =
  | 'party'
  | 'item'
  | 'godown'
  | 'invoice'
  | 'rokad'
  | 'holayti'
  | 'uchanti'
  | 'stock_transfer'
  | 'bom'
  | 'production_run'
  | 'employee'
  | 'salary_slip'
  | 'tds_entry'
  | 'reminder'
  | 'settings';

/**
 * Event-sourced JSON sync wrapper identical to companion Android Room schema.
 * Enables seamless offline-first sync via PocketBase, Supabase, LAN peer sync,
 * Pen-Drive delta merge, or encrypted JSON/SQLite backup files.
 */
export type ShopRole = 'OWNER' | 'MANAGER' | 'ACCOUNTANT' | 'COUNTER_OPERATOR';

export interface ShopMemberPermissions {
  canCreateBills: boolean;
  canEditBills: boolean;
  canDeleteBills: boolean;
  canGiveDiscount: boolean;
  canEditPurchaseRate: boolean;
  canViewGST: boolean;
  canViewProfit: boolean;
  canViewRokad: boolean;
  canManageStock: boolean;
  canManageParties: boolean;
  canViewStaff: boolean;
  canManageStaff: boolean;
}

export interface ShopMembership {
  member_id: string;
  shop_id: string;
  shop_name: string;
  gstin?: string;
  financial_year?: string;
  user_id?: string;
  email: string;
  display_name: string;
  role: ShopRole;
  device_prefix: string;
  permissions: ShopMemberPermissions;
  is_active: boolean;
  joined_at?: string;
}

export interface ShopInviteCode {
  id: string;
  shop_id: string;
  code: string; // 6-char uppercase code
  role: Exclude<ShopRole, 'OWNER'>;
  label: string;
  single_use: boolean;
  used_count: number;
  is_active: boolean;
  created_by_email: string;
  created_at: string;
}

export interface SyncEnvelope<T = Record<string, unknown>> {
  id: string;
  shop_id?: string;
  entity_type: SyncEntityType;
  entity_id?: string;
  updated_at: number; // Epoch ms UTC (LWW conflict resolution)
  device_id: string;
  user_id?: string; // Auth UID for account scoping
  actor_email?: string;
  actor_role?: ShopRole;
  is_deleted: boolean;
  payload: T;
  sync_status?: 'pending' | 'synced' | 'failed';
  last_error?: string;
}

/**
 * Immutable outbox record written on every create/edit/soft-delete for continuous background sync.
 * Identical schema across Web (Dexie.js) and Android (Room SQLite).
 */
export interface SyncOutboxRecord<T = Record<string, unknown>> {
  id: string;
  shop_id?: string;
  entity_type: SyncEntityType;
  entity_id: string;
  updated_at: number;
  device_id: string;
  user_id: string;
  actor_email?: string;
  actor_role?: ShopRole;
  is_deleted: boolean;
  payload: T;
  sync_status: 'pending' | 'synced' | 'failed';
  last_error?: string;
}

/**
 * Non-secret cached Google identity persisted offline in IndexedDB/localStorage.
 */
export interface GoogleUserProfile {
  google_sub: string;
  email: string;
  name: string;
  avatar_url: string;
  signed_in_at: number;
  last_token_issued_at?: number;
}

export interface SyncLogEntry {
  id: string;
  timestamp: number;
  provider: SyncConfig['provider'];
  direction: 'push' | 'pull' | 'bidirectional';
  pushed: number;
  pulled: number;
  conflicts: number;
  status: 'ok' | 'offline' | 'error';
  message: string;
}

export interface SyncMetadata {
  id: 'default';
  last_pulled_at: number;
  last_pushed_at: number;
  synced_file_ids: string[];
  manifest_file_id?: string;
  cached_profile: GoogleUserProfile | null;
  active_membership?: ShopMembership | null;
  updated_at: number;
}

export type PartyRole = 'customer' | 'supplier' | 'both' | 'expense_ledger' | 'bank';

export type DealerType = 'Regular' | 'Composition' | 'Unregistered';

export interface PartySpecialRate {
  itemId: string;
  rate: number;
  discountExpr?: string;
}

export interface Party {
  id: string;
  name: string;
  nameHi: string;
  alias: string; // Nickname / Bazaar short name
  role: PartyRole;
  phone: string;
  whatsapp: string;
  email?: string;
  gstin: string;
  dealerType?: DealerType;
  stateCode: string; // e.g. '08' Rajasthan, '24' Gujarat
  stateName: string;
  city?: string;
  area?: string;
  areaOrRoute?: string; // Takada collection route e.g. Market Yard / Station Road
  accountHead?: string; // e.g. Sundry Debtors / Sundry Creditors / Indirect Expenses
  address: string;
  creditLimitAmount: number;
  creditLimitDays: number;
  creditDays?: number; // Default 15 days for FIFO overdue & Byaj calculation
  monthlyInterestRate?: number; // Default 1.5 %/month simple Byaj
  openingBalance: number; // Positive = Lena (Receivable), Negative = Dena (Payable)
  defaultDiscountExpr?: string;
  specialRates?: PartySpecialRate[];
  actor_email?: string;
  actor_role?: ShopRole;
  is_deleted?: boolean;
  updated_at: number;
}

export interface Godown {
  id: string;
  name: string;
  nameHi: string;
  location: string;
  isDefault: boolean;
  is_deleted?: boolean;
  updated_at: number;
}

export interface ItemVariant {
  id: string;
  label: string;
  size?: string;
  color?: string;
  design?: string;
  sku?: string;
  stockQty: number;
}

export interface ItemBatch {
  id: string;
  batchNo: string; // Batch / IMEI / Serial No
  expiryDate?: string;
  purchaseRate: number;
  mrp: number;
  qty: number;
  godownId: string;
  receivedDate: string; // Used for FIFO valuation
}

export interface TaxSlab {
  minRate: number;
  maxRate: number;
  gstPercent: number;
}

export type FootwearGroup = 'Gents' | 'Ladies' | 'Kids' | 'General';

export interface InventoryItem {
  id: string;
  name: string;
  nameHi: string;
  barcode: string;
  hsnCode: string;
  category: string;
  itemGroup?: string;
  itemSubGroup?: string;
  accountHead?: string; // Broad account head e.g. "Rice A/c", "Edible Oil A/c", "Textiles A/c"
  isHiddenUnseasonable?: boolean; // Hide out-of-season / dead stock from active billing dropdowns
  primaryUnit: string;
  secondaryUnit: string;
  conversionFactor: number; // e.g. 1 CTN = 24 PCS, 1 BAG = 50 KG
  quintalMode?: boolean;
  talpatiMode?: boolean;
  mrp: number;
  wholesaleRate: number;
  semiWholesaleRate?: number;
  retailRate: number;
  costPrice: number;
  marginPercent: number;
  gstPercent: number;
  cessPercent: number;
  taxSlabs?: TaxSlab[];
  trackSerials?: boolean; // IMEI / Serial No. tracking per unit
  isServiceItem?: boolean; // Labour / Transport / Service item (skips stock deduction)
  isFixedAsset?: boolean; // Capital asset (routes to Fixed Assets A/c instead of Trading Stock)
  // Additive Footwear Retail & Wholesale fields (all optional so general items remain unchanged)
  brand?: string;
  articleNo?: string;
  color?: string;
  footwearGroup?: FootwearGroup;
  sizeStock?: Record<string, number>; // UK/IND size ("1".."13") -> available Pairs
  pairsPerCarton?: number; // e.g. 12 or 24 pairs per box/petti
  footwearGstSlab?: boolean; // Auto 5% <= ₹1000/pair, 18% > ₹1000/pair
  reorderLevel: number;
  openingStock: number;
  godownStock: Record<string, number>;
  batches: ItemBatch[];
  variants: ItemVariant[];
  is_deleted?: boolean;
  updated_at: number;
}

export type InvoiceType =
  | 'sale'
  | 'purchase'
  | 'estimate'
  | 'challan'
  | 'vikray_parchi'
  | 'sale_order'
  | 'purchase_order'
  | 'stock_only';

export type TaxMode = 'exclusive' | 'inclusive';

export interface VoucherAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  capturedAt: number;
}

export interface InvoiceLine {
  lineId: string;
  itemId: string;
  itemName: string;
  itemNameHi: string;
  hsnCode: string;
  godownId: string;
  batchNo?: string;
  serialNumbers?: string[]; // IMEI / Serial Nos billed on this line
  variantLabel?: string;
  footwearSize?: string; // Selected UK/IND size for single-size sale or exchange
  sizeBreakdown?: Record<string, number>; // Size -> Pairs map for Carton/Set-Run purchase
  cartonCount?: number;
  sizeRatioExpr?: string;
  isServiceItem?: boolean;
  isFixedAsset?: boolean;
  isReturn: boolean;
  qtyInput: string;
  marka?: string; // Auto-saved Talpati breakdown (e.g. "49.5+48.5+50.0 (3 pcs = 148)") or item remark
  piecesCount: number;
  unitUsed: 'primary' | 'secondary' | 'quintal';
  unitLabel: string;
  packetCount?: number;
  weightKg?: number;
  netQty: number;
  baseUnitDelta: number;
  rate: number;
  taxMode: TaxMode;
  discountExpr: string;
  gstPercent: number;
  cessPercent: number;
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount: number;
  lineTotal: number;
}

export interface InvoiceAddLess {
  freight: number; // भाड़ा
  hamali: number; // हमाली
  packing: number; // पैकिंग
  mandiTax?: number; // मंडी शुल्क
  brokerage?: number; // दलाली / Brokerage
  autoRoundOff: boolean;
  roundOffAmount: number;
}

export interface Invoice {
  id: string;
  invoiceNo: string;
  type: InvoiceType;
  date: string; // YYYY-MM-DD
  partyId: string;
  partyName: string;
  partyNameHi: string;
  partyGstin: string;
  partyStateCode: string;
  isInterState: boolean;
  isRcm?: boolean; // Reverse Charge Mechanism applicable
  priceTier: 'wholesale' | 'semi_wholesale' | 'retail' | 'mrp';
  lines: InvoiceLine[];
  addLess: InvoiceAddLess;
  subTotalTaxable: number;
  totalDiscount: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalCess: number;
  grandTotal: number;
  paymentMode: 'credit' | 'cash' | 'upi' | 'bank';
  amountReceived: number;
  cashTendered: number;
  cashChange: number;
  convertedFromChallanId?: string;
  convertedFromEstimateId?: string;
  convertedFromOrderId?: string;
  convertedToInvoiceId?: string;
  vehicleNo?: string; // For E-Way Bill
  transporterName?: string;
  transporterId?: string;
  distanceKm?: number;
  totalTransportWeightKg?: number;
  attachments?: VoucherAttachment[];
  notes: string;
  createdAt?: number;
  lastEditedAt?: number;
  printedAt?: number;
  actor_email?: string;
  actor_role?: ShopRole;
  device_prefix?: string;
  is_deleted?: boolean;
  updated_at: number;
}

export interface HoldBillRow {
  lineId: string;
  itemId: string;
  godownId: string;
  variantLabel: string;
  footwearSize?: string;
  sizeBreakdown?: Record<string, number>;
  cartonCount?: number;
  sizeRatioExpr?: string;
  overrideGstPercent?: number;
  serialNumbers?: string[];
  isReturn: boolean;
  qtyInput: string;
  marka?: string;
  unitUsed: 'primary' | 'secondary' | 'quintal';
  packetCount: number;
  weightKg: number;
  rate: number;
  taxMode: TaxMode;
  discountExpr: string;
}

export interface HoldBillCart {
  id: string;
  slotIndex: number; // 0..4 (max 5 active Hold Bill tabs)
  label: string;
  docType: InvoiceType;
  partyId: string;
  partyName: string;
  date: string;
  priceTier: 'wholesale' | 'semi_wholesale' | 'retail' | 'mrp';
  paymentMode: 'credit' | 'cash' | 'upi' | 'bank';
  isRcm: boolean;
  vehicleNo: string;
  amountReceived: string;
  cashTendered: string;
  notes: string;
  addLess: InvoiceAddLess;
  rows: HoldBillRow[];
  estimatedTotal: number;
  convertedFromChallanId?: string;
  convertedFromEstimateId?: string;
  updated_at: number;
}

export type RokadSide = 'jama' | 'naam';

export interface RokadEntry {
  id: string;
  voucherNo?: string;
  date: string; // YYYY-MM-DD
  side: RokadSide;
  partyId: string;
  partyName: string;
  partyNameHi: string;
  cashAmount: number;
  discountAmount: number;
  interestOrExpenseAmount: number;
  interestExpenseLabel: string;
  paymentChannel: 'cash' | 'bank' | 'upi';
  utrOrChequeNo?: string; // For Bank Reconciliation (BRS)
  bankReconciled?: boolean;
  narration: string;
  linkedInvoiceId?: string;
  voucherType?: 'standard' | 'BYAJ_DEBIT';
  attachments?: VoucherAttachment[];
  actor_email?: string;
  actor_role?: ShopRole;
  device_prefix?: string;
  is_deleted?: boolean;
  updated_at: number;
}

/** Petty Cash (Holayti / होलायती) sub-book entry */
export interface HolaytiEntry {
  id: string;
  date: string;
  side: 'in' | 'out'; // 'in' = imprest from main cashbox, 'out' = tea/misc/auto/coolie
  head: string;
  amount: number;
  narration: string;
  is_deleted?: boolean;
  updated_at: number;
}

/** Temporary Cash Advances (Uchanti / उचंती) given to staff, drivers, or agents */
export type UchantiSettlementMode = 'cash_return' | 'expense' | 'party_ledger';

export interface UchantiEntry {
  id: string;
  date: string;
  holderName: string; // Staff / Driver / Agent name
  purpose: string;
  amountGiven: number;
  amountSettled: number;
  status: 'open' | 'settled';
  settledDate?: string;
  settlementMode?: UchantiSettlementMode;
  settlementTargetPartyId?: string;
  settlementTargetPartyName?: string;
  settlementNotes?: string;
  linkedRokadId?: string;
  is_deleted?: boolean;
  updated_at: number;
}

export interface StockTransfer {
  id: string;
  date: string;
  itemId: string;
  itemName: string;
  fromGodownId: string;
  toGodownId: string;
  qty: number;
  unitLabel: string;
  notes: string;
  is_deleted?: boolean;
  updated_at: number;
}

/** Auto Production (BOM / Manufacturing) */
export interface BomComponent {
  itemId: string;
  itemName: string;
  qtyPerBatch: number;
  unit: string;
}

export interface BomRecipe {
  id: string;
  name: string;
  finishedItemId: string;
  finishedItemName: string;
  finishedQtyPerBatch: number;
  byProductItemId?: string;
  byProductItemName?: string;
  byProductQtyPerBatch?: number;
  rawMaterials: BomComponent[];
  is_deleted?: boolean;
  updated_at: number;
}

export interface ProductionRun {
  id: string;
  date: string;
  bomId: string;
  bomName: string;
  batchMultiplier: number;
  godownId: string;
  finishedQtyProduced: number;
  byProductQtyProduced: number;
  notes: string;
  is_deleted?: boolean;
  updated_at: number;
}

/** Auto Salary & Wages Engine */
export type WageBasis = 'monthly' | 'daily' | 'hourly' | 'shift';
export type HajriStatus = 'P' | 'H' | 'A'; // Present, Half-Day, Absent

export interface Employee {
  id: string;
  name: string;
  designation: string;
  phone: string;
  wageBasis: WageBasis;
  baseRate: number; // Per month / day / hour / shift
  overtimeHourlyRate: number;
  openingAdvance: number;
  attendance?: Record<string, HajriStatus>; // YYYY-MM-DD -> 'P' | 'H' | 'A'
  is_deleted?: boolean;
  updated_at: number;
}

export interface SalarySlip {
  id: string;
  month: string; // YYYY-MM
  date: string;
  employeeId: string;
  employeeName: string;
  wageBasis: WageBasis;
  unitsWorked: number; // Days / Hours / Shifts (or 26/30 days for monthly)
  overtimeHours: number;
  bonus: number;
  advanceDeduction: number;
  grossPay: number;
  netPay: number;
  postedToRokad: boolean;
  is_deleted?: boolean;
  updated_at: number;
}

/** Auto TDS Entry */
export interface TdsEntry {
  id: string;
  date: string;
  partyId: string;
  partyName: string;
  section: '194C' | '194H' | '194I' | '194J' | '194Q';
  grossAmount: number;
  tdsRate: number;
  tdsAmount: number;
  netPayable: number;
  notes: string;
  is_deleted?: boolean;
  updated_at: number;
}

/** Reminders & Shop To-Do */
export interface TaskReminder {
  id: string;
  dueDate: string;
  title: string;
  partyName?: string;
  amount?: number;
  category: 'takada' | 'gst' | 'order' | 'general';
  completed: boolean;
  is_deleted?: boolean;
  updated_at: number;
}

/** Silent Double-Entry Journal */
export type AccountCategory = 'asset' | 'liability' | 'income' | 'expense' | 'equity' | 'party';

export interface JournalLine {
  accountId: string;
  accountName: string;
  accountNameHi: string;
  category: AccountCategory;
  inflowSide: number;
  outflowSide: number;
}

export interface JournalEntry {
  id: string;
  date: string;
  sourceType: 'invoice' | 'rokad' | 'opening' | 'rcm_gst' | 'salary' | 'tds';
  sourceId: string;
  voucherNo: string;
  description: string;
  lines: JournalLine[];
}

export interface UserRoleProfile {
  id: string;
  name: string;
  role: 'Owner' | 'Manager' | 'Munim (Accountant)' | 'Counter Operator' | 'Auditor (Read-Only)';
  shopRole?: ShopRole;
  email?: string;
  pin: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewReports: boolean;
  canManageSettings: boolean;
  permissions?: ShopMemberPermissions;
}

export interface CompanyFirm {
  id: string;
  firmName: string;
  firmNameHi: string;
  gstin: string;
  financialYear: string; // e.g. 'FY 2026-27'
  stateCode: string;
  stateName: string;
}

export interface SyncConfig {
  provider: 'supabase' | 'pocketbase' | 'lan_peer' | 'none';
  endpointUrl: string;
  apiKeyOrToken: string;
  lanPeerUrl: string;
  lastSyncedAt: number | null;
  autoBackupOnExit: boolean;
  autoSyncEnabled?: boolean;
  realtimeEnabled?: boolean;
}

export interface CompanySettings {
  id: 'default';
  activeFirmId: string;
  firms: CompanyFirm[];
  firmName: string;
  firmNameHi: string;
  financialYear: string;
  tagline: string;
  gstin: string;
  stateCode: string;
  stateName: string;
  address: string;
  phone: string;
  upiId: string;
  upiPayeeName: string;
  openingCashBalance: number;
  openingBankBalance: number;
  salePrefix: string;
  purchasePrefix: string;
  estimatePrefix: string;
  challanPrefix: string;
  deviceVoucherPrefix?: string; // e.g. OWN-, ACC-, C1-, C2-
  language: Language;
  notation: AccountingNotation;
  freezeDate: string; // Lock entries on or before this date (YYYY-MM-DD or '')
  activeUserId: string;
  users: UserRoleProfile[];
  requirePinLock: boolean;
  setupCompleted?: boolean;
  deviceId: string;
  syncConfig: SyncConfig;
  updated_at: number;
}

export interface Gstr2bRecord {
  supplierGstin: string;
  supplierName: string;
  invoiceNo: string;
  date: string;
  taxableValue: number;
  gstAmount: number;
}

export interface BankStatementRow {
  date: string;
  description: string;
  referenceNo: string;
  withdrawal: number;
  deposit: number;
}

export interface AutoBackupSnapshot {
  id: string; // e.g. auto_2026-12-12
  date: string; // YYYY-MM-DD
  createdAt: number;
  firmName: string;
  recordCounts: {
    parties: number;
    items: number;
    invoices: number;
    rokad: number;
  };
  payloadJson: string;
}

