import React, { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Building2,
  Cloud,
  Database,
  Download,
  HardDrive,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Upload,
  Usb,
} from 'lucide-react';
import type {
  CompanyFirm,
  CompanySettings,
  Language,
  ShopMemberPermissions,
  ShopRole,
  SyncConfig,
  SyncEnvelope,
  UserRoleProfile,
} from '../types/models';
import {
  applyIncomingEnvelopes,
  db,
  generateId,
  markAllEventsSynced,
  restoreAutoBackupSnapshot,
  saveAutoBackupSnapshot,
  saveSettings,
  wipeTransferredPendingEvents,
} from '../db/database';
import {
  buildPenDriveDeltaPackage,
  decryptBackupPayload,
  encryptBackupPayload,
  generateRoomSqliteSqlDump,
  mergeSyncEnvelopes,
  runRemoteSync,
  verifyPenDriveDeltaPackage,
  type PenDriveDeltaPackage,
} from '../engine/syncAdapters';
import { SHOP_ROLE_LABELS } from '../engine/rbac';
import { INDIAN_STATES, todayISO } from '../i18n/translations';
import type { AutoSyncController } from '../hooks/useAutoSync';
import { GoogleGLogo } from './CloudSyncHeaderControl';
import { StaffAccessPanel } from './StaffAccessPanel';

interface SyncSettingsViewProps {
  lang: Language;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  shopRole: ShopRole;
  permissions: ShopMemberPermissions;
  syncEvents: SyncEnvelope[];
  autoSync: AutoSyncController;
  onSwitchUser: (userId: string) => void;
}

