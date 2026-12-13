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
import {
  formatFinancialYear,
  INDIAN_STATES,
  todayISO,
  tr,
  translateFirmName,
  translateLocalUserName,
} from '../i18n/translations';
import type { AutoSyncController } from '../hooks/useAutoSync';
import { GoogleGLogo } from './CloudSyncHeaderControl';
import { StaffAccessPanel } from './StaffAccessPanel';
import { SyncQueueTable } from './SyncQueueInspectorModal';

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
  lang,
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
  const [newFirmState] = useState('08');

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

  const translateLocalRole = (role: string) => {
    if (lang === 'en') return role;
    const translated = translateLocalUserName(lang, role);
    if (translated !== role) return translated;
    const r = role.toLowerCase();
    if (r.includes('owner') || r.includes('admin')) return 'मालिक';
    if (r.includes('manager')) return 'प्रबंधक';
    if (r.includes('accountant') || r.includes('munim')) return 'मुनीम';
    if (r.includes('counter') || r.includes('operator')) return 'काउंटर ऑपरेटर';
    if (r.includes('auditor') || r.includes('viewer')) return 'लेखा परीक्षक';
    return role;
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
        tr(
          lang,
          `Pen-Drive Delta exported (${pkg.events.length} events, Checksum ${pkg.checksum}) & auto-wiped ${wiped} queued source events.`,
          `पेन-ड्राइव डेल्टा निर्यात किया गया (${pkg.events.length} प्रविष्टियाँ, सत्यापन कोड ${pkg.checksum}) और ${wiped} लंबित प्रविष्टियाँ स्वतः साफ़ की गईं।`
        )
      );
    } else {
      notify(
        tr(
          lang,
          `Pen-Drive Delta exported (${pkg.events.length} events, CRC ${pkg.checksum}). Plug into destination PC to merge.`,
          `पेन-ड्राइव डेल्टा निर्यात किया गया (${pkg.events.length} प्रविष्टियाँ, सत्यापन कोड ${pkg.checksum})। दूसरे कंप्यूटर में मर्ज करें।`
        )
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
        notify(
          tr(
            lang,
            `Checksum verification FAILED! Expected ${check.expectedChecksum || 'valid delta'}. Merge aborted safely.`,
            `सत्यापन कोड मिलान विफल! मर्ज सुरक्षित रूप से रोक दिया गया।`
          )
        );
        return;
      }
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
        tr(
          lang,
          `Pen-Drive Verified (CRC ${pkg.checksum}): Merged ${applied} new records (${dedupedEvents.length} unique events, ${conflictsResolved} conflicts resolved).`,
          `पेन-ड्राइव सत्यापित (${pkg.checksum}): ${applied} नए रिकॉर्ड मर्ज हुए (${dedupedEvents.length} प्रविष्टियाँ, ${conflictsResolved} टकराव सुलझाए गए)।`
        )
      );
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : tr(lang, 'Invalid Pen-Drive delta file.', 'अमान्य पेन-ड्राइव डेल्टा फ़ाइल।')
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleTakeAutoSnapshotNow = async () => {
    const snap = await saveAutoBackupSnapshot();
    if (!snap) {
      notify(tr(lang, 'Unable to create daily snapshot.', 'दैनिक स्नैपशॉट नहीं बन सका।'));
      return;
    }
    notify(
      tr(
        lang,
        `Saved daily snapshot for ${snap.date} (${snap.recordCounts.invoices} bills, ${snap.recordCounts.parties} parties, ${snap.recordCounts.items} items).`,
        `${snap.date} का दैनिक स्नैपशॉट सहेजा गया (${snap.recordCounts.invoices} बिल, ${snap.recordCounts.parties} पार्टी, ${snap.recordCounts.items} आइटम)।`
      )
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
    notify(
      tr(
        lang,
        `Downloaded daily auto-backup snapshot (${snap.date}).`,
        `दैनिक ऑटो-बैकअप स्नैपशॉट डाउनलोड हुआ (${snap.date})।`
      )
    );
  };

  const handleRestoreAutoSnapshot = async (snapId: string) => {
    try {
      const restoredCount = await restoreAutoBackupSnapshot(snapId);
      notify(
        tr(
          lang,
          `Restored ${restoredCount} records from daily auto-backup snapshot.`,
          `दैनिक ऑटो-बैकअप स्नैपशॉट से ${restoredCount} रिकॉर्ड पुनर्स्थापित किए गए।`
        )
      );
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : tr(lang, 'Failed to restore snapshot.', 'स्नैपशॉट पुनर्स्थापित करने में विफल।')
      );
    }
  };

  // 3. Toggle Auto-Backup on Exit
  const toggleAutoBackupOnExit = async () => {
    const next = !settings.syncConfig.autoBackupOnExit;
    await saveSettings({
      ...settings,
      syncConfig: { ...settings.syncConfig, autoBackupOnExit: next },
    });
    notify(
      tr(
        lang,
        `Auto-Backup Snapshot on Exit ${next ? 'ENABLED' : 'DISABLED'}.`,
        `बाहर निकलते समय ऑटो-बैकअप ${next ? 'सक्रिय' : 'बंद'} किया गया।`
      )
    );
  };

  // 4. Save Firm & Security Settings
  const handleSaveFirmAndSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canManageSettings) {
      notify(
        tr(
          lang,
          'Only Owner / Admin can modify Firm & Security settings.',
          'केवल मालिक ही फर्म और सुरक्षा सेटिंग्स बदल सकते हैं।'
        )
      );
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
    notify(
      tr(
        lang,
        'Firm settings, Counter Prefix, Data Freeze lock & Sync configuration saved.',
        'फर्म सेटिंग्स, काउंटर उपसर्ग, तिथि लॉक और सिंक सेटिंग्स सहेजी गईं।'
      )
    );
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
    notify(
      tr(
        lang,
        `Added company "${firm.firmName}" (${firm.financialYear}). Switch from top bar.`,
        `फर्म "${firm.firmName}" (${formatFinancialYear(lang, firm.financialYear)}) जोड़ी गई। ऊपर से बदलें।`
      )
    );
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
    notify(
      tr(
        lang,
        `Switched active company to ${f.firmName} (${f.financialYear}).`,
        `सक्रिय फर्म बदली गई: ${translateFirmName(lang, f.firmName, f.firmNameHi)} (${formatFinancialYear(lang, f.financialYear)})।`
      )
    );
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
        notify(
          autoSync.lastMessage ||
            tr(lang, 'Live cloud sync completed.', 'लाइव क्लाउड सिंक पूर्ण हुआ।')
        );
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
    notify(
      tr(
        lang,
        `AES-256-GCM encrypted backup exported (${syncEvents.length} event envelopes).`,
        `सुरक्षित एन्क्रिप्टेड बैकअप निर्यात किया गया (${syncEvents.length} रिकॉर्ड)।`
      )
    );
  };

  const handleEncryptedImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const events = await decryptBackupPayload(text, passphrase || 'KhataPanna@2026');
      const { toApplyLocally } = mergeSyncEnvelopes(syncEvents, events);
      const applied = await applyIncomingEnvelopes(toApplyLocally);
      notify(
        tr(
          lang,
          `Decrypted & merged ${applied} records from backup file.`,
          `बैकअप फ़ाइल से ${applied} रिकॉर्ड सफलतापूर्वक पुनर्स्थापित किए गए।`
        )
      );
    } catch (err) {
      notify(
        tr(
          lang,
          `Decryption failed: ${err instanceof Error ? err.message : 'Wrong passphrase or corrupt file'}`,
          `बैकअप खुल नहीं सका: गलत पासवर्ड या क्षतिग्रस्त फ़ाइल।`
        )
      );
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
    notify(
      tr(
        lang,
        'Exported Android Room compatible SQLite .sql dump.',
        'एंड्रॉइड संगत डेटाबेस बैकअप फ़ाइल निर्यात की गई।'
      )
    );
  };

  return (
    <div className="flex flex-col h-full bg-[#F1F5F9] text-slate-900 overflow-auto p-3 space-y-3">
      {/* Status Banner & Consistent Local Event Store Queue */}
      <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
        <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1]">
          <div className="flex items-center gap-3 text-xs flex-wrap">
            <span className="font-bold text-slate-900 flex items-center gap-1.5">
              <Database className="w-4 h-4 text-[#047857]" />
              <span data-testid="local-event-store-summary">
                {tr(
                  lang,
                  `Local Event Store (${syncEvents.length} Total · ${autoSync.queuedItems.length} Pending)`,
                  `स्थानीय डेटा भंडार (${syncEvents.length} कुल · ${autoSync.queuedItems.length} लंबित)`
                )}
              </span>
            </span>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-slate-100 border border-[#CBD5E1]">
              {tr(lang, 'Device:', 'डिवाइस:')} {settings.deviceId}
            </span>
          </div>
          {statusMsg && (
            <span className="px-2.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] text-xs font-semibold">
              {statusMsg}
            </span>
          )}
        </div>
        <div className="p-2.5 bg-slate-50/70" data-testid="local-event-store-queue">
          <SyncQueueTable
            lang={lang}
            queuedItems={autoSync.queuedItems}
            onDeleteItem={autoSync.removeQueuedItem}
            compact
          />
        </div>
      </div>

      {/* MULTI-USER GOOGLE ACCOUNT & LIVE SUPABASE SHOP SYNC */}
      <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-900">
            <Cloud className="w-4 h-4 text-[#047857]" />
            <span>
              {tr(
                lang,
                'Multi-User Shop Account & Live Billing Sync',
                'बहु-उपयोगकर्ता दुकान खाता व लाइव बिलिंग सिंक'
              )}
            </span>
          </div>
          {autoSync.profile ? (
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">{autoSync.profile.name}</span>
              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 border border-[#CBD5E1]">
                {autoSync.profile.email}
              </span>
              {autoSync.membership && (
                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] font-bold">
                  {autoSync.membership.shop_name} ·{' '}
                  {lang === 'hi'
                    ? SHOP_ROLE_LABELS[autoSync.membership.role].hi
                    : SHOP_ROLE_LABELS[autoSync.membership.role].en}{' '}
                  ({autoSync.membership.device_prefix})
                </span>
              )}
              <span className="font-mono text-[11px] text-slate-600">
                {autoSync.pendingCount} {tr(lang, 'queued', 'कतार में')} ·{' '}
                {autoSync.isOnline && autoSync.isSupabaseConfigured
                  ? tr(lang, 'Live Realtime active', 'लाइव रियलटाइम सक्रिय')
                  : tr(lang, 'Offline local mode', 'ऑफ़लाइन स्थानीय मोड')}
              </span>
            </div>
          ) : (
            <p className="text-xs text-slate-600">
              {autoSync.isSupabaseConfigured
                ? tr(
                    lang,
                    'Sign in with your personal Google account to create your Shop as Owner or join a shop with a 6-character invite code for live multi-counter billing sync.',
                    'मालिक के रूप में अपनी दुकान बनाने या 6-अक्षरी आमंत्रण कोड से जुड़ने और लाइव मल्टी-काउंटर बिलिंग सिंक के लिए अपने गूगल खाते से साइन इन करें।'
                  )
                : tr(
                    lang,
                    'Running in 100% offline local database mode. Configure cloud sync keys in the environment to activate Google Sign-In and live multi-device sync.',
                    '100% ऑफ़लाइन स्थानीय डेटाबेस मोड में चल रहा है। गूगल साइन-इन और लाइव मल्टी-डिवाइस सिंक चालू करने के लिए क्लाउड कुंजियाँ सेट करें।'
                  )}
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
                <span>
                  {autoSync.isSigningIn
                    ? tr(lang, 'Connecting...', 'जुड़ रहा है...')
                    : tr(lang, 'Sign in with Google', 'गूगल से साइन इन करें')}
                </span>
              </button>
              <button
                type="button"
                onClick={autoSync.openOnboardingModal}
                className="h-[34px] px-3 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold"
              >
                {tr(lang, 'Create / Join Shop', 'दुकान बनाएँ / जुड़ें')}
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
                <span>{tr(lang, 'Sync Now', 'अभी सिंक करें')}</span>
              </button>
              <button
                type="button"
                onClick={() => void autoSync.signOut()}
                className="h-[34px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                {tr(lang, 'Sign Out', 'साइन आउट')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* STAFF & COUNTER ACCESS (UNLIMITED INVITE CODES + LIVE PERMISSION SWITCHES) */}
      <StaffAccessPanel
        lang={lang}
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
              <span>
                {tr(
                  lang,
                  'Portable Pen-Drive Mode — Delta Merge & Verified Auto-Wipe',
                  'पोर्टेबल पेन-ड्राइव मोड — डेल्टा मर्ज व सुरक्षित ऑटो-वाइप'
                )}
              </span>
            </div>
            {lastPenDriveChecksum && (
              <span className="text-[10px] font-mono bg-amber-50 border border-amber-300 text-amber-800 px-1.5 py-0.5 rounded">
                {tr(lang, 'CRC:', 'कोड:')} {lastPenDriveChecksum}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600">
            {tr(
              lang,
              'Carry accounts between Shop PC, Home Laptop, or CA Office on a USB Pen-Drive with zero internet. Checksum verification guarantees lossless merging.',
              'बिना इंटरनेट के यूएसबी पेन-ड्राइव से दुकान के कंप्यूटर, घर के लैपटॉप या सीए ऑफिस के बीच खाते ले जाएँ। सत्यापन कोड से सुरक्षित मर्ज सुनिश्चित होता है।'
            )}
          </p>
          <div className="space-y-1.5 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={onlyPendingDelta}
                onChange={(e) => setOnlyPendingDelta(e.target.checked)}
                className="w-4 h-4 rounded"
              />
              <span>
                {tr(
                  lang,
                  `Export Only New/Modified Pending Events (${pendingEvents.length} events)`,
                  `केवल नई/संशोधित लंबित प्रविष्टियाँ निर्यात करें (${pendingEvents.length})`
                )}
              </span>
            </label>
            <label className="flex items-center gap-2 text-[#B91C1C] font-medium">
              <input
                type="checkbox"
                checked={autoWipeAfterExport}
                onChange={(e) => setAutoWipeAfterExport(e.target.checked)}
                className="w-4 h-4 rounded"
              />
              <span>
                {tr(
                  lang,
                  'Auto-Wipe Transferred Pending Queue After Verified Export',
                  'सत्यापित निर्यात के बाद लंबित कतार स्वतः साफ़ करें'
                )}
              </span>
            </label>
            <label className="flex items-center gap-2 text-[#047857] font-medium">
              <input
                type="checkbox"
                checked={settings.syncConfig.autoBackupOnExit}
                onChange={toggleAutoBackupOnExit}
                className="w-4 h-4 rounded"
              />
              <span>
                {tr(
                  lang,
                  'Auto-Backup Local Snapshot on Browser Exit',
                  'ब्राउज़र बंद करते समय स्थानीय स्नैपशॉट स्वतः सहेजें'
                )}
              </span>
            </label>
            {lastExitBackupTime && (
              <div className="text-[11px] font-mono text-slate-500 pl-6">
                {tr(lang, 'Last auto-exit snapshot saved:', 'अंतिम ऑटो-बैकअप सहेजा गया:')} {lastExitBackupTime}
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handlePenDriveExport}
              className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Export USB Delta', 'पेन-ड्राइव डेल्टा निर्यात करें')}</span>
            </button>
            <button
              onClick={() => penDriveInputRef.current?.click()}
              className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-emerald-800"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Verify & Merge USB Delta', 'पेन-ड्राइव डेल्टा सत्यापित व मर्ज करें')}</span>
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
              <span>
                {tr(lang, 'User Roles, PIN Lock & Data Freezing', 'उपयोगकर्ता भूमिकाएँ, पिन लॉक व डेटा फ्रीज़')}
              </span>
            </div>
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <input
                type="checkbox"
                checked={settings.requirePinLock}
                onChange={async (e) => {
                  if (!activeUser.canManageSettings) {
                    notify(tr(lang, 'Only Owner can toggle PIN lock.', 'केवल मालिक ही पिन लॉक बदल सकते हैं।'));
                    return;
                  }
                  await saveSettings({ ...settings, requirePinLock: e.target.checked });
                  notify(
                    tr(
                      lang,
                      `PIN Lock ${e.target.checked ? 'Enabled' : 'Disabled'}.`,
                      `पिन लॉक ${e.target.checked ? 'चालू' : 'बंद'} किया गया।`
                    )
                  );
                }}
                className="w-4 h-4 rounded"
              />
              <Lock className="w-3.5 h-3.5" />
              <span>{tr(lang, 'Require PIN on Switch', 'बदलते समय पिन अनिवार्य')}</span>
            </label>
          </div>
          <table className="w-full text-xs border border-[#CBD5E1]">
            <thead>
              <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[30px]">
                <th className="text-left px-2 border-r border-[#CBD5E1]">{tr(lang, 'User / Role', 'उपयोगकर्ता / भूमिका')}</th>
                <th className="text-center px-2 border-r border-[#CBD5E1]">{tr(lang, 'PIN', 'पिन')}</th>
                <th className="text-center px-2 border-r border-[#CBD5E1]">{tr(lang, 'Rights', 'अधिकार')}</th>
                <th className="text-center px-2">{tr(lang, 'Active', 'स्थिति')}</th>
              </tr>
            </thead>
            <tbody>
              {settings.users.map((u) => (
                <tr key={u.id} className="h-[34px] border-b border-[#CBD5E1]">
                  <td className="px-2 border-r border-[#CBD5E1]">
                    <div className="font-semibold">{translateLocalUserName(lang, u.name)}</div>
                    <div className="text-[10px] text-slate-500">{translateLocalRole(u.role)}</div>
                  </td>
                  <td className="px-2 text-center font-mono border-r border-[#CBD5E1]">{u.pin}</td>
                  <td className="px-2 text-center text-[10px] font-mono border-r border-[#CBD5E1]">
                    {[
                      u.canCreate && tr(lang, 'ADD', 'जोड़ें'),
                      u.canEdit && tr(lang, 'EDT', 'बदलें'),
                      u.canDelete && tr(lang, 'DEL', 'हटाएँ'),
                      u.canViewReports && tr(lang, 'RPT', 'रिपोर्ट'),
                      u.canManageSettings && tr(lang, 'ADM', 'प्रबंध'),
                    ]
                      .filter(Boolean)
                      .join('·')}
                  </td>
                  <td className="px-2 text-center">
                    {u.id === activeUser.id ? (
                      <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-bold text-[10px]">
                        {tr(lang, 'ACTIVE', 'सक्रिय')}
                      </span>
                    ) : (
                      <button
                        onClick={() => onSwitchUser(u.id)}
                        className="px-2 py-0.5 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold"
                      >
                        {tr(lang, 'Switch', 'बदलें')}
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
            <span>
              {tr(lang, 'Firm Profile, Data Freeze Lock & Cloud/LAN Sync', 'फर्म विवरण, तिथि लॉक व क्लाउड/लैन सिंक')}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Firm Name', 'फर्म का नाम')}
              </label>
              <input
                type="text"
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'GSTIN', 'जीएसटी नंबर')}
              </label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'UPI ID (Invoice QR)', 'यूपीआई आईडी (बिल क्यूआर)')}
              </label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Opening Cash (₹)', 'प्रारंभिक नकद शेष (₹)')}
              </label>
              <input
                type="number"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div className="col-span-2 bg-amber-50/60 border border-amber-300 rounded p-2">
              <label className="block text-[11px] font-bold text-amber-900 mb-0.5">
                {tr(
                  lang,
                  'Data Freezing Date Lock (Blocks Edit/Delete/Create on or before this date)',
                  'डेटा फ्रीज़ तिथि लॉक (इस तिथि या इससे पहले की प्रविष्टियों में बदलाव रोकता है)'
                )}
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
                    {tr(lang, 'Clear Lock', 'लॉक हटाएँ')}
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Device Bill Prefix (Collision-Free)', 'डिवाइस बिल उपसर्ग (अद्वितीय)')}
              </label>
              <input
                type="text"
                maxLength={6}
                value={deviceVoucherPrefix}
                onChange={(e) => setDeviceVoucherPrefix(e.target.value.toUpperCase())}
                placeholder={tr(lang, 'OWN- / C1- / C2-', 'उदा. का1- / का2-')}
                className="w-full h-[34px] px-2 text-xs font-mono uppercase border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Sync Backend', 'सिंक माध्यम')}
              </label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as SyncConfig['provider'])}
                className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
              >
                <option value="supabase">
                  {tr(lang, 'Live Cloud Realtime (Default)', 'लाइव क्लाउड रियलटाइम (डिफ़ॉल्ट)')}
                </option>
                <option value="pocketbase">
                  {tr(lang, 'Self-Hosted Private Server', 'स्व-होस्टेड निजी सर्वर')}
                </option>
                <option value="lan_peer">
                  {tr(lang, 'Local Wi-Fi LAN Peer (Mobile/PC)', 'स्थानीय वाई-फ़ाई नेटवर्क (मोबाइल/कंप्यूटर)')}
                </option>
                <option value="none">
                  {tr(lang, '100% Offline Only (Local Storage)', '100% केवल ऑफ़लाइन (स्थानीय भंडारण)')}
                </option>
              </select>
            </div>
            {provider !== 'supabase' && provider !== 'none' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    {provider === 'lan_peer'
                      ? tr(lang, 'LAN Peer Address', 'स्थानीय नेटवर्क पता')
                      : tr(lang, 'Server Endpoint Address', 'सर्वर पता')}
                  </label>
                  <input
                    type="text"
                    value={provider === 'lan_peer' ? lanPeerUrl : endpointUrl}
                    onChange={(e) =>
                      provider === 'lan_peer' ? setLanPeerUrl(e.target.value) : setEndpointUrl(e.target.value)
                    }
                    placeholder={provider === 'lan_peer' ? 'http://192.168.1.42:8787' : 'https://...'}
                    className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    {tr(lang, 'API Key / Auth Token (Optional)', 'एपीआई कुंजी / टोकन (वैकल्पिक)')}
                  </label>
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
                <span>
                  {tr(
                    lang,
                    'Continuous Auto-Sync (1.5s write push + 30s background check)',
                    'निरंतर ऑटो-सिंक (तुरंत अपलोड + हर 30 सेकंड जांच)'
                  )}
                </span>
              </label>
              {(provider === 'supabase' || provider === 'pocketbase') && (
                <label className="inline-flex items-center gap-1.5 font-medium text-[#047857] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={realtimeEnabled}
                    onChange={(e) => setRealtimeEnabled(e.target.checked)}
                    className="w-3.5 h-3.5 rounded"
                  />
                  <span>{tr(lang, 'Sub-Second Realtime Push/Pull', 'तत्काल रियलटाइम सिंक')}</span>
                </label>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800"
            >
              {tr(lang, 'Save Settings & Freeze Lock', 'सेटिंग्स व तिथि लॉक सहेजें')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleRunLiveSync}
              className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>{tr(lang, 'Run Live Sync', 'लाइव सिंक चलाएँ')}</span>
            </button>
          </div>
        </form>

        {/* CARD 4: MULTI-COMPANY MANAGER & ENCRYPTED / SQLITE BACKUP */}
        <div className="space-y-3">
          {/* Multi-Company Switcher */}
          <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900 border-b border-[#CBD5E1] pb-1.5">
              <Building2 className="w-4 h-4 text-slate-700" />
              <span>{tr(lang, 'Multi-Company & Financial Year Manager', 'बहु-फर्म व वित्तीय वर्ष प्रबंधक')}</span>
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
                    <div className="font-semibold">{translateFirmName(lang, f.firmName, f.firmNameHi)}</div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {formatFinancialYear(lang, f.financialYear)} · {tr(lang, 'GSTIN:', 'जीएसटी:')} {f.gstin || tr(lang, 'Unregistered', 'अपंजीकृत')}
                    </div>
                  </div>
                  {f.id === settings.activeFirmId ? (
                    <span className="text-[10px] font-bold text-[#047857]">
                      {tr(lang, 'ACTIVE', 'सक्रिय')}
                    </span>
                  ) : (
                    <button
                      onClick={() => handleSwitchFirm(f.id)}
                      className="px-2 py-1 rounded bg-white border border-[#CBD5E1] text-[11px] font-semibold hover:bg-slate-100"
                    >
                      {tr(lang, 'Open Firm', 'फर्म खोलें')}
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form onSubmit={handleAddCompanyFirm} className="grid grid-cols-3 gap-1.5 pt-1">
              <input
                type="text"
                placeholder={tr(lang, 'New Firm Name', 'नई फर्म का नाम')}
                value={newFirmName}
                onChange={(e) => setNewFirmName(e.target.value)}
                className="h-[32px] px-2 text-xs border border-[#CBD5E1] rounded"
              />
              <input
                type="text"
                placeholder={tr(lang, 'FY 2026-27', '2026-27')}
                value={newFirmFy}
                onChange={(e) => setNewFirmFy(e.target.value)}
                className="h-[32px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
              <button
                type="submit"
                className="h-[32px] px-2 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Add Firm', 'फर्म जोड़ें')}</span>
              </button>
            </form>
          </div>

          {/* Encrypted JSON + Android Room SQLite Dump */}
          <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-slate-900 border-b border-[#CBD5E1] pb-1.5">
              <KeyRound className="w-4 h-4 text-slate-700" />
              <span>
                {tr(lang, 'AES-256 Encrypted Backup & Android SQLite Dump', 'एन्क्रिप्टेड बैकअप व एंड्रॉइड डेटाबेस फ़ाइल')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={tr(lang, 'Backup Encryption Passphrase', 'बैकअप एन्क्रिप्शन पासवर्ड')}
                className="flex-1 h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleEncryptedExport}
                className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Encrypted Backup', 'सुरक्षित बैकअप')}</span>
              </button>
              <button
                onClick={() => backupInputRef.current?.click()}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Restore Backup', 'बैकअप पुनर्स्थापित करें')}</span>
              </button>
              <button
                onClick={handleSqliteDump}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5"
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Android SQLite Dump', 'एंड्रॉइड डेटाबेस फ़ाइल')}</span>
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
                <span>{tr(lang, 'Automatic Daily Snapshots (Last 7 Days)', 'स्वचालित दैनिक स्नैपशॉट (पिछले 7 दिन)')}</span>
              </div>
              <button
                type="button"
                onClick={handleTakeAutoSnapshotNow}
                className="h-[26px] px-2.5 rounded bg-[#047857] hover:bg-emerald-800 text-white text-[11px] font-semibold"
              >
                {tr(lang, 'Take Snapshot Now', 'अभी स्नैपशॉट लें')}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {tr(
                lang,
                'Automatically captures a local snapshot whenever you close or switch away from the app (retains latest 7 daily snapshots).',
                'ऐप बंद करते या बदलते समय स्वतः स्थानीय स्नैपशॉट सुरक्षित करता है (नवीनतम 7 दैनिक स्नैपशॉट सुरक्षित रहते हैं)।'
              )}
            </p>
            {autoBackups.length === 0 ? (
              <div className="text-xs text-slate-500 py-2 text-center border border-dashed border-[#CBD5E1] rounded bg-slate-50">
                {tr(
                  lang,
                  'No automatic daily snapshots stored yet. Click "Take Snapshot Now" or close tab to capture today\'s snapshot.',
                  'अभी कोई दैनिक स्नैपशॉट सुरक्षित नहीं है। आज का स्नैपशॉट लेने के लिए "अभी स्नैपशॉट लें" पर क्लिक करें।'
                )}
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
                          ({new Date(snap.createdAt).toLocaleTimeString(lang === 'hi' ? 'hi-IN' : 'en-IN')})
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-600">
                        {snap.recordCounts.invoices} {tr(lang, 'bills', 'बिल')} · {snap.recordCounts.rokad}{' '}
                        {tr(lang, 'rokad', 'रोकड़')} · {snap.recordCounts.parties}{' '}
                        {tr(lang, 'parties', 'पार्टी')} · {snap.recordCounts.items}{' '}
                        {tr(lang, 'items', 'आइटम')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadAutoSnapshot(snap.id)}
                        className="h-[26px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-[11px] font-semibold inline-flex items-center gap-1"
                        title={tr(lang, 'Download Snapshot File', 'स्नैपशॉट फ़ाइल डाउनलोड करें')}
                      >
                        <Download className="w-3 h-3" />
                        <span>{tr(lang, 'Save', 'सहेजें')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRestoreAutoSnapshot(snap.id)}
                        className="h-[26px] px-2 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                        title={tr(lang, 'Restore Snapshot', 'स्नैपशॉट पुनर्स्थापित करें')}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{tr(lang, 'Restore', 'पुनर्स्थापित')}</span>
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
