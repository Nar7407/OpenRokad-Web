/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  BookOpen,
  Columns2,
  Database,
  FilePlus2,
  Languages,
  Lock,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  ReceiptIndianRupee,
  Search,
  ShieldCheck,
  ShoppingCart,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { db, saveAutoBackupSnapshot, saveSettings } from './db/database';
import { initializeSystemDefaults } from './db/seed';
import {
  buildAllJournals,
  computeAllPartyBalances,
  computeRokadCashForDate,
  computeTrialBalance,
} from './engine/accounting';
import { runSmartMistakeFinder } from './engine/erpEngines';
import {
  formatFinancialYear,
  formatINR,
  t,
  todayISO,
  tr,
  translateFirmName,
  translateLocalUserName,
  translateRoleName,
} from './i18n/translations';
import type { AccountingNotation, Invoice, Language, UserRoleProfile } from './types/models';
import { CompanySetupModal } from './components/CompanySetupModal';
import { RokadPannaView } from './components/RokadPannaView';
import { FastBillingView } from './components/FastBillingView';
import { PartiesFardiView } from './components/PartiesFardiView';
import { InventoryView } from './components/InventoryView';
import { ReportsView } from './components/ReportsView';
import { ErpToolsView } from './components/ErpToolsView';
import { SyncSettingsView } from './components/SyncSettingsView';
import { BahiPrintModal, type BahiPrintFormat } from './components/BahiPrintModal';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { DataHealthDrawer } from './components/DataHealthDrawer';
import { QuickPartyModal } from './components/InlineMasterModals';
import { InvoicePrintModal } from './components/InvoicePrintModal';
import { CloudSyncHeaderControl } from './components/CloudSyncHeaderControl';
import { ShopOnboardingModal } from './components/ShopOnboardingModal';
import { SignedOutWelcomeModal } from './components/SignedOutWelcomeModal';
import { useAutoSync } from './hooks/useAutoSync';
import {
  canAccessModule,
  getDeviceVoucherPrefix,
  resolveEffectiveAccess,
  SHOP_ROLE_LABELS,
} from './engine/rbac';

type ModuleId =
  | 'rokad'
  | 'sale'
  | 'purchase'
  | 'parties'
  | 'inventory'
  | 'reports'
  | 'tools'
  | 'sync';

interface NavDef {
  id: ModuleId;
  labelEn: string;
  labelHi: string;
  shortcut?: string;
  icon: React.ReactNode;
}

const NAV_ITEMS: NavDef[] = [
  { id: 'rokad', labelEn: 'Rokad Panna', labelHi: 'रोकड़ पन्ना', shortcut: 'F4', icon: <BookOpen className="w-4 h-4 shrink-0" /> },
  { id: 'sale', labelEn: 'Sales Billing', labelHi: 'बिक्री बिल', shortcut: 'F2', icon: <ReceiptIndianRupee className="w-4 h-4 shrink-0" /> },
  { id: 'purchase', labelEn: 'Purchase Bill', labelHi: 'खरीद बिल', shortcut: 'F3', icon: <ShoppingCart className="w-4 h-4 shrink-0" /> },
  { id: 'parties', labelEn: 'Parties & Takada', labelHi: 'पार्टी व तकादा', shortcut: 'F5', icon: <Users className="w-4 h-4 shrink-0" /> },
  { id: 'inventory', labelEn: 'Stock & Godown', labelHi: 'स्टॉक व गोदाम', icon: <Package className="w-4 h-4 shrink-0" /> },
  { id: 'reports', labelEn: 'GST & Final A/c', labelHi: 'जीएसटी व फाइनल खाते', icon: <BarChart3 className="w-4 h-4 shrink-0" /> },
  { id: 'tools', labelEn: 'Payroll & Tools', labelHi: 'वेतन व टूल्स', icon: <Wrench className="w-4 h-4 shrink-0" /> },
  { id: 'sync', labelEn: 'Sync & Pen-Drive', labelHi: 'सिंक व पेन-ड्राइव', icon: <Database className="w-4 h-4 shrink-0" /> },
];