export const SyncSettingsView: React.FC<SyncSettingsViewProps> = ({
  settings,
  activeUser,
  shopRole,
  permissions,
  syncEvents,
  autoSync,
  onSwitchUser,
}) => {
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Pen-Drive Portable Sync state
  const [onlyPendingDelta, setOnlyPendingDelta] = useState(true);
  const [autoWipeAfterExport, setAutoWipeAfterExport] = useState(false);
  const [lastPenDriveChecksum, setLastPenDriveChecksum] = useState<string>('');
  const penDriveInputRef = useRef<HTMLInputElement | null>(null);

  // Encrypted Backup state
  const [passphrase, setPassphrase] = useState('KhataPanna@2026');
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  // Sync config form
  const [provider, setProvider] = useState<SyncConfig['provider']>(settings.syncConfig.provider);
  const [endpointUrl, setEndpointUrl] = useState(settings.syncConfig.endpointUrl);
  const [apiKeyOrToken, setApiKeyOrToken] = useState(settings.syncConfig.apiKeyOrToken);
  const [lanPeerUrl, setLanPeerUrl] = useState(settings.syncConfig.lanPeerUrl);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(
    settings.syncConfig.autoSyncEnabled !== false
  );
  const [realtimeEnabled, setRealtimeEnabled] = useState<boolean>(
    settings.syncConfig.realtimeEnabled !== false
  );

  // Firm / Company form
  const [firmName, setFirmName] = useState(settings.firmName);
  const [gstin, setGstin] = useState(settings.gstin);
  const [upiId, setUpiId] = useState(settings.upiId);
  const [openingCash, setOpeningCash] = useState(String(settings.openingCashBalance));
  const [freezeDate, setFreezeDate] = useState(settings.freezeDate);
  const [deviceVoucherPrefix, setDeviceVoucherPrefix] = useState(
    settings.deviceVoucherPrefix || 'OWN-'
  );

  // Add new firm modal inline
  const [newFirmName, setNewFirmName] = useState('');
  const [newFirmFy, setNewFirmFy] = useState('FY 2026-27');
  const [newFirmGstin, setNewFirmGstin] = useState('');
  const [newFirmState, setNewFirmState] = useState('08');

  const pendingEvents = useMemo(
    () => syncEvents.filter((e) => e.sync_status !== 'synced'),
    [syncEvents]
  );

  const autoBackups =
    useLiveQuery(() => db.auto_backups.orderBy('createdAt').reverse().toArray(), []) ?? [];

  const lastExitBackupTime = useMemo(() => {
    try {
      const raw = localStorage.getItem('khatapanna_last_exit_backup_meta');
      return raw || null;
    } catch {
      return null;
    }
  }, []);

  const notify = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 5000);
  };

  // 1. Pen-Drive Delta Export (+ Optional Auto-Wipe)
  const handlePenDriveExport = async () => {
    const pkg = buildPenDriveDeltaPackage(
      settings.deviceId,
      syncEvents,
      onlyPendingDelta,
      autoWipeAfterExport
    );
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `OpenRokad_Delta_${todayISO()}_${pkg.checksum}.rokad-sync.json`;
    a.click();
    URL.revokeObjectURL(url);
    setLastPenDriveChecksum(pkg.checksum);

    if (autoWipeAfterExport && pkg.events.length > 0) {
      const wiped = await wipeTransferredPendingEvents(pkg.events.map((e) => e.id));
      notify(
        `Pen-Drive Delta exported (${pkg.events.length} events, Checksum ${pkg.checksum}) & auto-wiped ${wiped} queued source events.`
      );
    } else {
      notify(
        `Pen-Drive Delta exported (.rokad-sync.json · ${pkg.events.length} events, CRC ${pkg.checksum}). Plug into destination PC to merge.`
      );
    }
  };

  // 2. Pen-Drive Delta Merge Import + Checksum & event_id Deduplication
  const handlePenDriveImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const pkg = JSON.parse(text) as PenDriveDeltaPackage;
      const check = verifyPenDriveDeltaPackage(pkg);
      if (!check.valid) {
        notify(`Checksum verification FAILED! Expected ${check.expectedChecksum || 'valid delta'}. Merge aborted safely.`);
        return;
      }
      // Deduplicate incoming envelopes by event id (keeping highest updated_at)
      const dedupeMap = new Map<string, SyncEnvelope>();
      for (const ev of pkg.events) {
        const prev = dedupeMap.get(ev.id);
        if (!prev || ev.updated_at >= prev.updated_at) {
          dedupeMap.set(ev.id, ev);
        }
      }
      const dedupedEvents = Array.from(dedupeMap.values());
      const { toApplyLocally, conflictsResolved } = mergeSyncEnvelopes(syncEvents, dedupedEvents);
      const applied = await applyIncomingEnvelopes(toApplyLocally);
      notify(
        `Pen-Drive Verified (CRC ${pkg.checksum}): Merged ${applied} new records (${dedupedEvents.length} unique events, ${conflictsResolved} LWW conflicts resolved).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid Pen-Drive delta file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleTakeAutoSnapshotNow = async () => {
    const snap = await saveAutoBackupSnapshot();
    if (!snap) {
      notify('Unable to create daily snapshot.');
      return;
    }
    notify(
      `Saved daily snapshot for ${snap.date} (${snap.recordCounts.invoices} bills, ${snap.recordCounts.parties} parties, ${snap.recordCounts.items} items).`
    );
  };

  const handleDownloadAutoSnapshot = (snapId: string) => {
    const snap = autoBackups.find((s) => s.id === snapId);
    if (!snap) return;
    const blob = new Blob([snap.payloadJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `OpenRokad_AutoBackup_${snap.date}.rokad-sync.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`Downloaded daily auto-backup snapshot (${snap.date}).`);
  };

  const handleRestoreAutoSnapshot = async (snapId: string) => {
    try {
      const restoredCount = await restoreAutoBackupSnapshot(snapId);
      notify(`Restored ${restoredCount} records from daily auto-backup snapshot.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to restore snapshot.');
    }
  };

  // 3. Toggle Auto-Backup on Exit
  const toggleAutoBackupOnExit = async () => {
    const next = !settings.syncConfig.autoBackupOnExit;
    await saveSettings({
      ...settings,
      syncConfig: { ...settings.syncConfig, autoBackupOnExit: next },
    });
    notify(`Auto-Backup Snapshot on Exit ${next ? 'ENABLED' : 'DISABLED'}.`);
  };

  // 4. Save Firm & Security Settings
  const handleSaveFirmAndSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canManageSettings) {
      notify('Only Owner / Admin can modify Firm & Security settings.');
      return;
    }
    const cleanDevPrefix =
      deviceVoucherPrefix
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 6) || 'OWN-';
    const normalizedDevPrefix = cleanDevPrefix.endsWith('-')
      ? cleanDevPrefix
      : `${cleanDevPrefix}-`;
    await saveSettings({
      ...settings,
      firmName: firmName.trim() || settings.firmName,
      gstin: gstin.trim().toUpperCase(),
      upiId: upiId.trim(),
      openingCashBalance: Number(openingCash) || 0,
      freezeDate,
      deviceVoucherPrefix: normalizedDevPrefix,
      syncConfig: {
        ...settings.syncConfig,
        provider,
        endpointUrl: endpointUrl.trim(),
        apiKeyOrToken: apiKeyOrToken.trim(),
        lanPeerUrl: lanPeerUrl.trim(),
        autoSyncEnabled,
        realtimeEnabled,
      },
    });
    setDeviceVoucherPrefix(normalizedDevPrefix);
    notify('Firm settings, Counter Prefix, Data Freeze lock & Sync configuration saved.');
  };

  // 5. Add New Company / Financial Year
  const handleAddCompanyFirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canManageSettings || !newFirmName.trim()) return;
    const st = INDIAN_STATES.find((s) => s.code === newFirmState);
    const firm: CompanyFirm = {
      id: generateId('firm'),
      firmName: newFirmName.trim(),
      firmNameHi: newFirmName.trim(),
      gstin: newFirmGstin.trim().toUpperCase(),
      financialYear: newFirmFy.trim() || 'FY 2026-27',
      stateCode: newFirmState,
      stateName: st?.name ?? 'Rajasthan',
    };
    await saveSettings({
      ...settings,
      firms: [...settings.firms, firm],
    });
    setNewFirmName('');
    setNewFirmGstin('');
    notify(`Added company "${firm.firmName}" (${firm.financialYear}). Switch from top bar.`);
  };

  const handleSwitchFirm = async (firmId: string) => {
    const f = settings.firms.find((x) => x.id === firmId);
    if (!f) return;
    await saveSettings({
      ...settings,
      activeFirmId: f.id,
      firmName: f.firmName,
      firmNameHi: f.firmNameHi,
      gstin: f.gstin,
      financialYear: f.financialYear,
      stateCode: f.stateCode,
      stateName: f.stateName,
    });
    setFirmName(f.firmName);
    setGstin(f.gstin);
    notify(`Switched active company to ${f.firmName} (${f.financialYear}).`);
  };

  // 6. Cloud / Supabase / LAN Sync
  const handleRunLiveSync = async () => {
    setBusy(true);
    try {
      const cfg: SyncConfig = {
        ...settings.syncConfig,
        provider,
        endpointUrl: endpointUrl.trim(),
        apiKeyOrToken: apiKeyOrToken.trim(),
        lanPeerUrl: lanPeerUrl.trim(),
        autoSyncEnabled,
        realtimeEnabled,
      };
      if (provider === 'supabase' && autoSync.isSupabaseConfigured) {
        await saveSettings({ ...settings, syncConfig: cfg });
        if (!autoSync.profile) {
          await autoSync.signIn();
        } else {
          await autoSync.syncNow();
        }
        notify(autoSync.lastMessage || 'Supabase live sync completed.');
        return;
      }
      const res = await runRemoteSync(cfg, syncEvents, autoSync.profile?.google_sub);
      if (res.ok) {
        if (res.pulledEvents.length > 0) {
          const { toApplyLocally } = mergeSyncEnvelopes(syncEvents, res.pulledEvents);
          await applyIncomingEnvelopes(toApplyLocally);
        }
        await markAllEventsSynced();
        await saveSettings({
          ...settings,
          syncConfig: { ...cfg, lastSyncedAt: Date.now() },
        });
      }
      notify(res.message);
    } finally {
      setBusy(false);
    }
  };

  // 7. Encrypted JSON & SQLite Export
  const handleEncryptedExport = async () => {
    const enc = await encryptBackupPayload(syncEvents, passphrase || 'KhataPanna@2026');
    const blob = new Blob([enc], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KhataPanna_Encrypted_${todayISO()}.kpenc.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`AES-256-GCM encrypted backup exported (${syncEvents.length} event envelopes).`);
  };

  const handleEncryptedImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const events = await decryptBackupPayload(text, passphrase || 'KhataPanna@2026');
      const { toApplyLocally } = mergeSyncEnvelopes(syncEvents, events);
      const applied = await applyIncomingEnvelopes(toApplyLocally);
      notify(`Decrypted & merged ${applied} records from backup file.`);
    } catch (err) {
      notify(`Decryption failed: ${err instanceof Error ? err.message : 'Wrong passphrase or corrupt file'}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleSqliteDump = () => {
    const sql = generateRoomSqliteSqlDump(syncEvents);
    const blob = new Blob([sql], { type: 'application/sql' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KhataPanna_AndroidRoom_${todayISO()}.sql`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Exported Android Room compatible SQLite .sql dump.');
  };

  return (
    <div className="flex flex-col h-full bg-[#F1F5F9] text-slate-900 overflow-auto p-3 space-y-3">
      {/* Status Banner */}
      <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-bold text-slate-900 flex items-center gap-1.5">
            <Database className="w-4 h-4 text-[#047857]" />
            <span>IndexedDB Event Store ({syncEvents.length} Total · {pendingEvents.length} Pending)</span>
          </span>
          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 border border-[#CBD5E1]">
            Device: {settings.deviceId}
          </span>
        </div>
        {statusMsg && (
          <span className="px-2.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] text-xs font-semibold">
            {statusMsg}
          </span>
        )}
      </div>

      {/* MULTI-USER GOOGLE ACCOUNT & LIVE SUPABASE SHOP SYNC */}
      <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-900">
            <Cloud className="w-4 h-4 text-[#047857]" />
            <span>Multi-User Shop Account &amp; Live Billing Sync (Personal @gmail.com)</span>
          </div>
          {autoSync.profile ? (
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">{autoSync.profile.name}</span>
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 border border-[#CBD5E1]">
                {autoSync.profile.email}
              </span>
              {autoSync.membership && (
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] font-bold">
                  {autoSync.membership.shop_name} · {SHOP_ROLE_LABELS[autoSync.membership.role].en} ({autoSync.membership.device_prefix})
                </span>
              )}
              <span className="font-mono text-[11px] text-slate-600">
                {autoSync.pendingCount} queued ·{' '}
                {autoSync.isOnline && autoSync.isSupabaseConfigured
                  ? 'Live Realtime active'
                  : 'Offline Dexie.js mode'}
              </span>
            </div>
          ) : (
            <p className="text-xs text-slate-600">
              {autoSync.isSupabaseConfigured
                ? 'Sign in with your personal @gmail.com to create your Shop as Owner or join a shop with a 6-character invite code for live multi-counter billing sync.'
                : 'Running in 100% offline local Dexie.js mode. Add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY in your environment to activate Google Sign-In and live multi-device sync.'}
            </p>
          )}
          {autoSync.authError && (
            <div className="text-[11px] text-[#B91C1C] font-medium">{autoSync.authError}</div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!autoSync.profile ? (
            <>
              <button
                type="button"
                onClick={() => void autoSync.signIn()}
                disabled={autoSync.isSigningIn || (!autoSync.isOnline && autoSync.isSupabaseConfigured)}
                className="h-[34px] px-3.5 rounded bg-white hover:bg-slate-50 border border-[#CBD5E1] text-slate-900 text-xs font-semibold inline-flex items-center gap-2 shadow-xs disabled:opacity-60"
              >
                <GoogleGLogo className="w-4 h-4" />
                <span>{autoSync.isSigningIn ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
              <button
                type="button"
                onClick={autoSync.openOnboardingModal}
                className="h-[34px] px-3 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold"
              >
                Create / Join Shop
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={!autoSync.isOnline || autoSync.syncState === 'syncing'}
                onClick={() => void autoSync.syncNow()}
                className="h-[34px] px-3 rounded bg-[#047857] hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${autoSync.syncState === 'syncing' ? 'animate-spin' : ''}`}
                />
                <span>Sync Now</span>
              </button>
              <button
                type="button"
                onClick={() => void autoSync.signOut()}
                className="h-[34px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                Sign Out
              </button>
            </>
          )}
        </div>
      </div>

      {/* STAFF & COUNTER ACCESS (UNLIMITED INVITE CODES + LIVE PERMISSION SWITCHES) */}
      <StaffAccessPanel
        settings={settings}
        shopRole={shopRole}
        permissions={permissions}
        autoSync={autoSync}
        onNotify={notify}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* CARD 1: PORTABLE PEN-DRIVE DELTA MERGE & AUTO-WIPE */}
        <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-3">
          <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900">
              <Usb className="w-4 h-4 text-amber-600" />
              <span>Portable Pen-Drive Mode — Delta Merge & Verified Auto-Wipe</span>
            </div>
            {lastPenDriveChecksum && (
              <span className="text-[10px] font-mono bg-amber-50 border border-amber-300 text-amber-800 px-1.5 py-0.5 rounded">
                CRC: {lastPenDriveChecksum}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600">
            Carry accounts between Shop PC, Home Laptop, or CA Office on a USB Pen-Drive with zero internet. Checksum verification guarantees lossless LWW merging.
          </p>
          <div className="space-y-1.5 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={onlyPendingDelta}
                onChange={(e) => setOnlyPendingDelta(e.target.checked)}
                className="w-4 h-4 rounded"
              />
              <span>Export Only New/Modified Pending Events ({pendingEvents.length} events)</span>
            </label>
            <label className="flex items-center gap-2 text-[#B91C1C] font-medium">
              <input
                type="checkbox"
                checked={autoWipeAfterExport}
                onChange={(e) => setAutoWipeAfterExport(e.target.checked)}
                className="w-4 h-4 rounded"
              />
              <span>Auto-Wipe Transferred Pending Queue After Verified Export</span>
            </label>
            <label className="flex items-center gap-2 text-[#047857] font-medium">
              <input
                type="checkbox"
                checked={settings.syncConfig.autoBackupOnExit}
                onChange={toggleAutoBackupOnExit}
                className="w-4 h-4 rounded"
              />
              <span>Auto-Backup Local Snapshot on Browser Exit</span>
            </label>
            {lastExitBackupTime && (
              <div className="text-[11px] font-mono text-slate-500 pl-6">
                Last auto-exit snapshot saved: {lastExitBackupTime}
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handlePenDriveExport}
              className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export USB Delta (.rokad-sync.json)</span>
            </button>
            <button
              onClick={() => penDriveInputRef.current?.click()}
              className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-emerald-800"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Verify & Merge USB Delta</span>
            </button>
            <input
              ref={penDriveInputRef}
              type="file"
              accept=".json,.rokad-sync.json,.kpdelta.json"
              onChange={handlePenDriveImport}
              className="hidden"
            />
          </div>
        </div>

        {/* CARD 2: GRANULAR USER ROLES, PIN LOCK & DATA FREEZING */}
        <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-3">
          <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900">
              <Shield className="w-4 h-4 text-[#0F172A]" />
              <span>User Roles, PIN Lock & Data Freezing</span>
            </div>
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <input
                type="checkbox"
                checked={settings.requirePinLock}
                onChange={async (e) => {
                  if (!activeUser.canManageSettings) {
                    notify('Only Owner can toggle PIN lock.');
                    return;
                  }
                  await saveSettings({ ...settings, requirePinLock: e.target.checked });
                  notify(`PIN Lock ${e.target.checked ? 'Enabled' : 'Disabled'}.`);
                }}
                className="w-4 h-4 rounded"
              />
              <Lock className="w-3.5 h-3.5" />
              <span>Require PIN on Switch</span>
            </label>
          </div>
          <table className="w-full text-xs border border-[#CBD5E1]">
            <thead>
              <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[30px]">
                <th className="text-left px-2 border-r border-[#CBD5E1]">User / Role</th>
                <th className="text-center px-2 border-r border-[#CBD5E1]">PIN</th>
                <th className="text-center px-2 border-r border-[#CBD5E1]">Rights</th>
                <th className="text-center px-2">Active</th>
              </tr>
            </thead>
            <tbody>
              {settings.users.map((u) => (
                <tr key={u.id} className="h-[34px] border-b border-[#CBD5E1]">
                  <td className="px-2 border-r border-[#CBD5E1]">
                    <div className="font-semibold">{u.name}</div>
                    <div className="text-[10px] text-slate-500">{u.role}</div>
                  </td>
                  <td className="px-2 text-center font-mono border-r border-[#CBD5E1]">{u.pin}</td>
                  <td className="px-2 text-center text-[10px] font-mono border-r border-[#CBD5E1]">
                    {[
                      u.canCreate && 'ADD',
                      u.canEdit && 'EDT',
                      u.canDelete && 'DEL',
                      u.canViewReports && 'RPT',
                      u.canManageSettings && 'ADM',
                    ]
                      .filter(Boolean)
                      .join('·')}
                  </td>
                  <td className="px-2 text-center">
                    {u.id === activeUser.id ? (
                      <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-bold text-[10px]">
                        ACTIVE
                      </span>
                    ) : (
                      <button
                        onClick={() => onSwitchUser(u.id)}
                        className="px-2 py-0.5 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold"
                      >
                        Switch
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* CARD 3: FIRM PROFILE, DATA FREEZE DATE & CLOUD/LAN SYNC */}
        <form onSubmit={handleSaveFirmAndSecurity} className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900 border-b border-[#CBD5E1] pb-2">
            <Cloud className="w-4 h-4 text-slate-700" />
            <span>Firm Profile, Data Freeze Lock & Cloud/LAN Sync</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Firm Name</label>
              <input
                type="text"
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">GSTIN</label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">UPI ID (Invoice QR)</label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Opening Cash (₹)</label>
              <input
                type="number"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div className="col-span-2 bg-amber-50/60 border border-amber-300 rounded p-2">
              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">
                Data Freezing Date Lock (Blocks Edit/Delete/Create on or before this date)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={freezeDate}
                  onChange={(e) => setFreezeDate(e.target.value)}
                  className="h-[32px] px-2 text-xs font-mono border border-amber-400 rounded bg-white"
                />
                {freezeDate && (
                  <button
                    type="button"
                    onClick={() => setFreezeDate('')}
                    className="text-xs text-[#B91C1C] font-semibold underline"
                  >
                    Clear Lock
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                Device Bill Prefix (Collision-Free)
              </label>
              <input
                type="text"
                maxLength={6}
                value={deviceVoucherPrefix}
                onChange={(e) => setDeviceVoucherPrefix(e.target.value.toUpperCase())}
                placeholder="OWN- / C1- / C2- / ACC-"
                className="w-full h-[34px] px-2 text-xs font-mono uppercase border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Sync Backend</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as SyncConfig['provider'])}
                className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
              >
                <option value="supabase">Supabase Realtime (Default — Env Configured)</option>
                <option value="pocketbase">Self-Hosted PocketBase (HTTP + SSE)</option>
                <option value="lan_peer">Local Wi-Fi LAN Peer (Android/PC)</option>
                <option value="none">100% Offline Only (Dexie.js)</option>
              </select>
            </div>
            {provider !== 'supabase' && provider !== 'none' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    {provider === 'lan_peer' ? 'LAN Peer URL' : 'Server Endpoint URL'}
                  </label>
                  <input
                    type="text"
                    value={provider === 'lan_peer' ? lanPeerUrl : endpointUrl}
                    onChange={(e) =>
                      provider === 'lan_peer' ? setLanPeerUrl(e.target.value) : setEndpointUrl(e.target.value)
                    }
                    placeholder={provider === 'lan_peer' ? 'http://192.168.1.42:8787' : 'https://pb.yourshop.in'}
                    className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">API Key / Auth Token (Optional)</label>
                  <input
                    type="password"
                    value={apiKeyOrToken}
                    onChange={(e) => setApiKeyOrToken(e.target.value)}
                    className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
              </>
            )}
            <div className="col-span-2 flex flex-wrap items-center gap-4 pt-0.5 text-xs">
              <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                  className="w-3.5 h-3.5 rounded"
                />
                <span>Continuous Auto-Sync (1.5s write push + 30s background poll)</span>
              </label>
              {(provider === 'supabase' || provider === 'pocketbase') && (
                <label className="inline-flex items-center gap-1.5 font-medium text-[#047857] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={realtimeEnabled}
                    onChange={(e) => setRealtimeEnabled(e.target.checked)}
                    className="w-3.5 h-3.5 rounded"
                  />
                  <span>Sub-Second Realtime Push/Pull</span>
                </label>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800"
            >
              Save Settings & Freeze Lock
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleRunLiveSync}
              className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Run Live Sync</span>
            </button>
          </div>
        </form>

        {/* CARD 4: MULTI-COMPANY MANAGER & ENCRYPTED / SQLITE BACKUP */}
        <div className="space-y-3">
          {/* Multi-Company Switcher */}
          <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900 border-b border-[#CBD5E1] pb-1.5">
              <Building2 className="w-4 h-4 text-slate-700" />
              <span>Multi-Company & Financial Year Manager</span>
            </div>
            <div className="space-y-1">
              {settings.firms.map((f) => (
                <div
                  key={f.id}
                  className={`flex items-center justify-between px-2.5 py-1.5 rounded border text-xs ${
                    f.id === settings.activeFirmId
                      ? 'bg-[#ECFDF5] border-emerald-300'
                      : 'bg-slate-50 border-[#CBD5E1]'
                  }`}
                >
                  <div>
                    <div className="font-semibold">{f.firmName}</div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {f.financialYear} · GSTIN: {f.gstin || 'Unregistered'}
                    </div>
                  </div>
                  {f.id === settings.activeFirmId ? (
                    <span className="text-[10px] font-bold text-[#047857]">ACTIVE</span>
                  ) : (
                    <button
                      onClick={() => handleSwitchFirm(f.id)}
                      className="px-2 py-1 rounded bg-white border border-[#CBD5E1] text-[11px] font-semibold hover:bg-slate-100"
                    >
                      Open Firm
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form onSubmit={handleAddCompanyFirm} className="grid grid-cols-3 gap-1.5 pt-1">
              <input
                type="text"
                placeholder="New Firm Name"
                value={newFirmName}
                onChange={(e) => setNewFirmName(e.target.value)}
                className="h-[32px] px-2 text-xs border border-[#CBD5E1] rounded"
              />
              <input
                type="text"
                placeholder="FY 2026-27"
                value={newFirmFy}
                onChange={(e) => setNewFirmFy(e.target.value)}
                className="h-[32px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
              <button
                type="submit"
                className="h-[32px] px-2 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Firm</span>
              </button>
            </form>
          </div>

          {/* Encrypted JSON + Android Room SQLite Dump */}
          <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900 border-b border-[#CBD5E1] pb-1.5">
              <KeyRound className="w-4 h-4 text-slate-700" />
              <span>AES-256 Encrypted Backup & Android Room SQLite Dump</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Backup Encryption Passphrase"
                className="flex-1 h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleEncryptedExport}
                className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Encrypted JSON</span>
              </button>
              <button
                onClick={() => backupInputRef.current?.click()}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Restore Backup</span>
              </button>
              <button
                onClick={handleSqliteDump}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5"
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>Android SQLite .sql</span>
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json"
                onChange={handleEncryptedImport}
                className="hidden"
              />
            </div>
          </div>

          {/* Automatic Daily Snapshots (Last 7 Days) */}
          <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
            <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900">
                <History className="w-4 h-4 text-[#047857]" />
                <span>Automatic Daily Snapshots (Last 7 Days)</span>
              </div>
              <button
                type="button"
                onClick={handleTakeAutoSnapshotNow}
                className="h-[26px] px-2.5 rounded bg-[#047857] hover:bg-emerald-800 text-white text-[11px] font-semibold"
              >
                Take Snapshot Now
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Automatically captures a local Dexie snapshot whenever you close or switch away from the app (retains latest 7 daily snapshots).
            </p>
            {autoBackups.length === 0 ? (
              <div className="text-xs text-slate-500 py-2 text-center border border-dashed border-[#CBD5E1] rounded bg-slate-50">
                No automatic daily snapshots stored yet. Click &ldquo;Take Snapshot Now&rdquo; or close tab to capture today&apos;s snapshot.
              </div>
            ) : (
              <div className="space-y-1 max-h-[180px] overflow-auto">
                {autoBackups.map((snap) => (
                  <div
                    key={snap.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[#CBD5E1] bg-slate-50 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-900">
                        {snap.date}{' '}
                        <span className="font-normal text-[10px] text-slate-500">
                          ({new Date(snap.createdAt).toLocaleTimeString()})
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-600">
                        {snap.recordCounts.invoices} bills · {snap.recordCounts.rokad} rokad · {snap.recordCounts.parties} parties · {snap.recordCounts.items} items
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadAutoSnapshot(snap.id)}
                        className="h-[26px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-[11px] font-semibold inline-flex items-center gap-1"
                        title="Download Snapshot JSON"
                      >
                        <Download className="w-3 h-3" />
                        <span>JSON</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRestoreAutoSnapshot(snap.id)}
                        className="h-[26px] px-2 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                        title="Restore Snapshot"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Restore</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
