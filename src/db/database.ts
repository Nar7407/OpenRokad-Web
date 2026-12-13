import Dexie, { type Table } from 'dexie';
import type {
  AutoBackupSnapshot,
  BomRecipe,
  CompanySettings,
  Employee,
  Godown,
  GoogleUserProfile,
  HoldBillCart,
  HolaytiEntry,
  InventoryItem,
  Invoice,
  Party,
  ProductionRun,
  RokadEntry,
  SalarySlip,
  ShopInviteCode,
  ShopMembership,
  ShopRole,
  StockTransfer,
  SyncEntityType,
  SyncEnvelope,
  SyncLogEntry,
  SyncMetadata,
  SyncOutboxRecord,
  TaskReminder,
  TdsEntry,
  UchantiEntry,
  UchantiSettlementMode,
} from '../types/models';
import { round3 } from '../engine/talpati';
import { buildSwappedRokadEntry, MAX_HOLD_BILLS } from '../engine/ezyParity';
import { applySizeStockChanges } from '../engine/footwearEngine';

const DEVICE_ID_KEY = 'khatapanna_device_id';
const PROFILE_CACHE_KEY = 'khatapanna_google_profile_v1';
const MEMBERSHIP_CACHE_KEY = 'khatapanna_shop_membership_v1';

// Lightweight pub/sub for automatic debounced background sync on every local mutation
type LocalWriteListener = (record: SyncOutboxRecord) => void;
const localWriteListeners = new Set<LocalWriteListener>();

export function subscribeToLocalWrites(listener: LocalWriteListener): () => void {
  localWriteListeners.add(listener);
  return () => {
    localWriteListeners.delete(listener);
  };
}

function notifyLocalWrite(record: SyncOutboxRecord): void {
  for (const listener of localWriteListeners) {
    try {
      listener(record);
    } catch {
      // Never let sync listener interfere with local accounting writes
    }
  }
}

export function getCachedGoogleProfileSync(): GoogleUserProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleUserProfile>;
    if (!parsed || typeof parsed.google_sub !== 'string' || typeof parsed.email !== 'string') {
      return null;
    }
    return {
      google_sub: parsed.google_sub,
      email: parsed.email,
      name: parsed.name || parsed.email,
      avatar_url: parsed.avatar_url || '',
      signed_in_at: typeof parsed.signed_in_at === 'number' ? parsed.signed_in_at : Date.now(),
      last_token_issued_at: parsed.last_token_issued_at,
    };
  } catch {
    return null;
  }
}