export default function App() {
  const [dbReady, setDbReady] = useState(false);

  // MDI Tabbed Workspace & Split Pane state
  const [openTabs, setOpenTabs] = useState<ModuleId[]>(['rokad', 'sale']);
  const [activeTab, setActiveTab] = useState<ModuleId>('rokad');
  const [splitPane, setSplitPane] = useState(false);
  const [rightPaneTab, setRightPaneTab] = useState<ModuleId>('sale');

  // Collapsible Left Rail (200px expanded, 52px collapsed) + Mobile drawer
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // PIN Switch Dialog & Global Power Overlays
  const [pinTargetUser, setPinTargetUser] = useState<UserRoleProfile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showHealthDrawer, setShowHealthDrawer] = useState(false);
  const [showGlobalQuickParty, setShowGlobalQuickParty] = useState(false);
  const [bahiPrintConfig, setBahiPrintConfig] = useState<{
    format: BahiPrintFormat;
    date: string;
  } | null>(null);
  const [palettePrintInvoice, setPalettePrintInvoice] = useState<Invoice | null>(null);
  const [rokadSubTabOverride, setRokadSubTabOverride] = useState<
    'rokad' | 'holayti' | 'uchanti' | 'month_daybook' | undefined
  >(undefined);

  useEffect(() => {
    initializeSystemDefaults()
      .then(() => setDbReady(true))
      .catch((err) => {
        console.error('Failed to initialize offline DB:', err);
        setDbReady(true);
      });
  }, []);

  // Reactive IndexedDB Queries
  const settings = useLiveQuery(() => db.settings.get('default'), [dbReady]);
  const parties = useLiveQuery(() => db.parties.toArray(), [dbReady]) ?? [];
  const items = useLiveQuery(() => db.items.toArray(), [dbReady]) ?? [];
  const godowns = useLiveQuery(() => db.godowns.toArray(), [dbReady]) ?? [];
  const invoices = useLiveQuery(() => db.invoices.toArray(), [dbReady]) ?? [];
  const rokadEntries = useLiveQuery(() => db.rokad_entries.toArray(), [dbReady]) ?? [];
  const holaytiEntries = useLiveQuery(() => db.holayti_entries.toArray(), [dbReady]) ?? [];
  const uchantiEntries = useLiveQuery(() => db.uchanti_entries.toArray(), [dbReady]) ?? [];
  const stockTransfers = useLiveQuery(() => db.stock_transfers.toArray(), [dbReady]) ?? [];
  const bomRecipes = useLiveQuery(() => db.bom_recipes.toArray(), [dbReady]) ?? [];
  const productionRuns = useLiveQuery(() => db.production_runs.toArray(), [dbReady]) ?? [];
  const employees = useLiveQuery(() => db.employees.toArray(), [dbReady]) ?? [];
  const salarySlips = useLiveQuery(() => db.salary_slips.toArray(), [dbReady]) ?? [];
  const tdsEntries = useLiveQuery(() => db.tds_entries.toArray(), [dbReady]) ?? [];
  const reminders = useLiveQuery(() => db.reminders.toArray(), [dbReady]) ?? [];
  const syncEvents = useLiveQuery(() => db.sync_events.toArray(), [dbReady]) ?? [];

  const lang: Language = settings?.language ?? 'en';
  const notation: AccountingNotation = settings?.notation ?? 'mahajani';

  const localActiveUser: UserRoleProfile = useMemo(() => {
    if (!settings?.users?.length) {
      return {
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
      };
    }
    return settings.users.find((u) => u.id === settings.activeUserId) ?? settings.users[0];
  }, [settings]);

  // Unified Silent Double-Entry Background Journals
  const journals = useMemo(() => {
    if (!settings) return [];
    return buildAllJournals(settings, parties, invoices, rokadEntries);
  }, [settings, parties, invoices, rokadEntries]);

  const partyBalances = useMemo(
    () => computeAllPartyBalances(parties, journals),
    [parties, journals]
  );

  const trialBalance = useMemo(() => computeTrialBalance(journals), [journals]);

  // Live Cash-in-Hand Ticker (always up to date for today)
  const liveCashInHand = useMemo(() => {
    if (!settings) return 0;
    return computeRokadCashForDate(
      todayISO(),
      settings.openingCashBalance,
      rokadEntries,
      invoices
    ).closingForDay;
  }, [settings, rokadEntries, invoices]);

  const autoSync = useAutoSync(settings);

  const effectiveAccess = useMemo(
    () => resolveEffectiveAccess(autoSync.membership, localActiveUser, autoSync.profile?.email),
    [autoSync.membership, localActiveUser, autoSync.profile?.email]
  );

  const activeUser = effectiveAccess.effectiveUser;
  const shopRole = effectiveAccess.shopRole;
  const permissions = effectiveAccess.permissions;
  const deviceVoucherPrefix = useMemo(() => {
    const savedPrefix = settings?.deviceVoucherPrefix?.trim().toUpperCase() || '';
    const explicitPrefix =
      autoSync.membership?.device_prefix ||
      (savedPrefix && !(shopRole !== 'OWNER' && savedPrefix === 'OWN-') ? savedPrefix : undefined);
    return getDeviceVoucherPrefix(shopRole, settings?.deviceId || 'PC-01', explicitPrefix);
  }, [shopRole, settings?.deviceId, autoSync.membership?.device_prefix, settings?.deviceVoucherPrefix]);

  // Live Audit & Smart Mistake Finder diagnostics for Health Drawer badge
  const diagnosticIssues = useMemo(() => {
    if (!settings) return [];
    const openUchanti = uchantiEntries.filter((u) => !u.is_deleted && u.status === 'open');
    return runSmartMistakeFinder(
      settings,
      parties,
      items,
      invoices,
      rokadEntries,
      partyBalances,
      trialBalance.isBalanced,
      {
        closingCashToday: liveCashInHand,
        openUchantiCount: openUchanti.length,
        openUchantiTotal: openUchanti.reduce((s, u) => s + u.amountGiven, 0),
        lang,
      }
    );
  }, [
    settings,
    parties,
    items,
    invoices,
    rokadEntries,
    uchantiEntries,
    partyBalances,
    trialBalance.isBalanced,
    liveCashInHand,
    lang,
  ]);

  const openAndFocusTab = (id: ModuleId) => {
    setOpenTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveTab(id);
    setMobileMenuOpen(false);
  };

  const closeTab = (id: ModuleId, e: React.MouseEvent) => {
    e.stopPropagation();
    if (openTabs.length <= 1) return;
    const next = openTabs.filter((t) => t !== id);
    setOpenTabs(next);
    if (activeTab === id) {
      setActiveTab(next[next.length - 1]);
    }
    if (rightPaneTab === id) {
      setRightPaneTab(next[0]);
    }
  };

  // Global Shop-Counter Keyboard Shortcuts (F2 Sale, F3 Purchase, F4 Rokad, F5 Parties, Ctrl+K Palette, Alt+C Naya Khata, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'c' && !e.defaultPrevented) {
        e.preventDefault();
        setShowGlobalQuickParty(true);
        return;
      }
      if (e.key === 'Escape') {
        if (showCommandPalette) setShowCommandPalette(false);
        else if (showHealthDrawer) setShowHealthDrawer(false);
        else if (bahiPrintConfig) setBahiPrintConfig(null);
        else if (palettePrintInvoice) setPalettePrintInvoice(null);
        else if (showGlobalQuickParty) setShowGlobalQuickParty(false);
        else if (pinTargetUser) setPinTargetUser(null);
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        openAndFocusTab('sale');
      } else if (e.key === 'F3') {
        e.preventDefault();
        openAndFocusTab('purchase');
      } else if (e.key === 'F4') {
        e.preventDefault();
        openAndFocusTab('rokad');
      } else if (e.key === 'F5') {
        e.preventDefault();
        openAndFocusTab('parties');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showCommandPalette,
    showHealthDrawer,
    bahiPrintConfig,
    palettePrintInvoice,
    showGlobalQuickParty,
    pinTargetUser,
  ]);

  // Auto-Backup on Tab Hide / Exit (writes rolling 7-day Dexie snapshot + localStorage fallback)
  useEffect(() => {
    if (settings?.syncConfig?.autoBackupOnExit === false) return;
    const writeExitMeta = () => {
      try {
        localStorage.setItem(
          'khatapanna_last_exit_backup',
          JSON.stringify({ exportedAt: Date.now(), count: syncEvents.length, events: syncEvents })
        );
        localStorage.setItem('khatapanna_last_exit_backup_meta', new Date().toLocaleString());
      } catch {
        // Ignore storage quota issues on unload
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        writeExitMeta();
        void saveAutoBackupSnapshot().catch(() => {});
      }
    };
    const handleUnload = () => {
      writeExitMeta();
      void saveAutoBackupSnapshot().catch(() => {});
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [settings?.syncConfig?.autoBackupOnExit, syncEvents]);

  const toggleLanguage = async () => {
    if (!settings) return;
    await saveSettings({ ...settings, language: lang === 'en' ? 'hi' : 'en' });
  };

  const toggleNotation = async () => {
    if (!settings) return;
    await saveSettings({
      ...settings,
      notation: notation === 'mahajani' ? 'western' : 'mahajani',
    });
  };

  const handleRequestSwitchUser = async (userId: string) => {
    if (!settings) return;
    const target = settings.users.find((u) => u.id === userId);
    if (!target || target.id === activeUser.id) return;
    if (settings.requirePinLock) {
      setPinTargetUser(target);
      setPinInput('');
      setPinError('');
    } else {
      await saveSettings({ ...settings, activeUserId: target.id });
    }
  };

  const handleConfirmPinSwitch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || !pinTargetUser) return;
    if (pinInput.trim() !== pinTargetUser.pin) {
      setPinError(
        tr(
          lang,
          `Invalid PIN for ${pinTargetUser.name}.`,
          `${translateLocalUserName(lang, pinTargetUser.name)} के लिए गलत पिन।`
        )
      );
      return;
    }
    await saveSettings({ ...settings, activeUserId: pinTargetUser.id });
    setPinTargetUser(null);
    setPinInput('');
    setPinError('');
  };

  const handleQuickSwitchFirm = async (firmId: string) => {
    if (!settings) return;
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
  };

  const renderModule = (moduleId: ModuleId) => {
    if (!settings) return null;

    if (effectiveAccess.isRevoked && moduleId !== 'sync') {
      const revokedShopName = translateFirmName(
        lang,
        autoSync.membership?.shop_name || settings.firmName,
        settings.firmNameHi
      );
      return (
        <div className="flex-1 bg-[#F1F5F9] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-red-300 rounded p-5 space-y-3 shadow-xs">
            <div className="flex items-center gap-2 text-[#B91C1C] font-bold text-sm">
              <Lock className="w-4 h-4 shrink-0" />
              <span>{tr(lang, 'Shop Access Revoked by Owner', 'दुकान मालिक द्वारा पहुँच समाप्त की गई')}</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'hi' ? (
                <>
                  <strong>{revokedShopName}</strong> के लिए आपकी पहुँच मालिक द्वारा हटा दी गई है। पुनः अनुमति हेतु मालिक से संपर्क करें या साइन आउट करें।
                </>
              ) : (
                <>
                  Your access to <strong>{revokedShopName}</strong> has been revoked by the Shop Owner. Contact the Owner to restore access or sign out.
                </>
              )}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openAndFocusTab('sync')}
                className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold"
              >
                {tr(lang, 'Open Account & Sync', 'खाता व सिंक खोलें')}
              </button>
              <button
                type="button"
                onClick={() => void autoSync.signOut()}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-white text-slate-700 text-xs font-semibold"
              >
                {tr(lang, 'Sign Out', 'साइन आउट')}
              </button>
            </div>
          </div>
        </div>
      );
    }

    const moduleGuard = canAccessModule(moduleId, permissions, shopRole, lang);
    if (!moduleGuard.allowed) {
      return (
        <div className="flex-1 bg-[#F1F5F9] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#CBD5E1] rounded p-5 space-y-3 shadow-xs">
            <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
              <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
              <span>
                {tr(lang, 'Restricted Module', 'प्रतिबंधित अनुभाग')} ({SHOP_ROLE_LABELS[shopRole][lang]})
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{moduleGuard.reason}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => openAndFocusTab('sale')}
                className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold"
              >
                {tr(lang, 'Go to Sales Billing', 'बिक्री बिल खोलें')}
              </button>
              <button
                type="button"
                onClick={() => openAndFocusTab('rokad')}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-white text-slate-700 text-xs font-semibold"
              >
                {tr(lang, 'Go to Rokad Panna', 'रोकड़ पन्ना खोलें')}
              </button>
            </div>
          </div>
        </div>
      );
    }

    switch (moduleId) {
      case 'rokad':
        return (
          <RokadPannaView
            lang={lang}
            notation={notation}
            settings={settings}
            activeUser={activeUser}
            shopRole={shopRole}
            actorEmail={effectiveAccess.actorEmail}
            deviceVoucherPrefix={deviceVoucherPrefix}
            parties={parties}
            rokadEntries={rokadEntries}
            holaytiEntries={holaytiEntries}
            uchantiEntries={uchantiEntries}
            invoices={invoices}
            partyBalances={partyBalances}
            initialSubTab={rokadSubTabOverride}
            onOpenBahiPrint={(format = 'rokad_panna', dt = todayISO()) =>
              setBahiPrintConfig({ format, date: dt })
            }
          />
        );
      case 'sale':
        return (
          <FastBillingView
            key="billing-sale"
            lang={lang}
            initialType="sale"
            settings={settings}
            activeUser={activeUser}
            shopRole={shopRole}
            permissions={permissions}
            actorEmail={effectiveAccess.actorEmail}
            deviceVoucherPrefix={deviceVoucherPrefix}
            parties={parties}
            items={items}
            godowns={godowns}
            invoices={invoices}
            partyBalances={partyBalances}
          />
        );
      case 'purchase':
        return (
          <FastBillingView
            key="billing-purchase"
            lang={lang}
            initialType="purchase"
            settings={settings}
            activeUser={activeUser}
            shopRole={shopRole}
            permissions={permissions}
            actorEmail={effectiveAccess.actorEmail}
            deviceVoucherPrefix={deviceVoucherPrefix}
            parties={parties}
            items={items}
            godowns={godowns}
            invoices={invoices}
            partyBalances={partyBalances}
          />
        );
      case 'parties':
        return (
          <PartiesFardiView
            lang={lang}
            notation={notation}
            settings={settings}
            activeUser={activeUser}
            shopRole={shopRole}
            actorEmail={effectiveAccess.actorEmail}
            deviceVoucherPrefix={deviceVoucherPrefix}
            parties={parties}
            items={items}
            invoices={invoices}
            rokadEntries={rokadEntries}
            journals={journals}
          />
        );
      case 'inventory':
        return (
          <InventoryView
            lang={lang}
            firmName={settings.firmName}
            items={items}
            godowns={godowns}
            transfers={stockTransfers}
            bomRecipes={bomRecipes}
            productionRuns={productionRuns}
            permissions={permissions}
          />
        );
      case 'reports':
        return (
          <ReportsView
            lang={lang}
            notation={notation}
            settings={settings}
            activeUser={activeUser}
            permissions={permissions}
            parties={parties}
            items={items}
            invoices={invoices}
            rokadEntries={rokadEntries}
            tdsEntries={tdsEntries}
            journals={journals}
            onOpenBahiPrint={(format = 'rokad_panna') =>
              setBahiPrintConfig({ format, date: todayISO() })
            }
          />
        );
      case 'tools':
        return (
          <ErpToolsView
            lang={lang}
            settings={settings}
            activeUser={activeUser}
            parties={parties}
            items={items}
            invoices={invoices}
            rokadEntries={rokadEntries}
            employees={employees}
            salarySlips={salarySlips}
            reminders={reminders}
            partyBalances={partyBalances}
            trialBalanceBalanced={trialBalance.isBalanced}
          />
        );
      case 'sync':
        return (
          <SyncSettingsView
            lang={lang}
            settings={settings}
            activeUser={activeUser}
            shopRole={shopRole}
            permissions={permissions}
            syncEvents={syncEvents}
            autoSync={autoSync}
            onSwitchUser={handleRequestSwitchUser}
          />
        );
    }
  };

  if (!dbReady || !settings) {
    return (
      <div className="h-screen w-screen bg-[#F1F5F9] flex items-center justify-center text-slate-700 text-sm font-medium">
        {t(lang, 'loadingLedger')}
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#F1F5F9] text-slate-900 select-none">
      {/* PERSISTENT 44px DEEP SLATE NAVY COMMAND HEADER */}
      <header className="no-print h-[44px] bg-[#0F172A] text-[#F8FAFC] border-b border-slate-800 px-2.5 flex items-center justify-between gap-2 shrink-0 z-30">
        {/* Left: Mobile Menu / Rail Toggle + Firm Switcher + GSTIN + FY */}
        <div className="flex items-center gap-1.5 min-w-0 shrink">
          <button
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-1 rounded hover:bg-slate-800 text-slate-300 shrink-0"
            title={tr(lang, 'Menu', 'मेनू')}
          >
            <Menu className="w-4 h-4" />
          </button>
          <button
            onClick={() => setRailCollapsed((v) => !v)}
            className="hidden md:flex p-1 rounded hover:bg-slate-800 text-slate-300 shrink-0"
            title={
              railCollapsed
                ? tr(lang, 'Expand Sidebar', 'साइडबार खोलें')
                : tr(lang, 'Collapse Sidebar', 'साइडबार छोटा करें')
            }
          >
            {railCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-bold text-sm tracking-tight text-amber-400 shrink-0">
              {t(lang, 'appTitle')}
            </span>
            <span className="text-slate-600 hidden sm:inline shrink-0">|</span>
            <select
              aria-label={tr(lang, 'Active Company', 'सक्रिय फर्म')}
              value={
                autoSync.availableShops.length > 0 && autoSync.membership
                  ? `shop:${autoSync.membership.shop_id}`
                  : settings.activeFirmId
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val.startsWith('shop:')) {
                  void autoSync.switchActiveShop(val.slice(5));
                } else {
                  handleQuickSwitchFirm(val);
                }
              }}
              className="hidden sm:block h-[28px] max-w-[165px] 2xl:max-w-[215px] min-w-[95px] truncate bg-slate-800/90 text-[#F8FAFC] border border-slate-700 rounded px-1.5 text-xs font-medium"
            >
              {autoSync.availableShops.length > 0
                ? autoSync.availableShops.map((shop) => (
                    <option key={shop.shop_id} value={`shop:${shop.shop_id}`}>
                      {translateFirmName(lang, shop.shop_name)} ({translateRoleName(lang, shop.role)})
                    </option>
                  ))
                : settings.firms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {translateFirmName(lang, f.firmName, f.firmNameHi)}
                    </option>
                  ))}
            </select>
            {settings.gstin && (
              <span className="hidden 2xl:inline-block font-mono text-[11px] text-slate-400 shrink-0">
                {tr(lang, 'GSTIN:', 'जीएसटीआईएन:')} {settings.gstin}
              </span>
            )}
            <span className="hidden lg:inline-block px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] font-semibold text-amber-300 shrink-0 whitespace-nowrap">
              {formatFinancialYear(lang, settings.financialYear)}
            </span>
          </div>
        </div>

        {/* Center: Visible Keyboard Shortcut Badges */}
        <div className="hidden xl:flex items-center gap-1 shrink-0">
          {[
            { id: 'sale' as ModuleId, k: 'F2', lbl: lang === 'hi' ? 'बिक्री' : 'Sale' },
            { id: 'purchase' as ModuleId, k: 'F3', lbl: lang === 'hi' ? 'खरीद' : 'Purchase' },
            { id: 'rokad' as ModuleId, k: 'F4', lbl: lang === 'hi' ? 'रोकड़' : 'Rokad' },
            { id: 'parties' as ModuleId, k: 'F5', lbl: lang === 'hi' ? 'पार्टी' : 'Party' },
          ].map((s) => (
            <button
              key={s.id}
              onClick={() => openAndFocusTab(s.id)}
              className={`h-[26px] px-1.5 rounded text-[11px] font-medium flex items-center gap-1 border transition-colors whitespace-nowrap ${
                activeTab === s.id
                  ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                  : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <span className="font-mono font-bold text-[10px] opacity-85">{s.k}</span>
              <span>{s.lbl}</span>
            </button>
          ))}
        </div>

        {/* Right: Global Search, Print Bahi, Health Audit, Live Cash, Mahajani/Western, Language Toggle, Google Sync */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Global Command Palette */}
          <button
            type="button"
            onClick={() => setShowCommandPalette(true)}
            title={tr(lang, 'Global Search & Command Palette (Ctrl+K)', 'त्वरित खोज व कमांड पैलेट')}
            aria-label={tr(lang, 'Open Command Palette', 'त्वरित खोज खोलें')}
            className="h-[28px] px-1.5 rounded bg-slate-800 border border-slate-700 hover:bg-slate-700 text-[11px] font-medium flex items-center gap-1 text-slate-200"
          >
            <Search className="w-3.5 h-3.5 text-amber-400" />
            <span className={lang === 'hi' ? 'inline' : 'hidden 2xl:inline'}>{t(lang, 'search')}</span>
            {lang !== 'hi' && (
              <kbd className="font-mono text-[10px] px-1 rounded bg-slate-900 border border-slate-700 text-slate-300">
                Ctrl+K
              </kbd>
            )}
          </button>

          {/* Traditional Bahi Print Engine */}
          <button
            type="button"
            onClick={() => setBahiPrintConfig({ format: 'rokad_panna', date: todayISO() })}
            title={tr(
              lang,
              'Print Traditional Bahi (Rokad Panna, Jama Bahi, Nakal Bahi, Day Book)',
              'पारंपरिक बही प्रिंट करें (रोकड़ पन्ना, जमा बही, नकल बही, रोजनामचा)'
            )}
            aria-label={tr(lang, 'Print Traditional Bahi', 'पारंपरिक बही प्रिंट करें')}
            className="hidden sm:flex h-[28px] px-1.5 rounded bg-slate-800 border border-slate-700 hover:bg-slate-700 text-[11px] font-semibold items-center gap-1 text-slate-200"
          >
            <Printer className="w-3.5 h-3.5 text-slate-300" />
            <span className="hidden 2xl:inline">{t(lang, 'bahi')}</span>
          </button>

          {/* Data Health & Audit Drawer */}
          <button
            type="button"
            onClick={() => setShowHealthDrawer(true)}
            title={tr(lang, 'Data Health & Recompile — Smart Mistake Finder', 'डेटा स्वास्थ्य व त्रुटि जांच')}
            aria-label={tr(lang, 'Open Data Health Drawer', 'डेटा स्वास्थ्य जांच खोलें')}
            className={`hidden md:flex h-[28px] px-1.5 rounded border text-[11px] font-semibold items-center gap-1 ${
              diagnosticIssues.some((i) => i.severity === 'high')
                ? 'bg-red-950/90 border-red-700 text-red-200 hover:bg-red-900'
                : diagnosticIssues.length > 0
                  ? 'bg-amber-950/80 border-amber-700 text-amber-200 hover:bg-amber-900'
                  : 'bg-slate-800 border-slate-700 text-emerald-300 hover:bg-slate-700'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="font-mono">{diagnosticIssues.length}</span>
          </button>

          {/* Live Cash Ticker */}
          <button
            onClick={() => openAndFocusTab('rokad')}
            title={tr(lang, 'Live Cash-in-Hand (Rokad Closing Balance)', 'वर्तमान हाथ रोकड़ (अंतिम रोकड़ शेष)')}
            className="h-[28px] px-2 rounded bg-emerald-950/90 border border-emerald-700/70 flex items-center gap-1 text-xs whitespace-nowrap"
          >
            <span className="text-[10px] tracking-wider text-emerald-300 font-semibold hidden sm:inline">
              {t(lang, 'cash')}
            </span>
            <span className="font-mono tabular-nums font-bold text-emerald-300">
              {formatINR(liveCashInHand)}
            </span>
          </button>

          {/* Mahajani vs Western Dual Accounting Toggle */}
          <button
            onClick={toggleNotation}
            title={tr(
              lang,
              'Switch Accounting Notation (Mahajani Jama/Naam vs Western Dr/Cr)',
              'लेखा पद्धति बदलें (महाजनी जमा/नाम बनाम नामे/जमा)'
            )}
            className="hidden sm:flex h-[28px] px-1.5 rounded bg-slate-800 border border-slate-700 hover:bg-slate-700 text-[11px] font-semibold items-center text-slate-200 whitespace-nowrap"
          >
            <span>{notation === 'mahajani' ? t(lang, 'mahajani') : t(lang, 'westernNotation')}</span>
          </button>

          {/* Language Toggle */}
          <button
            onClick={toggleLanguage}
            data-testid="language-toggle-btn"
            title={tr(lang, 'Switch to Hindi', 'अंग्रेज़ी भाषा में बदलें')}
            className="h-[28px] px-1.5 rounded bg-slate-800 border border-slate-700 hover:bg-slate-700 text-[11px] font-semibold flex items-center gap-1 text-amber-300 whitespace-nowrap"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{lang === 'en' ? 'EN/हिं' : 'हिन्दी'}</span>
          </button>

          {/* Google Sign-In & Live Cloud Sync Status Pill */}
          <CloudSyncHeaderControl
            lang={lang}
            settings={settings}
            autoSync={autoSync}
            onOpenSyncSettings={() => openAndFocusTab('sync')}
          />

          {/* Active User Role */}
          <select
            aria-label={tr(lang, 'Active User Role', 'सक्रिय उपयोगकर्ता भूमिका')}
            value={activeUser.id}
            onChange={(e) => handleRequestSwitchUser(e.target.value)}
            className="hidden 2xl:block h-[28px] bg-slate-800 text-slate-200 border border-slate-700 rounded px-1.5 text-[11px] font-medium"
          >
            {settings.users.map((u) => (
              <option key={u.id} value={u.id}>
                {translateLocalUserName(lang, u.name)}
              </option>
            ))}
          </select>
        </div>
      </header>

      {/* BODY: SLIM LEFT RAIL + MDI WORKSPACE */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Desktop Slim Left Rail (200px or 52px collapsed) */}
        <aside
          className={`no-print hidden md:flex flex-col bg-[#0F172A] text-[#F8FAFC] border-r border-slate-800 shrink-0 transition-all duration-150 ${
            railCollapsed ? 'w-[52px]' : 'w-[200px]'
          }`}
        >
          <nav className="flex-1 py-2 px-1.5 space-y-0.5 overflow-y-auto">
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              const isAllowed = canAccessModule(item.id, permissions, shopRole, lang).allowed;
              const navTitle = lang === 'hi' ? item.labelHi : item.labelEn;
              return (
                <button
                  key={item.id}
                  onClick={() => openAndFocusTab(item.id)}
                  title={
                    isAllowed
                      ? navTitle
                      : `${navTitle} (${tr(lang, 'Locked for', 'के लिए प्रतिबंधित')} ${SHOP_ROLE_LABELS[shopRole][lang]})`
                  }
                  className={`w-full h-[34px] px-2 rounded flex items-center justify-between text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold'
                      : isAllowed
                        ? 'text-slate-300 hover:bg-slate-800 hover:text-white border border-transparent'
                        : 'text-slate-500 hover:bg-slate-800/60 border border-transparent opacity-70'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0 truncate">
                    {item.icon}
                    {!railCollapsed && (
                      <span className="truncate">{navTitle}</span>
                    )}
                  </span>
                  {!railCollapsed && !isAllowed ? (
                    <Lock className="w-3 h-3 text-slate-500 shrink-0" />
                  ) : (
                    !railCollapsed &&
                    item.shortcut && (
                      <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-800 text-slate-400">
                        {item.shortcut}
                      </span>
                    )
                  )}
                </button>
              );
            })}
          </nav>

          {!railCollapsed && (
            <div className="p-2 border-t border-slate-800 text-[10px] text-slate-400 space-y-0.5">
              <div className="flex items-center justify-between">
                <span>{t(lang, 'roleLabel')}</span>
                <span
                  data-testid="sidebar-role-badge"
                  className={`font-semibold ${
                    shopRole === 'OWNER'
                      ? 'text-amber-300'
                      : shopRole === 'ACCOUNTANT'
                        ? 'text-emerald-300'
                        : shopRole === 'MANAGER'
                          ? 'text-sky-300'
                          : 'text-slate-200'
                  }`}
                >
                  {SHOP_ROLE_LABELS[shopRole][lang]}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>{t(lang, 'prefixLabel')}</span>
                <span className="font-mono text-slate-300">{deviceVoucherPrefix}</span>
              </div>
              {settings.freezeDate && (
                <div className="flex items-center justify-between text-amber-400">
                  <span>{t(lang, 'frozenUntil')}</span>
                  <span className="font-mono">{settings.freezeDate}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span>{t(lang, 'trialBalLabel')}</span>
                <span className={trialBalance.isBalanced ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                  {trialBalance.isBalanced ? t(lang, 'balanced') : t(lang, 'unbalanced')}
                </span>
              </div>
            </div>
          )}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="no-print fixed inset-0 z-40 md:hidden flex">
            <div className="w-[220px] bg-[#0F172A] text-[#F8FAFC] h-full p-2 flex flex-col gap-1 shadow-xl">
              <div className="flex items-center justify-between px-2 py-1.5 border-b border-slate-800 mb-1">
                <span className="font-bold text-amber-400 text-sm">
                  {translateFirmName(lang, settings.firmName, settings.firmNameHi)}
                </span>
                <button onClick={() => setMobileMenuOpen(false)} className="text-slate-400">
                  <X className="w-4 h-4" />
                </button>
              </div>
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => openAndFocusTab(item.id)}
                  className={`w-full h-[36px] px-2.5 rounded flex items-center gap-2 text-xs font-medium ${
                    activeTab === item.id ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {item.icon}
                  <span>{lang === 'hi' ? item.labelHi : item.labelEn}</span>
                </button>
              ))}
            </div>
            <div className="flex-1 bg-black/40" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        {/* RIGHT MAIN AREA: MDI TAB BAR + SINGLE / SPLIT PANE WORKSPACE */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* MDI Open Windows Tab Strip */}
          <div className="no-print h-[34px] bg-slate-200 border-b border-[#CBD5E1] px-2 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto h-full pt-1">
              {openTabs.map((tabId) => {
                const def = NAV_ITEMS.find((n) => n.id === tabId)!;
                const isActive = activeTab === tabId;
                return (
                  <div
                    key={tabId}
                    onClick={() => setActiveTab(tabId)}
                    className={`h-full px-2.5 rounded-t border-t-2 border-x text-xs flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                      isActive
                        ? 'bg-white text-slate-900 border-t-[#D97706] border-x-[#CBD5E1] font-semibold -mb-[1px] pb-[1px]'
                        : 'bg-slate-100 text-slate-600 border-t-transparent border-x-slate-300 hover:bg-white/70'
                    }`}
                  >
                    {def.icon}
                    <span>{lang === 'hi' ? def.labelHi : def.labelEn}</span>
                    {openTabs.length > 1 && (
                      <button
                        onClick={(e) => closeTab(tabId, e)}
                        className="ml-0.5 p-0.5 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-800"
                        title={tr(lang, 'Close Tab', 'टैब बंद करें')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              {/* Quick Open Tab Dropdown Button */}
              <button
                onClick={() => {
                  const nextClosed = NAV_ITEMS.find((n) => !openTabs.includes(n.id));
                  if (nextClosed) openAndFocusTab(nextClosed.id);
                }}
                title={tr(lang, 'Open another module tab', 'नया अनुभाग टैब खोलें')}
                className="h-[24px] px-1.5 mb-1 rounded text-slate-600 hover:bg-slate-300/70 flex items-center gap-1 text-[11px]"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Split-Pane Multi-Tasking Control */}
            <div className="hidden lg:flex items-center gap-1.5 shrink-0">
              {splitPane && (
                <div className="flex items-center gap-1 text-[11px]">
                  <span className="text-slate-600 font-medium">{t(lang, 'rightPane')}</span>
                  <select
                    aria-label={tr(lang, 'Split Right Pane Module', 'दायाँ पटल अनुभाग')}
                    value={rightPaneTab}
                    onChange={(e) => setRightPaneTab(e.target.value as ModuleId)}
                    className="h-[24px] px-1.5 rounded border border-[#CBD5E1] bg-white text-xs font-medium"
                  >
                    {NAV_ITEMS.map((n) => (
                      <option key={n.id} value={n.id}>
                        {lang === 'hi' ? n.labelHi : n.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                onClick={() => {
                  setSplitPane((v) => {
                    const next = !v;
                    setRailCollapsed(next);
                    if (next && rightPaneTab === activeTab) {
                      setRightPaneTab(activeTab === 'rokad' ? 'sale' : 'rokad');
                    }
                    return next;
                  });
                }}
                className={`h-[26px] px-2 rounded text-[11px] font-semibold border flex items-center gap-1 ${
                  splitPane
                    ? 'bg-[#0F172A] text-amber-300 border-[#0F172A]'
                    : 'bg-white text-slate-700 border-[#CBD5E1] hover:bg-slate-50'
                }`}
                title={tr(lang, 'Toggle Side-by-Side Split Pane', 'द्वि-पटल दृश्य चालू/बंद करें')}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>{splitPane ? t(lang, 'splitOn') : t(lang, 'splitPane')}</span>
              </button>
            </div>
          </div>

          {/* LIVE WORKSPACE CANVAS */}
          <div className="flex-1 flex min-h-0 overflow-hidden select-text">
            {splitPane ? (
              <div className="grid grid-cols-2 w-full h-full divide-x-2 divide-[#0F172A] overflow-hidden">
                <div className="min-w-0 min-h-0 overflow-hidden flex flex-col">
                  {renderModule(activeTab)}
                </div>
                <div className="min-w-0 min-h-0 overflow-hidden flex flex-col">
                  {renderModule(rightPaneTab)}
                </div>
              </div>
            ) : (
              <div className="w-full h-full min-w-0 min-h-0 overflow-hidden flex flex-col">
                {renderModule(activeTab)}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* STATE 1: SIGNED_OUT — Sign in with Google or Continue in Offline Local Mode */}
      {autoSync.onboardingState === 'SIGNED_OUT' && (
        <SignedOutWelcomeModal
          lang={lang}
          isSupabaseConfigured={autoSync.isSupabaseConfigured}
          isSigningIn={autoSync.isSigningIn}
          authError={autoSync.authError}
          onSignInWithGoogle={autoSync.signIn}
          onContinueOffline={autoSync.continueOfflineLocalMode}
          onOpenShopChoice={autoSync.openOnboardingModal}
        />
      )}

      {/* STATE 2: NEEDS_SHOP_CHOICE — Two-option modal: Create My Shop (Owner) vs Join Shop with Owner's Code (Staff) */}
      {autoSync.onboardingState === 'NEEDS_SHOP_CHOICE' && (
        <ShopOnboardingModal
          lang={lang}
          profile={autoSync.profile}
          isSupabaseConfigured={autoSync.isSupabaseConfigured}
          canDismiss={!autoSync.needsShopOnboarding}
          onChooseCreateOwnerShop={autoSync.chooseCreateOwnerShop}
          onJoinShop={(code, displayName) => autoSync.joinShopWithCode(code, displayName)}
          onJoinedSuccess={() => {
            openAndFocusTab('rokad');
          }}
          onDismiss={autoSync.dismissOnboardingModal}
        />
      )}

      {/* STATE 3: OWNER_COMPANY_SETUP — Triggered ONLY when the user explicitly clicks "Create My Shop (Owner)" */}
      {autoSync.onboardingState === 'OWNER_COMPANY_SETUP' && (
        <CompanySetupModal
          lang={lang}
          settings={settings}
          isSupabaseConfigured={autoSync.isSupabaseConfigured}
          onCreateOwnerShop={(payload) => autoSync.createShop(payload)}
          onComplete={() => {
            openAndFocusTab('rokad');
          }}
          onBack={autoSync.backToShopChoice}
        />
      )}

      {/* PIN VERIFICATION MODAL FOR ROLE SWITCH */}
      {pinTargetUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPinSwitch}
            className="bg-white border border-[#CBD5E1] rounded w-full max-w-xs p-4 space-y-3 shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <Lock className="w-4 h-4 text-amber-600" />
                <span>
                  {tr(lang, 'Enter PIN for', 'पिन दर्ज करें:')} {translateLocalUserName(lang, pinTargetUser.name)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPinTargetUser(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-[11px] text-slate-500">
              {t(lang, 'roleLabel')}: <strong>{translateLocalUserName(lang, pinTargetUser.role)}</strong>
            </div>
            <input
              type="password"
              autoFocus
              maxLength={8}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder={tr(lang, 'Enter 4-digit PIN', '4-अंकीय पिन दर्ज करें')}
              className="w-full h-[36px] px-3 text-sm font-mono tracking-widest border border-[#CBD5E1] rounded"
            />
            {pinError && <div className="text-xs text-[#B91C1C] font-semibold">{pinError}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPinTargetUser(null)}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] text-xs font-semibold"
              >
                {t(lang, 'cancel')}
              </button>
              <button
                type="submit"
                className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold"
              >
                {tr(lang, 'Unlock Role', 'भूमिका अनलॉक करें')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* GLOBAL COMMAND PALETTE (Ctrl+K) */}
      {showCommandPalette && (
        <CommandPaletteModal
          lang={lang}
          parties={parties}
          partyBalances={partyBalances}
          items={items}
          invoices={invoices}
          rokadEntries={rokadEntries}
          uchantiEntries={uchantiEntries}
          onClose={() => setShowCommandPalette(false)}
          onNavigate={(tab) => openAndFocusTab(tab as ModuleId)}
          onOpenQuickParty={() => setShowGlobalQuickParty(true)}
          onOpenBahiPrint={(format) => setBahiPrintConfig({ format, date: todayISO() })}
          onOpenHealthDrawer={() => setShowHealthDrawer(true)}
          onOpenInvoicePrint={(inv) => setPalettePrintInvoice(inv)}
        />
      )}

      {/* TRADITIONAL BAHI PRINT ENGINE MODAL */}
      {bahiPrintConfig && (
        <BahiPrintModal
          lang={lang}
          notation={notation}
          settings={settings}
          rokadEntries={rokadEntries}
          invoices={invoices}
          journals={journals}
          initialFormat={bahiPrintConfig.format}
          initialDate={bahiPrintConfig.date}
          onClose={() => setBahiPrintConfig(null)}
        />
      )}

      {/* DATA HEALTH & RECOMPILE AUDIT DRAWER */}
      {showHealthDrawer && (
        <DataHealthDrawer
          lang={lang}
          issues={diagnosticIssues}
          trialBalanceBalanced={trialBalance.isBalanced}
          items={items}
          rokadEntries={rokadEntries}
          onClose={() => setShowHealthDrawer(false)}
          onJumpToUchanti={() => {
            setRokadSubTabOverride('uchanti');
            openAndFocusTab('rokad');
          }}
        />
      )}

      {/* GLOBAL INLINE NAYA KHATA (Alt+C) */}
      {showGlobalQuickParty && (
        <QuickPartyModal
          lang={lang}
          defaultStateCode={settings.stateCode}
          onClose={() => setShowGlobalQuickParty(false)}
          onCreated={() => {}}
        />
      )}

      {/* INVOICE PRINT PREVIEW TRIGGERED FROM COMMAND PALETTE */}
      {palettePrintInvoice && (
        <InvoicePrintModal
          invoice={palettePrintInvoice}
          settings={settings}
          defaultLang={lang}
          onClose={() => setPalettePrintInvoice(null)}
        />
      )}
    </div>
  );
}
