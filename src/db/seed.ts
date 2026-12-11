import { db, getOrCreateDeviceId, recordSyncEnvelope } from './database';
import type { CompanySettings, Godown } from '../types/models';

const LEGACY_DEMO_FIRM_NAME = 'Shree Ganesh Kirana & Vastra Bhandar';

/**
 * Initializes essential statutory & system defaults on a clean ₹0.00 ledger.
 * Contains ZERO dummy parties, ZERO mock transactions, and ZERO sample inventory items.
 * If an older preview database with legacy demo data is detected, it wipes those demo records
 * cleanly so the user starts with a genuine ₹0.00 production ledger.
 */
export async function initializeSystemDefaults(): Promise<void> {
  const existingSettings = await db.settings.get('default');
  const legacyDemoParty = await db.parties.get('pty_bharat');

  const hasLegacyDemoData =
    Boolean(legacyDemoParty) ||
    existingSettings?.firmName === LEGACY_DEMO_FIRM_NAME;

  if (existingSettings && !hasLegacyDemoData && existingSettings.firms && existingSettings.users) {
    return;
  }

  const now = Date.now();
  const deviceId = getOrCreateDeviceId();

  const defaultSettings: CompanySettings = {
    id: 'default',
    activeFirmId: 'firm_main',
    financialYear: 'FY 2026-27',
    firms: [
      {
        id: 'firm_main',
        firmName: 'My Business',
        firmNameHi: 'मेरा व्यवसाय',
        gstin: '',
        financialYear: 'FY 2026-27',
        stateCode: '08',
        stateName: 'Rajasthan',
      },
    ],
    firmName: 'My Business',
    firmNameHi: 'मेरा व्यवसाय',
    tagline: '',
    gstin: '',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: '',
    phone: '',
    upiId: '',
    upiPayeeName: '',
    openingCashBalance: 0,
    openingBankBalance: 0,
    salePrefix: 'INV/',
    purchasePrefix: 'PUR/',
    estimatePrefix: 'EST/',
    challanPrefix: 'DC/',
    language: 'en',
    notation: 'mahajani',
    freezeDate: '',
    activeUserId: 'usr_owner',
    requirePinLock: false,
    setupCompleted: false,
    users: [
      {
        id: 'usr_owner',
        name: 'Owner (Admin)',
        role: 'Owner',
        pin: '1234',
        canCreate: true,
        canEdit: true,
        canDelete: true,
        canViewReports: true,
        canManageSettings: true,
      },
      {
        id: 'usr_accountant',
        name: 'Accountant',
        role: 'Munim (Accountant)',
        pin: '2222',
        canCreate: true,
        canEdit: true,
        canDelete: false,
        canViewReports: true,
        canManageSettings: false,
      },
      {
        id: 'usr_counter',
        name: 'Counter Operator',
        role: 'Counter Operator',
        pin: '3333',
        canCreate: true,
        canEdit: false,
        canDelete: false,
        canViewReports: false,
        canManageSettings: false,
      },
    ],
    deviceId,
    syncConfig: {
      provider: 'google_drive',
      endpointUrl: '',
      apiKeyOrToken: '',
      lanPeerUrl: '',
      lastSyncedAt: null,
      autoBackupOnExit: true,
      autoSyncEnabled: true,
      realtimeEnabled: true,
    },
    updated_at: now,
  };

  // Essential system default storage location so new stock items can be saved immediately
  const defaultGodown: Godown = {
    id: 'gdw_main',
    name: 'Main Shop / Godown',
    nameHi: 'मुख्य दुकान / गोदाम',
    location: 'Primary',
    isDefault: true,
    updated_at: now,
  };

  await db.transaction(
    'rw',
    [
      db.settings,
      db.godowns,
      db.parties,
      db.items,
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
      db.sync_events,
    ],
    async () => {
      if (hasLegacyDemoData) {
        await Promise.all([
          db.parties.clear(),
          db.items.clear(),
          db.godowns.clear(),
          db.invoices.clear(),
          db.rokad_entries.clear(),
          db.holayti_entries.clear(),
          db.uchanti_entries.clear(),
          db.stock_transfers.clear(),
          db.bom_recipes.clear(),
          db.production_runs.clear(),
          db.employees.clear(),
          db.salary_slips.clear(),
          db.tds_entries.clear(),
          db.reminders.clear(),
          db.sync_events.clear(),
        ]);
      }

      await db.settings.put(defaultSettings);
      await recordSyncEnvelope('settings', defaultSettings, false, 'synced');

      const godownCount = await db.godowns.count();
      if (godownCount === 0) {
        await db.godowns.put(defaultGodown);
        await recordSyncEnvelope('godown', defaultGodown, false, 'synced');
      }
    }
  );
}

export const seedDatabaseIfEmpty = initializeSystemDefaults;