export function setCachedGoogleProfileSync(profile: GoogleUserProfile | null): void {
  try {
    if (!profile) {
      localStorage.removeItem(PROFILE_CACHE_KEY);
    } else {
      // Explicitly persist ONLY non-secret profile metadata (never access tokens)
      const safeProfile: GoogleUserProfile = {
        google_sub: profile.google_sub,
        email: profile.email,
        name: profile.name,
        avatar_url: profile.avatar_url,
        signed_in_at: profile.signed_in_at,
        last_token_issued_at: profile.last_token_issued_at,
      };
      localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(safeProfile));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedMembershipSync(): ShopMembership | null {
  try {
    const raw = localStorage.getItem(MEMBERSHIP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ShopMembership>;
    if (!parsed || typeof parsed.shop_id !== 'string' || typeof parsed.role !== 'string') {
      return null;
    }
    return parsed as ShopMembership;
  } catch {
    return null;
  }
}

export function setCachedMembershipSync(membership: ShopMembership | null): void {
  try {
    if (!membership) {
      localStorage.removeItem(MEMBERSHIP_CACHE_KEY);
    } else {
      localStorage.setItem(MEMBERSHIP_CACHE_KEY, JSON.stringify(membership));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const generated = `PC-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return 'PC-PORTABLE-01';
  }
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class KhataPannaDB extends Dexie {
  sync_events!: Table<SyncEnvelope, string>;
  sync_outbox!: Table<SyncOutboxRecord, string>;
  sync_meta!: Table<SyncMetadata, string>;
  sync_logs!: Table<SyncLogEntry, string>;
  staff_members!: Table<ShopMembership, string>;
  invite_codes!: Table<ShopInviteCode, string>;
  parties!: Table<Party, string>;
  items!: Table<InventoryItem, string>;
  godowns!: Table<Godown, string>;
  invoices!: Table<Invoice, string>;
  rokad_entries!: Table<RokadEntry, string>;
  holayti_entries!: Table<HolaytiEntry, string>;
  uchanti_entries!: Table<UchantiEntry, string>;
  stock_transfers!: Table<StockTransfer, string>;
  bom_recipes!: Table<BomRecipe, string>;
  production_runs!: Table<ProductionRun, string>;
  employees!: Table<Employee, string>;
  salary_slips!: Table<SalarySlip, string>;
  tds_entries!: Table<TdsEntry, string>;
  reminders!: Table<TaskReminder, string>;
  settings!: Table<CompanySettings, string>;
  hold_bills!: Table<HoldBillCart, string>;
  draft_bills!: Table<HoldBillCart, string>;
  auto_backups!: Table<AutoBackupSnapshot, string>;

  constructor() {
    super('KhataPannaOfflineDB');
    this.version(1).stores({
      sync_events: 'id, entity_type, updated_at, device_id, is_deleted, sync_status',
      parties: 'id, name, alias, role, gstin, updated_at',
      items: 'id, name, barcode, hsnCode, category, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      settings: 'id, updated_at',
    });
    this.version(2).stores({
      sync_events: 'id, entity_type, updated_at, device_id, is_deleted, sync_status',
      parties: 'id, name, alias, role, gstin, city, area, updated_at',
      items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      holayti_entries: 'id, date, side, head, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      bom_recipes: 'id, name, finishedItemId, updated_at',
      production_runs: 'id, date, bomId, updated_at',
      employees: 'id, name, wageBasis, updated_at',
      salary_slips: 'id, month, date, employeeId, updated_at',
      tds_entries: 'id, date, partyId, section, updated_at',
      reminders: 'id, dueDate, completed, updated_at',
      settings: 'id, updated_at',
    });
    this.version(3).stores({
      sync_events: 'id, entity_type, updated_at, device_id, is_deleted, sync_status',
      parties: 'id, name, alias, role, gstin, city, area, updated_at',
      items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      holayti_entries: 'id, date, side, head, updated_at',
      uchanti_entries: 'id, date, holderName, status, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      bom_recipes: 'id, name, finishedItemId, updated_at',
      production_runs: 'id, date, bomId, updated_at',
      employees: 'id, name, wageBasis, updated_at',
      salary_slips: 'id, month, date, employeeId, updated_at',
      tds_entries: 'id, date, partyId, section, updated_at',
      reminders: 'id, dueDate, completed, updated_at',
      settings: 'id, updated_at',
    });
    this.version(4).stores({
      sync_events: 'id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_outbox: 'id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_meta: 'id, updated_at',
      sync_logs: 'id, timestamp, status',
      parties: 'id, name, alias, role, gstin, city, area, updated_at',
      items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      holayti_entries: 'id, date, side, head, updated_at',
      uchanti_entries: 'id, date, holderName, status, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      bom_recipes: 'id, name, finishedItemId, updated_at',
      production_runs: 'id, date, bomId, updated_at',
      employees: 'id, name, wageBasis, updated_at',
      salary_slips: 'id, month, date, employeeId, updated_at',
      tds_entries: 'id, date, partyId, section, updated_at',
      reminders: 'id, dueDate, completed, updated_at',
      settings: 'id, updated_at',
    });
    this.version(5).stores({
      sync_events: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_outbox: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_meta: 'id, updated_at',
      sync_logs: 'id, timestamp, status',
      staff_members: 'member_id, shop_id, email, role, is_active',
      invite_codes: 'id, shop_id, code, role, is_active',
      parties: 'id, name, alias, role, gstin, city, area, updated_at',
      items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      holayti_entries: 'id, date, side, head, updated_at',
      uchanti_entries: 'id, date, holderName, status, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      bom_recipes: 'id, name, finishedItemId, updated_at',
      production_runs: 'id, date, bomId, updated_at',
      employees: 'id, name, wageBasis, updated_at',
      salary_slips: 'id, month, date, employeeId, updated_at',
      tds_entries: 'id, date, partyId, section, updated_at',
      reminders: 'id, dueDate, completed, updated_at',
      settings: 'id, updated_at',
    });
    this.version(6).stores({
      sync_events: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_outbox: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_meta: 'id, updated_at',
      sync_logs: 'id, timestamp, status',
      staff_members: 'member_id, shop_id, email, role, is_active',
      invite_codes: 'id, shop_id, code, role, is_active',
      parties: 'id, name, alias, role, gstin, city, area, updated_at',
      items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      holayti_entries: 'id, date, side, head, updated_at',
      uchanti_entries: 'id, date, holderName, status, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      bom_recipes: 'id, name, finishedItemId, updated_at',
      production_runs: 'id, date, bomId, updated_at',
      employees: 'id, name, wageBasis, updated_at',
      salary_slips: 'id, month, date, employeeId, updated_at',
      tds_entries: 'id, date, partyId, section, updated_at',
      reminders: 'id, dueDate, completed, updated_at',
      settings: 'id, updated_at',
      hold_bills: 'id, slotIndex, updated_at',
    });
    this.version(7)
      .stores({
        sync_events: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
        sync_outbox: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
        sync_meta: 'id, updated_at',
        sync_logs: 'id, timestamp, status',
        staff_members: 'member_id, shop_id, email, role, is_active',
        invite_codes: 'id, shop_id, code, role, is_active',
        parties: 'id, name, alias, role, gstin, city, area, areaOrRoute, updated_at',
        items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
        godowns: 'id, name, updated_at',
        invoices: 'id, invoiceNo, type, date, partyId, updated_at',
        rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
        holayti_entries: 'id, date, side, head, updated_at',
        uchanti_entries: 'id, date, holderName, status, updated_at',
        stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
        bom_recipes: 'id, name, finishedItemId, updated_at',
        production_runs: 'id, date, bomId, updated_at',
        employees: 'id, name, wageBasis, updated_at',
        salary_slips: 'id, month, date, employeeId, updated_at',
        tds_entries: 'id, date, partyId, section, updated_at',
        reminders: 'id, dueDate, completed, updated_at',
        settings: 'id, updated_at',
        hold_bills: 'id, slotIndex, updated_at',
        draft_bills: 'id, slotIndex, updated_at',
      })
      .upgrade(async (tx) => {
        const legacy = await tx.table('hold_bills').toArray();
        if (legacy.length > 0) {
          await tx.table('draft_bills').bulkPut(legacy);
        }
      });
    this.version(8).stores({
      sync_events: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_outbox: 'id, shop_id, entity_type, entity_id, updated_at, device_id, user_id, is_deleted, sync_status',
      sync_meta: 'id, updated_at',
      sync_logs: 'id, timestamp, status',
      staff_members: 'member_id, shop_id, email, role, is_active',
      invite_codes: 'id, shop_id, code, role, is_active',
      parties: 'id, name, alias, role, gstin, city, area, areaOrRoute, updated_at',
      items: 'id, name, barcode, hsnCode, category, itemGroup, updated_at',
      godowns: 'id, name, updated_at',
      invoices: 'id, invoiceNo, type, date, partyId, updated_at',
      rokad_entries: 'id, date, side, partyId, linkedInvoiceId, updated_at',
      holayti_entries: 'id, date, side, head, updated_at',
      uchanti_entries: 'id, date, holderName, status, updated_at',
      stock_transfers: 'id, date, itemId, fromGodownId, toGodownId, updated_at',
      bom_recipes: 'id, name, finishedItemId, updated_at',
      production_runs: 'id, date, bomId, updated_at',
      employees: 'id, name, wageBasis, updated_at',
      salary_slips: 'id, month, date, employeeId, updated_at',
      tds_entries: 'id, date, partyId, section, updated_at',
      reminders: 'id, dueDate, completed, updated_at',
      settings: 'id, updated_at',
      hold_bills: 'id, slotIndex, updated_at',
      draft_bills: 'id, slotIndex, updated_at',
      auto_backups: 'id, date, createdAt',
    });
  }
}

export const db = new KhataPannaDB();

/** Check Data Freezing Lock before allowing mutation on a voucher date */
export async function assertNotFrozen(voucherDate: string): Promise<void> {
  const s = await db.settings.get('default');
  if (s?.freezeDate && voucherDate && voucherDate <= s.freezeDate) {
    throw new Error(
      `Data Frozen up to ${s.freezeDate}. Entries on or before this date are locked by Admin.`
    );
  }
}

export async function recordSyncEnvelope<T extends { id: string }>(
  entityType: SyncEntityType,
  payload: T,
  isDeleted = false,
  syncStatus: 'pending' | 'synced' = 'pending'
): Promise<SyncEnvelope<T>> {
  const now = Date.now();
  const deviceId = getOrCreateDeviceId();
  const cachedProfile = getCachedGoogleProfileSync();
  const cachedMembership = getCachedMembershipSync();
  const userId = cachedProfile?.google_sub || '';
  const shopId = cachedMembership?.shop_id || '';
  const payloadObj = payload as unknown as Record<string, unknown>;
  const actorEmail =
    (typeof payloadObj.actor_email === 'string' && payloadObj.actor_email) ||
    cachedMembership?.email ||
    cachedProfile?.email ||
    '';
  const actorRole: ShopRole =
    (payloadObj.actor_role as ShopRole | undefined) ||
    cachedMembership?.role ||
    'OWNER';

  const envelope: SyncEnvelope<T> = {
    id: `${entityType}:${payload.id}`,
    shop_id: shopId || undefined,
    entity_type: entityType,
    entity_id: payload.id,
    updated_at: now,
    device_id: deviceId,
    user_id: userId,
    actor_email: actorEmail,
    actor_role: actorRole,
    is_deleted: isDeleted,
    payload,
    sync_status: syncStatus,
  };
  await db.sync_events.put(envelope as unknown as SyncEnvelope);

  if (syncStatus === 'pending') {
    const outboxRec: SyncOutboxRecord<T> = {
      id: generateId('out'),
      shop_id: shopId || undefined,
      entity_type: entityType,
      entity_id: payload.id,
      updated_at: now,
      device_id: deviceId,
      user_id: userId,
      actor_email: actorEmail,
      actor_role: actorRole,
      is_deleted: isDeleted,
      payload,
      sync_status: 'pending',
    };
    // Append immutable delta to sync_outbox outside the caller's scoped transaction
    void Dexie.ignoreTransaction(() =>
      db.sync_outbox.put(outboxRec as unknown as SyncOutboxRecord)
    ).then(() => {
      notifyLocalWrite(outboxRec as unknown as SyncOutboxRecord);
    });
  }

  return envelope;
}

export async function saveParty(party: Party): Promise<void> {
  const mem = getCachedMembershipSync();
  const prof = getCachedGoogleProfileSync();
  const stamped: Party = {
    ...party,
    actor_email: party.actor_email || mem?.email || prof?.email || undefined,
    actor_role: party.actor_role || mem?.role || undefined,
    updated_at: Date.now(),
  };
  await db.transaction('rw', db.parties, db.sync_events, async () => {
    await db.parties.put(stamped);
    await recordSyncEnvelope('party', stamped, Boolean(stamped.is_deleted));
  });
}

export async function saveItem(item: InventoryItem): Promise<void> {
  const stamped = { ...item, updated_at: Date.now() };
  await db.transaction('rw', db.items, db.sync_events, async () => {
    await db.items.put(stamped);
    await recordSyncEnvelope('item', stamped, Boolean(stamped.is_deleted));
  });
}

export async function bulkSaveItems(items: InventoryItem[]): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.items, db.sync_events, async () => {
    for (const item of items) {
      const stamped = { ...item, updated_at: now };
      await db.items.put(stamped);
      await recordSyncEnvelope('item', stamped, Boolean(stamped.is_deleted));
    }
  });
}

export async function saveGodown(godown: Godown): Promise<void> {
  const stamped = { ...godown, updated_at: Date.now() };
  await db.transaction('rw', db.godowns, db.sync_events, async () => {
    await db.godowns.put(stamped);
    await recordSyncEnvelope('godown', stamped, Boolean(stamped.is_deleted));
  });
}

export async function saveSettings(settings: CompanySettings): Promise<void> {
  const stamped = { ...settings, updated_at: Date.now() };
  await db.transaction('rw', db.settings, db.sync_events, async () => {
    await db.settings.put(stamped);
    await recordSyncEnvelope('settings', stamped, false);
  });
}

export async function saveRokadEntry(entry: RokadEntry): Promise<void> {
  await assertNotFrozen(entry.date);
  const mem = getCachedMembershipSync();
  const prof = getCachedGoogleProfileSync();
  const stamped: RokadEntry = {
    ...entry,
    actor_email: entry.actor_email || mem?.email || prof?.email || undefined,
    actor_role: entry.actor_role || mem?.role || undefined,
    device_prefix: entry.device_prefix || mem?.device_prefix || undefined,
    updated_at: Date.now(),
  };
  await db.transaction('rw', db.rokad_entries, db.sync_events, async () => {
    await db.rokad_entries.put(stamped);
    await recordSyncEnvelope('rokad', stamped, Boolean(stamped.is_deleted));
  });
}

export async function deleteRokadEntry(entry: RokadEntry): Promise<void> {
  await assertNotFrozen(entry.date);
  const stamped = { ...entry, is_deleted: true, updated_at: Date.now() };
  await db.transaction('rw', db.rokad_entries, db.sync_events, async () => {
    await db.rokad_entries.put(stamped);
    await recordSyncEnvelope('rokad', stamped, true);
  });
}

export async function deleteInvoice(inv: Invoice): Promise<void> {
  await assertNotFrozen(inv.date);
  const stamped = { ...inv, is_deleted: true, updated_at: Date.now() };
  await db.transaction('rw', db.invoices, db.sync_events, async () => {
    await db.invoices.put(stamped);
    await recordSyncEnvelope('invoice', stamped, true);
  });
}

export async function saveHolaytiEntry(entry: HolaytiEntry): Promise<void> {
  await assertNotFrozen(entry.date);
  const stamped = { ...entry, updated_at: Date.now() };
  await db.transaction('rw', db.holayti_entries, db.sync_events, async () => {
    await db.holayti_entries.put(stamped);
    await recordSyncEnvelope('holayti', stamped, Boolean(stamped.is_deleted));
  });
}

/** Issue a temporary Uchanti cash advance (and optionally post cash outflow to Rokad Panna) */
export async function saveUchantiEntry(
  entry: UchantiEntry,
  postCashOutToRokad = true
): Promise<void> {
  await assertNotFrozen(entry.date);
  const now = Date.now();
  await db.transaction('rw', [db.uchanti_entries, db.rokad_entries, db.sync_events], async () => {
    let linkedRokadId = entry.linkedRokadId;
    if (postCashOutToRokad && !entry.is_deleted && entry.status === 'open' && !linkedRokadId && entry.amountGiven > 0) {
      const rkdId = generateId('rkd');
      linkedRokadId = rkdId;
      const rkd: RokadEntry = {
        id: rkdId,
        voucherNo: `UCH-${entry.id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`,
        date: entry.date,
        side: 'naam',
        partyId: `uchanti_${entry.id}`,
        partyName: `Uchanti: ${entry.holderName}`,
        partyNameHi: `उचंती: ${entry.holderName}`,
        cashAmount: entry.amountGiven,
        discountAmount: 0,
        interestOrExpenseAmount: 0,
        interestExpenseLabel: '',
        paymentChannel: 'cash',
        narration: `Uchanti issued (${entry.purpose || 'Temporary advance'})`,
        updated_at: now,
      };
      await db.rokad_entries.put(rkd);
      await recordSyncEnvelope('rokad', rkd, false);
    }

    const stamped: UchantiEntry = { ...entry, linkedRokadId, updated_at: now };
    await db.uchanti_entries.put(stamped);
    await recordSyncEnvelope('uchanti', stamped, Boolean(stamped.is_deleted));
  });
}

/**
 * One-click Settle Uchanti into:
 *  - 'cash_return': Cash returns to Rokad cashbox (Jama), clearing the Uchanti account.
 *  - 'expense': Converts Uchanti directly into Shop Expense (zero extra cash outflow, balanced journal).
 *  - 'party_ledger': Closes Uchanti and transfers the paid amount to the chosen Party Ledger (net 0 cash change).
 */
export async function settleUchantiEntry(
  entry: UchantiEntry,
  mode: UchantiSettlementMode,
  options: {
    settledDate: string;
    targetParty?: Party;
    notes?: string;
  }
): Promise<void> {
  await assertNotFrozen(options.settledDate);
  const now = Date.now();
  const settleAmt = entry.amountGiven;

  await db.transaction('rw', [db.uchanti_entries, db.rokad_entries, db.sync_events], async () => {
    const updated: UchantiEntry = {
      ...entry,
      status: 'settled',
      amountSettled: settleAmt,
      settledDate: options.settledDate,
      settlementMode: mode,
      settlementTargetPartyId: options.targetParty?.id,
      settlementTargetPartyName: options.targetParty?.name,
      settlementNotes: options.notes || '',
      updated_at: now,
    };
    await db.uchanti_entries.put(updated);
    await recordSyncEnvelope('uchanti', updated, false);

    if (mode === 'cash_return') {
      const rkd: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `UCR-${entry.id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`,
        date: options.settledDate,
        side: 'jama',
        partyId: `uchanti_${entry.id}`,
        partyName: `Uchanti: ${entry.holderName}`,
        partyNameHi: `उचंती वापसी: ${entry.holderName}`,
        cashAmount: settleAmt,
        discountAmount: 0,
        interestOrExpenseAmount: 0,
        interestExpenseLabel: '',
        paymentChannel: 'cash',
        narration: options.notes || `Uchanti cash returned by ${entry.holderName}`,
        updated_at: now + 1,
      };
      await db.rokad_entries.put(rkd);
      await recordSyncEnvelope('rokad', rkd, false);
    } else if (mode === 'expense') {
      // Zero extra cash leaves box: debits Shop Expense and credits Uchanti advance account
      const rkd: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `UCE-${entry.id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`,
        date: options.settledDate,
        side: 'naam',
        partyId: `uchanti_${entry.id}`,
        partyName: `Uchanti: ${entry.holderName}`,
        partyNameHi: `उचंती खर्च: ${entry.holderName}`,
        cashAmount: 0,
        discountAmount: 0,
        interestOrExpenseAmount: settleAmt,
        interestExpenseLabel: options.notes || `Uchanti settled to Expense (${entry.purpose})`,
        paymentChannel: 'cash',
        narration: options.notes || `Settled Uchanti (${entry.holderName}) to Shop Expense`,
        updated_at: now + 1,
      };
      await db.rokad_entries.put(rkd);
      await recordSyncEnvelope('rokad', rkd, false);
    } else if (mode === 'party_ledger' && options.targetParty) {
      // Paired cash-neutral transfer: clear Uchanti (Jama) & debit Target Party (Naam)
      const clearUchanti: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `UCT-${entry.id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`,
        date: options.settledDate,
        side: 'jama',
        partyId: `uchanti_${entry.id}`,
        partyName: `Uchanti: ${entry.holderName}`,
        partyNameHi: `उचंती समायोजन: ${entry.holderName}`,
        cashAmount: settleAmt,
        discountAmount: 0,
        interestOrExpenseAmount: 0,
        interestExpenseLabel: '',
        paymentChannel: 'cash',
        narration: `Uchanti settled against ${options.targetParty.name}`,
        updated_at: now + 1,
      };
      const debitParty: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `UCP-${entry.id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`,
        date: options.settledDate,
        side: 'naam',
        partyId: options.targetParty.id,
        partyName: options.targetParty.name,
        partyNameHi: options.targetParty.nameHi,
        cashAmount: settleAmt,
        discountAmount: 0,
        interestOrExpenseAmount: 0,
        interestExpenseLabel: '',
        paymentChannel: 'cash',
        narration: options.notes || `Paid via ${entry.holderName} Uchanti`,
        updated_at: now + 2,
      };
      await db.rokad_entries.put(clearUchanti);
      await recordSyncEnvelope('rokad', clearUchanti, false);
      await db.rokad_entries.put(debitParty);
      await recordSyncEnvelope('rokad', debitParty, false);
    }
  });
}

export async function saveBomRecipe(recipe: BomRecipe): Promise<void> {
  const stamped = { ...recipe, updated_at: Date.now() };
  await db.transaction('rw', db.bom_recipes, db.sync_events, async () => {
    await db.bom_recipes.put(stamped);
    await recordSyncEnvelope('bom', stamped, Boolean(stamped.is_deleted));
  });
}

/** Execute BOM Auto-Production: deduct raw materials, add finished goods & by-product */
export async function executeBomProduction(
  recipe: BomRecipe,
  batchMultiplier: number,
  godownId: string,
  date: string,
  notes: string
): Promise<ProductionRun> {
  await assertNotFrozen(date);
  const run: ProductionRun = {
    id: generateId('prd'),
    date,
    bomId: recipe.id,
    bomName: recipe.name,
    batchMultiplier,
    godownId,
    finishedQtyProduced: round3(recipe.finishedQtyPerBatch * batchMultiplier),
    byProductQtyProduced: round3((recipe.byProductQtyPerBatch ?? 0) * batchMultiplier),
    notes,
    updated_at: Date.now(),
  };

  await db.transaction('rw', [db.items, db.production_runs, db.sync_events], async () => {
    for (const comp of recipe.rawMaterials) {
      const rm = await db.items.get(comp.itemId);
      if (!rm) continue;
      const prev = rm.godownStock[godownId] ?? 0;
      const updated = {
        ...rm,
        godownStock: { ...rm.godownStock, [godownId]: round3(prev - comp.qtyPerBatch * batchMultiplier) },
        updated_at: Date.now(),
      };
      await db.items.put(updated);
      await recordSyncEnvelope('item', updated, false);
    }

    const fin = await db.items.get(recipe.finishedItemId);
    if (fin) {
      const prev = fin.godownStock[godownId] ?? 0;
      const updated = {
        ...fin,
        godownStock: { ...fin.godownStock, [godownId]: round3(prev + run.finishedQtyProduced) },
        updated_at: Date.now(),
      };
      await db.items.put(updated);
      await recordSyncEnvelope('item', updated, false);
    }

    if (recipe.byProductItemId && run.byProductQtyProduced > 0) {
      const bp = await db.items.get(recipe.byProductItemId);
      if (bp) {
        const prev = bp.godownStock[godownId] ?? 0;
        const updated = {
          ...bp,
          godownStock: { ...bp.godownStock, [godownId]: round3(prev + run.byProductQtyProduced) },
          updated_at: Date.now(),
        };
        await db.items.put(updated);
        await recordSyncEnvelope('item', updated, false);
      }
    }

    await db.production_runs.put(run);
    await recordSyncEnvelope('production_run', run, false);
  });

  return run;
}

export async function saveEmployee(emp: Employee): Promise<void> {
  const stamped = { ...emp, updated_at: Date.now() };
  await db.transaction('rw', db.employees, db.sync_events, async () => {
    await db.employees.put(stamped);
    await recordSyncEnvelope('employee', stamped, Boolean(stamped.is_deleted));
  });
}

export async function saveSalarySlip(slip: SalarySlip, autoPostToRokad: boolean): Promise<void> {
  await assertNotFrozen(slip.date);
  const stamped = { ...slip, postedToRokad: autoPostToRokad, updated_at: Date.now() };
  await db.transaction('rw', [db.salary_slips, db.rokad_entries, db.sync_events], async () => {
    await db.salary_slips.put(stamped);
    await recordSyncEnvelope('salary_slip', stamped, Boolean(stamped.is_deleted));
    if (autoPostToRokad && stamped.netPay > 0) {
      const rkd: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `SAL-${stamped.month.slice(-2)}`,
        date: stamped.date,
        side: 'naam',
        partyId: 'sys_expense',
        partyName: `Salary: ${stamped.employeeName}`,
        partyNameHi: `वेतन: ${stamped.employeeName}`,
        cashAmount: stamped.netPay,
        discountAmount: 0,
        interestOrExpenseAmount: stamped.netPay,
        interestExpenseLabel: 'Staff Salary & Wages',
        paymentChannel: 'cash',
        narration: `Salary ${stamped.month} (${stamped.unitsWorked} units, OT ${stamped.overtimeHours}h)`,
        updated_at: Date.now(),
      };
      await db.rokad_entries.put(rkd);
      await recordSyncEnvelope('rokad', rkd, false);
    }
  });
}

export async function saveTdsEntry(tds: TdsEntry): Promise<void> {
  await assertNotFrozen(tds.date);
  const stamped = { ...tds, updated_at: Date.now() };
  await db.transaction('rw', db.tds_entries, db.sync_events, async () => {
    await db.tds_entries.put(stamped);
    await recordSyncEnvelope('tds_entry', stamped, Boolean(stamped.is_deleted));
  });
}

export async function recalculateAndRepostTds(
  section: TdsEntry['section'],
  newRate: number
): Promise<number> {
  let updatedCount = 0;
  await db.transaction('rw', db.tds_entries, db.sync_events, async () => {
    const entries = await db.tds_entries
      .where('section')
      .equals(section)
      .filter((t) => !t.is_deleted)
      .toArray();
    for (const old of entries) {
      // Soft-delete old TDS entry and post recalculated entry
      const deletedOld = { ...old, is_deleted: true, updated_at: Date.now() };
      await db.tds_entries.put(deletedOld);
      await recordSyncEnvelope('tds_entry', deletedOld, true);

      const newAmt = Math.round(old.grossAmount * newRate) / 100;
      const reposted: TdsEntry = {
        ...old,
        id: generateId('tds'),
        tdsRate: newRate,
        tdsAmount: newAmt,
        netPayable: Math.round((old.grossAmount - newAmt) * 100) / 100,
        notes: `${old.notes ? old.notes + ' · ' : ''}Recalculated @ ${newRate}%`,
        is_deleted: false,
        updated_at: Date.now() + 1,
      };
      await db.tds_entries.put(reposted);
      await recordSyncEnvelope('tds_entry', reposted, false);
      updatedCount++;
    }
  });
  return updatedCount;
}

export async function saveReminder(rem: TaskReminder): Promise<void> {
  const stamped = { ...rem, updated_at: Date.now() };
  await db.transaction('rw', db.reminders, db.sync_events, async () => {
    await db.reminders.put(stamped);
    await recordSyncEnvelope('reminder', stamped, Boolean(stamped.is_deleted));
  });
}

export async function transferRokadDayEntries(
  fromDate: string,
  toDate: string
): Promise<number> {
  if (!fromDate || !toDate || fromDate === toDate) return 0;
  await assertNotFrozen(fromDate);
  await assertNotFrozen(toDate);
  let moved = 0;
  await db.transaction('rw', db.rokad_entries, db.sync_events, async () => {
    const rows = await db.rokad_entries
      .where('date')
      .equals(fromDate)
      .filter((r) => !r.is_deleted)
      .toArray();
    for (const row of rows) {
      const updated = { ...row, date: toDate, updated_at: Date.now() };
      await db.rokad_entries.put(updated);
      await recordSyncEnvelope('rokad', updated, false);
      moved++;
    }
  });
  return moved;
}

/**
 * One-click Swap Jama <-> Naam on a Rokad Panna row, syncing immediately via sync_events.
 */
export async function swapRokadEntrySide(entryId: string): Promise<RokadEntry | null> {
  const existing = await db.rokad_entries.get(entryId);
  if (!existing || existing.is_deleted) return null;
  await assertNotFrozen(existing.date);
  const swapped = buildSwappedRokadEntry(existing);
  await db.transaction('rw', db.rokad_entries, db.sync_events, async () => {
    await db.rokad_entries.put(swapped);
    await recordSyncEnvelope('rokad', swapped, false);
  });
  return swapped;
}

/**
 * Saves or updates a Hold Bill draft cart in Dexie.js `draft_bills` (capped at MAX_HOLD_BILLS = 5).
 */
export async function saveHoldBillCart(cart: HoldBillCart): Promise<HoldBillCart> {
  const existing = await db.draft_bills.get(cart.id);
  if (!existing) {
    const count = await db.draft_bills.count();
    if (count >= MAX_HOLD_BILLS) {
      throw new Error(`Maximum ${MAX_HOLD_BILLS} Hold Bills active. Resume or close a held bill first.`);
    }
  }
  const stamped: HoldBillCart = { ...cart, updated_at: Date.now() };
  await db.draft_bills.put(stamped);
  return stamped;
}

export async function deleteHoldBillCart(cartId: string): Promise<void> {
  await db.draft_bills.delete(cartId);
}

/**
 * Posts a BYAJ_DEBIT voucher to Dexie.js and queues it to Supabase `sync_events`.
 * Restricted to OWNER and ACCOUNTANT roles.
 */
export async function postByajDebitVoucher(params: {
  party: Party;
  byajAmount: number;
  date: string;
  monthlyRate: number;
  narration: string;
  actorRole?: ShopRole;
  actorEmail?: string;
  devicePrefix?: string;
}): Promise<RokadEntry> {
  if (params.actorRole && params.actorRole !== 'OWNER' && params.actorRole !== 'ACCOUNTANT') {
    throw new Error('Only Shop Owner or Accountant can post Byaj (Interest) debit vouchers.');
  }
  if (params.byajAmount <= 0) {
    throw new Error('Byaj amount must be greater than zero.');
  }
  await assertNotFrozen(params.date);
  const mem = getCachedMembershipSync();
  const prof = getCachedGoogleProfileSync();
  const prefix = params.devicePrefix || mem?.device_prefix || 'OWN-';
  const entry: RokadEntry = {
    id: generateId('byaj'),
    voucherNo: `${prefix}BYAJ/${Date.now().toString().slice(-4)}`,
    voucherType: 'BYAJ_DEBIT',
    date: params.date,
    side: 'naam',
    partyId: params.party.id,
    partyName: params.party.name,
    partyNameHi: params.party.nameHi || params.party.name,
    cashAmount: 0,
    discountAmount: 0,
    interestOrExpenseAmount: Math.round(params.byajAmount * 100) / 100,
    interestExpenseLabel: `Byaj @ ${params.monthlyRate}%/mo`,
    paymentChannel: 'cash',
    narration: params.narration,
    actor_email: params.actorEmail || mem?.email || prof?.email || undefined,
    actor_role: params.actorRole || mem?.role || 'OWNER',
    device_prefix: prefix,
    updated_at: Date.now(),
  };
  await db.transaction('rw', db.rokad_entries, db.sync_events, async () => {
    await db.rokad_entries.put(entry);
    await recordSyncEnvelope('rokad', entry, false);
  });
  return entry;
}

export async function saveInvoiceWithStockAndRokad(invoice: Invoice): Promise<void> {
  await assertNotFrozen(invoice.date);
  const mem = getCachedMembershipSync();
  const prof = getCachedGoogleProfileSync();
  const now = Date.now();

  await db.transaction(
    'rw',
    [db.invoices, db.items, db.rokad_entries, db.sync_events],
    async () => {
      const existing = await db.invoices.get(invoice.id);
      const stamped: Invoice = {
        ...invoice,
        createdAt: existing?.createdAt ?? invoice.createdAt ?? now,
        lastEditedAt: existing ? now : invoice.lastEditedAt,
        printedAt: invoice.printedAt ?? existing?.printedAt,
        actor_email: invoice.actor_email || mem?.email || prof?.email || undefined,
        actor_role: invoice.actor_role || mem?.role || undefined,
        device_prefix: invoice.device_prefix || mem?.device_prefix || undefined,
        updated_at: now,
      };
      await db.invoices.put(stamped);
      await recordSyncEnvelope('invoice', stamped, Boolean(stamped.is_deleted));

      const affectsStock =
        !existing &&
        (stamped.type === 'sale' ||
          stamped.type === 'purchase' ||
          stamped.type === 'challan' ||
          stamped.type === 'stock_only') &&
        !stamped.convertedFromChallanId;

      if (affectsStock) {
        for (const line of stamped.lines) {
          if (line.isServiceItem || line.isFixedAsset) continue;
          const item = await db.items.get(line.itemId);
          if (!item || item.isServiceItem || item.isFixedAsset) continue;
          const current = item.godownStock[line.godownId] ?? 0;
          const stockChange =
            stamped.type === 'purchase' || stamped.type === 'stock_only'
              ? line.baseUnitDelta
              : -line.baseUnitDelta;
          const nextStock = round3(current + stockChange);
          let nextSizeStock = item.sizeStock;
          if (line.sizeBreakdown && Object.keys(line.sizeBreakdown).length > 0) {
            const dir = stamped.type === 'purchase' || stamped.type === 'stock_only' ? 1 : -1;
            const retSign = line.isReturn ? -1 : 1;
            const deltas: Record<string, number> = {};
            for (const [sz, qty] of Object.entries(line.sizeBreakdown)) {
              deltas[sz] = round3((Number(qty) || 0) * dir * retSign);
            }
            nextSizeStock = applySizeStockChanges(item.sizeStock, deltas);
          } else if (line.footwearSize) {
            nextSizeStock = applySizeStockChanges(item.sizeStock, {
              [line.footwearSize]: stockChange,
            });
          }
          const updatedItem: InventoryItem = {
            ...item,
            godownStock: { ...item.godownStock, [line.godownId]: nextStock },
            ...(nextSizeStock ? { sizeStock: nextSizeStock } : {}),
            updated_at: Date.now(),
          };
          await db.items.put(updatedItem);
          await recordSyncEnvelope('item', updatedItem, false);
        }
      }

      if (stamped.convertedFromChallanId) {
        const challan = await db.invoices.get(stamped.convertedFromChallanId);
        if (challan) {
          const updatedChallan: Invoice = {
            ...challan,
            convertedToInvoiceId: stamped.id,
            updated_at: Date.now(),
          };
          await db.invoices.put(updatedChallan);
          await recordSyncEnvelope('invoice', updatedChallan, false);
        }
      }

      if (stamped.convertedFromEstimateId) {
        const est = await db.invoices.get(stamped.convertedFromEstimateId);
        if (est) {
          const updatedEst: Invoice = {
            ...est,
            convertedToInvoiceId: stamped.id,
            updated_at: Date.now(),
          };
          await db.invoices.put(updatedEst);
          await recordSyncEnvelope('invoice', updatedEst, false);
        }
      }

      if (stamped.convertedFromOrderId) {
        const ord = await db.invoices.get(stamped.convertedFromOrderId);
        if (ord) {
          const updatedOrd: Invoice = {
            ...ord,
            convertedToInvoiceId: stamped.id,
            updated_at: Date.now(),
          };
          await db.invoices.put(updatedOrd);
          await recordSyncEnvelope('invoice', updatedOrd, false);
        }
      }

      if (
        !existing &&
        (stamped.type === 'sale' || stamped.type === 'purchase') &&
        stamped.paymentMode !== 'credit' &&
        stamped.amountReceived > 0
      ) {
        const rokadRow: RokadEntry = {
          id: generateId('rkd'),
          voucherNo: stamped.invoiceNo,
          date: stamped.date,
          side: stamped.type === 'sale' ? 'jama' : 'naam',
          partyId: stamped.partyId,
          partyName: stamped.partyName,
          partyNameHi: stamped.partyNameHi,
          cashAmount: stamped.amountReceived,
          discountAmount: 0,
          interestOrExpenseAmount: 0,
          interestExpenseLabel: '',
          paymentChannel: stamped.paymentMode,
          narration: `Against ${stamped.type === 'sale' ? 'Bill' : 'Purchase'} #${stamped.invoiceNo}`,
          linkedInvoiceId: stamped.id,
          actor_email: stamped.actor_email,
          actor_role: stamped.actor_role,
          device_prefix: stamped.device_prefix,
          updated_at: Date.now(),
        };
        await db.rokad_entries.put(rokadRow);
        await recordSyncEnvelope('rokad', rokadRow, false);
      }
    }
  );
}

export async function executeStockTransfer(transfer: StockTransfer): Promise<void> {
  await assertNotFrozen(transfer.date);
  const stamped = { ...transfer, updated_at: Date.now() };
  await db.transaction('rw', [db.items, db.stock_transfers, db.sync_events], async () => {
    const item = await db.items.get(stamped.itemId);
    if (!item) throw new Error('Item not found');
    const fromQty = item.godownStock[stamped.fromGodownId] ?? 0;
    const toQty = item.godownStock[stamped.toGodownId] ?? 0;
    const updatedItem: InventoryItem = {
      ...item,
      godownStock: {
        ...item.godownStock,
        [stamped.fromGodownId]: round3(fromQty - stamped.qty),
        [stamped.toGodownId]: round3(toQty + stamped.qty),
      },
      updated_at: Date.now(),
    };
    await db.items.put(updatedItem);
    await recordSyncEnvelope('item', updatedItem, false);
    await db.stock_transfers.put(stamped);
    await recordSyncEnvelope('stock_transfer', stamped, false);
  });
}

/** Merge Duplicate Items: consolidates stock from sourceItemId into targetItemId and soft-deletes source */
export async function mergeDuplicateItems(
  sourceItemId: string,
  targetItemId: string
): Promise<void> {
  if (sourceItemId === targetItemId) return;
  await db.transaction('rw', [db.items, db.sync_events], async () => {
    const src = await db.items.get(sourceItemId);
    const tgt = await db.items.get(targetItemId);
    if (!src || !tgt) return;

    const mergedStock = { ...tgt.godownStock };
    for (const [gdw, qty] of Object.entries(src.godownStock)) {
      mergedStock[gdw] = round3((mergedStock[gdw] ?? 0) + qty);
    }
    const updatedTarget: InventoryItem = {
      ...tgt,
      godownStock: mergedStock,
      updated_at: Date.now(),
    };
    const deletedSource: InventoryItem = {
      ...src,
      is_deleted: true,
      updated_at: Date.now(),
    };
    await db.items.put(updatedTarget);
    await recordSyncEnvelope('item', updatedTarget, false);
    await db.items.put(deletedSource);
    await recordSyncEnvelope('item', deletedSource, true);
  });
}

/** Merge Duplicate Parties: re-links invoices & Rokad entries from sourcePartyId to targetPartyId */
export async function mergeDuplicateParties(
  sourcePartyId: string,
  targetPartyId: string
): Promise<void> {
  if (sourcePartyId === targetPartyId) return;
  await db.transaction('rw', [db.parties, db.invoices, db.rokad_entries, db.sync_events], async () => {
    const src = await db.parties.get(sourcePartyId);
    const tgt = await db.parties.get(targetPartyId);
    if (!src || !tgt) return;

    const updatedTgt: Party = {
      ...tgt,
      openingBalance: tgt.openingBalance + src.openingBalance,
      updated_at: Date.now(),
    };
    await db.parties.put(updatedTgt);
    await recordSyncEnvelope('party', updatedTgt, false);

    const srcInvoices = await db.invoices.where('partyId').equals(sourcePartyId).toArray();
    for (const inv of srcInvoices) {
      const next = { ...inv, partyId: tgt.id, partyName: tgt.name, partyNameHi: tgt.nameHi, updated_at: Date.now() };
      await db.invoices.put(next);
      await recordSyncEnvelope('invoice', next, Boolean(next.is_deleted));
    }

    const srcRokad = await db.rokad_entries.where('partyId').equals(sourcePartyId).toArray();
    for (const r of srcRokad) {
      const next = { ...r, partyId: tgt.id, partyName: tgt.name, partyNameHi: tgt.nameHi, updated_at: Date.now() };
      await db.rokad_entries.put(next);
      await recordSyncEnvelope('rokad', next, Boolean(next.is_deleted));
    }

    const deletedSrc = { ...src, is_deleted: true, updated_at: Date.now() };
    await db.parties.put(deletedSrc);
    await recordSyncEnvelope('party', deletedSrc, true);
  });
}

/** Pen-Drive Auto-Wipe: removes transferred voucher/pending sync envelopes after verified merge */
export async function wipeTransferredPendingEvents(eventIds: string[]): Promise<number> {
  let count = 0;
  await db.transaction('rw', db.sync_events, async () => {
    for (const id of eventIds) {
      await db.sync_events.delete(id);
      count++;
    }
  });
  return count;
}

export async function applyIncomingEnvelopesDetailed(
  envelopes: SyncEnvelope[]
): Promise<{ applied: number; conflictsResolved: number }> {
  let applied = 0;
  let conflictsResolved = 0;

  await db.transaction(
    'rw',
    [
      db.sync_events,
      db.parties,
      db.items,
      db.godowns,
      db.invoices,
      db.rokad_entries,
      db.holayti_entries,
      db.uchanti_entries,
      db.stock_transfers,
      db.bom_recipes,
      db.production_runs,
      db.employees,
      db.salary_slips,
      db.tds_entries,
      db.reminders,
      db.settings,
    ],
    async () => {
      for (const ev of envelopes) {
        if (!ev || !ev.id || !ev.entity_type || !ev.payload || typeof ev.payload !== 'object') {
          continue;
        }
        const existing = await db.sync_events.get(ev.id);
        if (existing) {
          // Deterministic Last-Write-Wins (UTC updated_at with device_id tie-break)
          if (existing.updated_at > ev.updated_at) {
            conflictsResolved++;
            continue;
          }
          if (existing.updated_at === ev.updated_at) {
            if ((existing.device_id || '') >= (ev.device_id || '')) {
              continue;
            }
            conflictsResolved++;
          } else {
            conflictsResolved++;
          }
        }

        const normalizedEnv: SyncEnvelope = {
          ...ev,
          entity_id: ev.entity_id || String((ev.payload as Record<string, unknown>).id || ev.id.split(':')[1] || ''),
          sync_status: 'synced',
        };

        await db.sync_events.put(normalizedEnv);
        const payload = ev.payload as Record<string, unknown>;
        switch (ev.entity_type) {
          case 'party':
            await db.parties.put(payload as unknown as Party);
            break;
          case 'item':
            await db.items.put(payload as unknown as InventoryItem);
            break;
          case 'godown':
            await db.godowns.put(payload as unknown as Godown);
            break;
          case 'invoice':
            await db.invoices.put(payload as unknown as Invoice);
            break;
          case 'rokad':
            await db.rokad_entries.put(payload as unknown as RokadEntry);
            break;
          case 'holayti':
            await db.holayti_entries.put(payload as unknown as HolaytiEntry);
            break;
          case 'uchanti':
            await db.uchanti_entries.put(payload as unknown as UchantiEntry);
            break;
          case 'stock_transfer':
            await db.stock_transfers.put(payload as unknown as StockTransfer);
            break;
          case 'bom':
            await db.bom_recipes.put(payload as unknown as BomRecipe);
            break;
          case 'production_run':
            await db.production_runs.put(payload as unknown as ProductionRun);
            break;
          case 'employee':
            await db.employees.put(payload as unknown as Employee);
            break;
          case 'salary_slip':
            await db.salary_slips.put(payload as unknown as SalarySlip);
            break;
          case 'tds_entry':
            await db.tds_entries.put(payload as unknown as TdsEntry);
            break;
          case 'reminder':
            await db.reminders.put(payload as unknown as TaskReminder);
            break;
          case 'settings':
            await db.settings.put(payload as unknown as CompanySettings);
            break;
        }
        applied++;
      }
    }
  );
  return { applied, conflictsResolved };
}

export async function applyIncomingEnvelopes(envelopes: SyncEnvelope[]): Promise<number> {
  const { applied } = await applyIncomingEnvelopesDetailed(envelopes);
  return applied;
}

export async function markAllEventsSynced(): Promise<void> {
  await db.transaction('rw', [db.sync_events, db.sync_outbox], async () => {
    const pending = await db.sync_events
      .where('sync_status')
      .anyOf(['pending', 'failed'])
      .toArray();
    if (pending.length > 0) {
      await db.sync_events.bulkPut(
        pending.map((e) => ({ ...e, sync_status: 'synced', last_error: undefined }))
      );
    }
    const pendingOut = await db.sync_outbox
      .where('sync_status')
      .anyOf(['pending', 'failed'])
      .toArray();
    if (pendingOut.length > 0) {
      await db.sync_outbox.bulkPut(
        pendingOut.map((o) => ({ ...o, sync_status: 'synced', last_error: undefined }))
      );
    }
  });
}

export async function getSyncMeta(): Promise<SyncMetadata> {
  const existing = await db.sync_meta.get('default');
  if (existing) return existing;
  const fresh: SyncMetadata = {
    id: 'default',
    last_pulled_at: 0,
    last_pushed_at: 0,
    synced_file_ids: [],
    cached_profile: getCachedGoogleProfileSync(),
    updated_at: Date.now(),
  };
  await db.sync_meta.put(fresh);
  return fresh;
}

export async function updateSyncMeta(patch: Partial<SyncMetadata>): Promise<SyncMetadata> {
  const current = await getSyncMeta();
  const next: SyncMetadata = {
    ...current,
    ...patch,
    id: 'default',
    updated_at: Date.now(),
  };
  await db.sync_meta.put(next);
  if ('cached_profile' in patch) {
    setCachedGoogleProfileSync(next.cached_profile);
  }
  if ('active_membership' in patch) {
    setCachedMembershipSync(next.active_membership ?? null);
  }
  return next;
}

export async function appendSyncLog(entry: Omit<SyncLogEntry, 'id'>): Promise<void> {
  const log: SyncLogEntry = { ...entry, id: generateId('slog') };
  await db.sync_logs.put(log);
  // Keep log table compact (latest 80 entries)
  const count = await db.sync_logs.count();
  if (count > 80) {
    const oldest = await db.sync_logs.orderBy('timestamp').limit(count - 80).primaryKeys();
    await db.sync_logs.bulkDelete(oldest);
  }
}

export async function getPendingOutboxRecords(): Promise<SyncOutboxRecord[]> {
  return db.sync_outbox.where('sync_status').anyOf(['pending', 'failed']).sortBy('updated_at');
}

export async function markOutboxRecordsSynced(outboxIds: string[], envelopeKeys: string[]): Promise<void> {
  await db.transaction('rw', [db.sync_outbox, db.sync_events], async () => {
    if (outboxIds.length > 0) {
      const rows = await db.sync_outbox.bulkGet(outboxIds);
      const valid = rows.filter((r): r is SyncOutboxRecord => Boolean(r));
      if (valid.length > 0) {
        await db.sync_outbox.bulkPut(
          valid.map((r) => ({ ...r, sync_status: 'synced', last_error: undefined }))
        );
      }
    }
    if (envelopeKeys.length > 0) {
      const envs = await db.sync_events.bulkGet(envelopeKeys);
      const validEnvs = envs.filter((e): e is SyncEnvelope => Boolean(e));
      if (validEnvs.length > 0) {
        await db.sync_events.bulkPut(
          validEnvs.map((e) => ({ ...e, sync_status: 'synced', last_error: undefined }))
        );
      }
    }
  });
}

export async function markOutboxRecordsFailed(
  outboxIds: string[],
  envelopeKeys: string[],
  errorMessage: string
): Promise<void> {
  await db.transaction('rw', [db.sync_outbox, db.sync_events], async () => {
    if (outboxIds.length > 0) {
      const rows = await db.sync_outbox.bulkGet(outboxIds);
      const valid = rows.filter((r): r is SyncOutboxRecord => Boolean(r));
      if (valid.length > 0) {
        await db.sync_outbox.bulkPut(
          valid.map((r) => ({ ...r, sync_status: 'failed', last_error: errorMessage }))
        );
      }
    }
    if (envelopeKeys.length > 0) {
      const envs = await db.sync_events.bulkGet(envelopeKeys);
      const validEnvs = envs.filter((e): e is SyncEnvelope => Boolean(e));
      if (validEnvs.length > 0) {
        await db.sync_events.bulkPut(
          validEnvs.map((e) => ({ ...e, sync_status: 'failed', last_error: errorMessage }))
        );
      }
    }
  });
}

/**
 * Deletes a queued sync item cleanly from both Dexie `sync_outbox` and `sync_events`
 * so the header badge count, Sync Queue Inspector modal, and Local Event Store stay in sync.
 */
export async function deleteQueuedSyncItem(
  envelopeId: string,
  outboxIds: string[] = []
): Promise<void> {
  const sepIdx = envelopeId.indexOf(':');
  const entityType = sepIdx > 0 ? envelopeId.slice(0, sepIdx) : '';
  const entityId = sepIdx > 0 ? envelopeId.slice(sepIdx + 1) : '';

  await db.transaction('rw', [db.sync_outbox, db.sync_events], async () => {
    if (outboxIds.length > 0) {
      await db.sync_outbox.bulkDelete(outboxIds);
    }
    if (entityType && entityId) {
      const matchingOutbox = await db.sync_outbox
        .where('entity_id')
        .equals(entityId)
        .filter((r) => r.entity_type === entityType && r.sync_status !== 'synced')
        .primaryKeys();
      if (matchingOutbox.length > 0) {
        await db.sync_outbox.bulkDelete(matchingOutbox);
      }
    }
    await db.sync_events.delete(envelopeId);
  });
}

export async function attachUserIdToPendingRecords(
  userId: string,
  shopId?: string,
  actorEmail?: string,
  actorRole?: ShopRole
): Promise<void> {
  if (!userId && !shopId) return;
  await db.transaction('rw', [db.sync_outbox, db.sync_events], async () => {
    const out = await db.sync_outbox.where('sync_status').equals('pending').toArray();
    const needsOut = out.filter((r) => (!r.user_id && userId) || (!r.shop_id && shopId));
    if (needsOut.length > 0) {
      await db.sync_outbox.bulkPut(
        needsOut.map((r) => ({
          ...r,
          user_id: r.user_id || userId,
          shop_id: r.shop_id || shopId,
          actor_email: r.actor_email || actorEmail,
          actor_role: r.actor_role || actorRole,
        }))
      );
    }
    const envs = await db.sync_events.where('sync_status').equals('pending').toArray();
    const needsEnv = envs.filter((e) => (!e.user_id && userId) || (!e.shop_id && shopId));
    if (needsEnv.length > 0) {
      await db.sync_events.bulkPut(
        needsEnv.map((e) => ({
          ...e,
          user_id: e.user_id || userId,
          shop_id: e.shop_id || shopId,
          actor_email: e.actor_email || actorEmail,
          actor_role: e.actor_role || actorRole,
        }))
      );
    }
  });
}

/** Stamps printedAt timestamp on an invoice for OWNER/ACCOUNTANT audit trail. */
export async function markInvoicePrinted(invoiceId: string): Promise<void> {
  const existing = await db.invoices.get(invoiceId);
  if (!existing) return;
  const now = Date.now();
  const updated: Invoice = { ...existing, printedAt: now, updated_at: now };
  await db.transaction('rw', db.invoices, db.sync_events, async () => {
    await db.invoices.put(updated);
    await recordSyncEnvelope('invoice', updated, Boolean(updated.is_deleted));
  });
}

/**
 * Automatic daily snapshot saved locally in Dexie `auto_backups` (keeps latest 7 days).
 * Invoked silently on tab hide / beforeunload or on-demand from Backup Settings.
 */
export async function saveAutoBackupSnapshot(): Promise<AutoBackupSnapshot | null> {
  try {
    const [settings, parties, items, godowns, invoices, rokad, holayti, uchanti, bomRecipes, employees, syncEvents] =
      await Promise.all([
        db.settings.get('default'),
        db.parties.toArray(),
        db.items.toArray(),
        db.godowns.toArray(),
        db.invoices.toArray(),
        db.rokad_entries.toArray(),
        db.holayti_entries.toArray(),
        db.uchanti_entries.toArray(),
        db.bom_recipes.toArray(),
        db.employees.toArray(),
        db.sync_events.toArray(),
      ]);

    const today = new Date().toISOString().slice(0, 10);
    const now = Date.now();
    const payload = {
      format: 'OpenRokad-AutoBackup-v1',
      exportedAt: new Date(now).toISOString(),
      firmName: settings?.firmName || 'Open Rokad',
      settings,
      parties,
      items,
      godowns,
      invoices,
      rokad_entries: rokad,
      holayti_entries: holayti,
      uchanti_entries: uchanti,
      bom_recipes: bomRecipes,
      employees,
      sync_events: syncEvents,
    };

    const snapshot: AutoBackupSnapshot = {
      id: `auto_${today}`,
      date: today,
      createdAt: now,
      firmName: settings?.firmName || 'Open Rokad',
      recordCounts: {
        parties: parties.filter((p) => !p.is_deleted).length,
        items: items.filter((i) => !i.is_deleted).length,
        invoices: invoices.filter((inv) => !inv.is_deleted).length,
        rokad: rokad.filter((r) => !r.is_deleted).length,
      },
      payloadJson: JSON.stringify(payload),
    };

    await db.auto_backups.put(snapshot);

    // Keep only the latest 7 daily snapshots
    const allSnaps = await db.auto_backups.orderBy('createdAt').reverse().toArray();
    if (allSnaps.length > 7) {
      const toRemove = allSnaps.slice(7).map((s) => s.id);
      await db.auto_backups.bulkDelete(toRemove);
    }
    return snapshot;
  } catch {
    return null;
  }
}

export async function restoreAutoBackupSnapshot(snapshotId: string): Promise<number> {
  const snap = await db.auto_backups.get(snapshotId);
  if (!snap) throw new Error('Backup snapshot not found.');
  const parsed = JSON.parse(snap.payloadJson) as { sync_events?: SyncEnvelope[] };
  if (Array.isArray(parsed.sync_events) && parsed.sync_events.length > 0) {
    return applyIncomingEnvelopes(parsed.sync_events);
  }
  return 0;
}

