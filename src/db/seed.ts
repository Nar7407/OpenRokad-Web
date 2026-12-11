import { db, getOrCreateDeviceId, recordSyncEnvelope } from './database';
import { getDefaultPermissionsForRole } from '../engine/rbac';
import type { CompanySettings, Godown, UserRoleProfile } from '../types/models';

const LEGACY_DEMO_FIRM_NAME = 'Shree Ganesh Kirana & Vastra Bhandar';

export function buildDefaultLocalUsers(): UserRoleProfile[] {
  return [
    {
      id: 'usr_owner',
      name: 'Owner (Admin)',
      role: 'Owner',
      shopRole: 'OWNER',
      pin: '1234',
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canViewReports: true,
      canManageSettings: true,
      permissions: getDefaultPermissionsForRole('OWNER'),
    },
    {
      id: 'usr_manager',
      name: 'Manager',
      role: 'Manager',
      shopRole: 'MANAGER',
      pin: '1111',
      canCreate: true,
      canEdit: true,
      canDelete: false,
      canViewReports: false,
      canManageSettings: false,
      permissions: getDefaultPermissionsForRole('MANAGER'),
    },
    {
      id: 'usr_accountant',
      name: 'Accountant',
      role: 'Munim (Accountant)',
      shopRole: 'ACCOUNTANT',
      pin: '2222',
      canCreate: true,
      canEdit: true,
      canDelete: false,
      canViewReports: true,
      canManageSettings: false,
      permissions: getDefaultPermissionsForRole('ACCOUNTANT'),
    },
    {
      id: 'usr_counter',
      name: 'Counter Operator',
      role: 'Counter Operator',
      shopRole: 'COUNTER_OPERATOR',
      pin: '3333',
      canCreate: true,
      canEdit: false,
      canDelete: false,
      canViewReports: false,
      canManageSettings: false,
      permissions: getDefaultPermissionsForRole('COUNTER_OPERATOR'),
    },
  ];
}

/**
 * Initializes essential statutory & system defaults on a clean ₹0.00 ledger.
 * Contains ZERO dummy parties, ZERO mock transactions, and ZERO sample inventory items.
 */
export async function initializeSystemDefaults(): Promise<void> {
  const existingSettings = await db.settings.get('default');
  const legacyDemoParty = await db.parties.get('pty_bharat');

  const hasLegacyDemoData =
    Boolean(legacyDemoParty) ||
    existingSettings?.firmName === LEGACY_DEMO_FIRM_NAME;

  if (existingSettings && !hasLegacyDemoData && existingSettings.firms && existingSettings.users) {
    // Gracefully migrate legacy google_drive provider or 3-role arrays to Supabase + 4 roles
    let dirty = false;
    const nextSettings: CompanySettings = { ...existingSettings };
    if ((nextSettings.syncConfig.provider as string) === 'google_drive') {
      nextSettings.syncConfig = { ...nextSettings.syncConfig, provider: 'supabase' };
      dirty = true;
    }
    if (!nextSettings.users.some((u) => u.shopRole === 'MANAGER' || u.role === 'Manager')) {
      const defaults = buildDefaultLocalUsers();
      const existingById = new Map(nextSettings.users.map((u) => [u.id, u]));
      nextSettings.users = defaults.map((d) => ({
        ...d,
        ...(existingById.get(d.id) ?? {}),
        shopRole: d.shopRole,
        permissions: existingById.get(d.id)?.permissions ?? d.permissions,
      }));
      dirty = true;
    }
    if (!nextSettings.deviceVoucherPrefix) {
      nextSettings.deviceVoucherPrefix = 'OWN-';
      dirty = true;
    }
    if (dirty) {
      await db.settings.put(nextSettings);
    }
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
    deviceVoucherPrefix: '',
    language: 'en',
    notation: 'mahajani',
    freezeDate: '',
    activeUserId: 'usr_owner',
    requirePinLock: false,
    setupCompleted: false,
    users: buildDefaultLocalUsers(),
    deviceId,
    syncConfig: {
      provider: 'supabase',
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
