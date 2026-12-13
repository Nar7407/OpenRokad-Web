import React, { useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  KeyRound,
  MessageCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Store,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  CompanySettings,
  Language,
  ShopInviteCode,
  ShopMemberPermissions,
  ShopMembership,
  ShopRole,
} from '../types/models';
import {
  buildWhatsAppInviteUrl,
  SHOP_ROLE_LABELS,
} from '../engine/rbac';
import {
  createShopInviteCode,
  revokeShopInviteCode,
  setShopMemberActive,
  updateShopMemberPermissions,
} from '../services/supabaseAuth';
import type { AutoSyncController } from '../hooks/useAutoSync';
import { tr, translateFirmName } from '../i18n/translations';

interface StaffAccessPanelProps {
  lang: Language;
  settings: CompanySettings;
  shopRole: ShopRole;
  permissions: ShopMemberPermissions;
  autoSync: AutoSyncController;
  onNotify: (msg: string) => void;
}

const PERMISSION_COLUMNS: Array<{
  key: keyof Pick<
    ShopMemberPermissions,
    'canEditBills' | 'canDeleteBills' | 'canGiveDiscount' | 'canViewGST' | 'canViewProfit'
  >;
  en: string;
  hi: string;
}> = [
  { key: 'canEditBills', en: 'Edit Bills', hi: 'बिल संपादन' },
  { key: 'canDeleteBills', en: 'Delete Bills', hi: 'बिल हटाना' },
  { key: 'canGiveDiscount', en: 'Give Disc.', hi: 'छूट देना' },
  { key: 'canViewGST', en: 'View GST', hi: 'जीएसटी देखें' },
  { key: 'canViewProfit', en: 'View Profit', hi: 'लाभ देखें' },
];

export const StaffAccessPanel: React.FC<StaffAccessPanelProps> = ({
  lang,
  settings,
  shopRole,
  permissions,
  autoSync,
  onNotify,
}) => {
  const [inviteRole, setInviteRole] = useState<Exclude<ShopRole, 'OWNER'>>('COUNTER_OPERATOR');
  const [singleUse, setSingleUse] = useState<boolean>(true);
  const [counterLabel, setCounterLabel] = useState<string>('');
  const [generating, setGenerating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);

  const isOwner = shopRole === 'OWNER' || permissions.canManageStaff;
  const canViewStaff = isOwner || shopRole === 'MANAGER' || permissions.canViewStaff;
  const activeShopId = autoSync.membership?.shop_id;
  const activeShopName = autoSync.membership?.shop_name || translateFirmName(lang, settings.firmName, settings.firmNameHi);

  const roleLabel = (role: ShopRole) => (lang === 'hi' ? SHOP_ROLE_LABELS[role].hi : SHOP_ROLE_LABELS[role].en);

  const handleGenerateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) {
      onNotify(tr(lang, 'Only the Shop Owner can generate invite codes.', 'केवल दुकान मालिक ही आमंत्रण कोड बना सकते हैं।'));
      return;
    }
    setGenerating(true);
    try {
      const created = await createShopInviteCode({
        shopId: activeShopId,
        role: inviteRole,
        singleUse,
        label: counterLabel,
        createdByEmail: autoSync.profile?.email || autoSync.membership?.email || 'owner@local.shop',
      });
      setCounterLabel('');
      onNotify(
        tr(
          lang,
          `Generated 6-char ${roleLabel(created.role)} invite code: ${created.code} (${created.single_use ? 'Single-Use' : 'Multi-Use'}).`,
          `${roleLabel(created.role)} के लिए 6-अक्षरी आमंत्रण कोड बनाया गया: ${created.code} (${created.single_use ? 'एक बार उपयोग' : 'अनेक बार उपयोग'})।`
        )
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : tr(lang, 'Unable to generate invite code.', 'आमंत्रण कोड बनाने में असमर्थ।')
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyCode = async (inv: ShopInviteCode) => {
    try {
      await navigator.clipboard.writeText(inv.code);
      setCopiedId(inv.id);
      setTimeout(() => setCopiedId(null), 1800);
      onNotify(tr(lang, `Copied invite code ${inv.code} to clipboard.`, `आमंत्रण कोड ${inv.code} क्लिपबोर्ड पर कॉपी हो गया।`));
    } catch {
      onNotify(tr(lang, `Invite code: ${inv.code}`, `आमंत्रण कोड: ${inv.code}`));
    }
  };

  const handleShareWhatsApp = (inv: ShopInviteCode) => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
    const url = buildWhatsAppInviteUrl(activeShopName, inv.code, inv.role, appUrl);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  };

  const handleRevokeCode = async (inv: ShopInviteCode) => {
    try {
      await revokeShopInviteCode(inv);
      onNotify(tr(lang, `Invite code ${inv.code} revoked.`, `आमंत्रण कोड ${inv.code} रद्द किया गया।`));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tr(lang, 'Failed to revoke code.', 'कोड रद्द करने में विफल।'));
    }
  };

  const handleTogglePermission = async (
    member: ShopMembership,
    key: keyof ShopMemberPermissions
  ) => {
    if (!isOwner) return;
    if (member.role === 'OWNER') {
      onNotify(tr(lang, 'Owner retains full permissions.', 'मालिक के पास सदैव सभी अधिकार रहते हैं।'));
      return;
    }
    setBusyMemberId(member.member_id);
    try {
      const nextVal = !member.permissions[key];
      await updateShopMemberPermissions(member, { [key]: nextVal });
      const colInfo = PERMISSION_COLUMNS.find((c) => c.key === key);
      const colName = colInfo ? (lang === 'hi' ? colInfo.hi : colInfo.en) : String(key);
      onNotify(
        tr(
          lang,
          `Updated ${member.display_name || member.email}: ${colName} ${nextVal ? 'ENABLED' : 'DISABLED'}.`,
          `${member.display_name || member.email} के लिए ${colName} ${nextVal ? 'सक्रिय' : 'बंद'} किया गया।`
        )
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tr(lang, 'Could not update permission.', 'अधिकार अपडेट नहीं हो सका।'));
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleToggleActive = async (member: ShopMembership) => {
    if (!isOwner || member.role === 'OWNER') return;
    setBusyMemberId(member.member_id);
    try {
      const nextActive = !member.is_active;
      await setShopMemberActive(member, nextActive);
      onNotify(
        nextActive
          ? tr(lang, `Restored shop access for ${member.email}.`, `${member.email} की दुकान पहुँच पुनः बहाल की गई।`)
          : tr(lang, `Revoked shop access immediately for ${member.email}.`, `${member.email} की दुकान पहुँच तुरंत रद्द की गई।`)
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tr(lang, 'Could not update staff access.', 'कर्मचारी पहुँच अपडेट नहीं हो सकी।'));
    } finally {
      setBusyMemberId(null);
    }
  };

  return (
    <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-3">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1] pb-2">
        <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-900">
          <Users className="w-4 h-4 text-[#047857]" />
          <span>
            {tr(
              lang,
              'Staff & Counter Access — Unlimited Invite Codes & Live Permissions',
              'कर्मचारी व काउंटर पहुँच — असीमित आमंत्रण कोड व लाइव अधिकार'
            )}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={autoSync.openOnboardingModal}
            className="h-[28px] px-2.5 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <Store className="w-3.5 h-3.5 text-[#D97706]" />
            <span>{tr(lang, 'Create / Join Shop', 'दुकान बनाएँ / जुड़ें')}</span>
          </button>
          <button
            type="button"
            onClick={() => void autoSync.refreshShopTeam()}
            className="h-[28px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
            title={tr(lang, 'Refresh staff list & invite codes', 'कर्मचारी सूची व आमंत्रण कोड ताज़ा करें')}
          >
            <RefreshCw className="w-3 h-3" />
            <span>{tr(lang, 'Refresh', 'ताज़ा करें')}</span>
          </button>
        </div>
      </div>

      {/* Role Summary Banner for non-Owner staff */}
      {!isOwner && (
        <div className="px-3 py-2 rounded bg-slate-50 border border-[#CBD5E1] text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#047857]" />
            <span>
              {tr(lang, 'Your Role:', 'आपकी भूमिका:')} <strong>{roleLabel(shopRole)}</strong>
              {autoSync.membership?.device_prefix && (
                <span className="ml-2 font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1]">
                  {tr(lang, 'Prefix:', 'उपसर्ग:')} {autoSync.membership.device_prefix}
                </span>
              )}
            </span>
          </div>
          <span className="text-[11px] text-slate-500">
            {canViewStaff
              ? tr(
                  lang,
                  'Manager view: You can inspect the staff roster. Only Owner can generate invite codes or revoke access.',
                  'प्रबंधक दृश्य: आप कर्मचारी सूची देख सकते हैं। केवल मालिक ही आमंत्रण कोड बना या पहुँच रद्द कर सकते हैं।'
                )
              : tr(
                  lang,
                  'Permissions are controlled live by your Shop Owner.',
                  'अधिकार आपके दुकान मालिक द्वारा लाइव नियंत्रित किए जाते हैं।'
                )}
          </span>
        </div>
      )}

      {/* OWNER: Unlimited 6-Character Invite-Code Generator */}
      {isOwner && (
        <div className="space-y-2.5">
          <form
            onSubmit={handleGenerateCode}
            className="p-2.5 rounded bg-slate-50 border border-[#CBD5E1] grid grid-cols-1 md:grid-cols-12 gap-2 items-end"
          >
            <div className="md:col-span-3">
              <label
                htmlFor="invite-role-select"
                className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1"
              >
                {tr(lang, 'Staff Role', 'कर्मचारी भूमिका')}
              </label>
              <select
                id="invite-role-select"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as Exclude<ShopRole, 'OWNER'>)}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded font-medium"
              >
                <option value="COUNTER_OPERATOR">
                  {tr(lang, 'Counter Operator (POS & Cash)', 'काउंटर ऑपरेटर (बिलिंग व रोकड़)')}
                </option>
                <option value="ACCOUNTANT">
                  {tr(lang, 'Accountant (Full Books & GST)', 'मुनीम (पूर्ण बही व जीएसटी)')}
                </option>
                <option value="MANAGER">
                  {tr(lang, 'Manager (Bills, Stock & Parties)', 'प्रबंधक (बिल, स्टॉक व पार्टी)')}
                </option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="invite-usage-select"
                className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1"
              >
                {tr(lang, 'Code Type', 'कोड प्रकार')}
              </label>
              <select
                id="invite-usage-select"
                value={singleUse ? 'single' : 'multi'}
                onChange={(e) => setSingleUse(e.target.value === 'single')}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded font-medium"
              >
                <option value="single">
                  {tr(lang, 'Single-Use (1 Staff)', 'एकल उपयोग (1 कर्मचारी)')}
                </option>
                <option value="multi">
                  {tr(lang, 'Multi-Use (Multiple Counters)', 'बहु-उपयोग (अनेक काउंटर)')}
                </option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="invite-label-input"
                className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1"
              >
                {tr(lang, 'Counter / Desk Note (Optional)', 'काउंटर / डेस्क टिप्पणी (वैकल्पिक)')}
              </label>
              <input
                id="invite-label-input"
                type="text"
                maxLength={50}
                value={counterLabel}
                onChange={(e) => setCounterLabel(e.target.value)}
                placeholder={tr(lang, 'e.g. Counter 1 / CA Desk', 'जैसे: काउंटर 1 / सीए डेस्क')}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={generating}
                className="w-full h-[34px] px-3 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {generating
                    ? tr(lang, 'Generating...', 'बन रहा है...')
                    : tr(lang, 'Generate 6-Char Code', '6-अक्षरी कोड बनाएँ')}
                </span>
              </button>
            </div>
          </form>

          {/* Generated Invite Codes List */}
          {autoSync.inviteCodes.length > 0 && (
            <div className="overflow-x-auto border border-[#CBD5E1] rounded">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[30px] text-[10.5px] uppercase text-slate-600">
                    <th className="text-left px-2.5 border-r border-[#CBD5E1]">
                      {tr(lang, 'Invite Code', 'आमंत्रण कोड')}
                    </th>
                    <th className="text-left px-2.5 border-r border-[#CBD5E1]">
                      {tr(lang, 'Role & Label', 'भूमिका व विवरण')}
                    </th>
                    <th className="text-center px-2 border-r border-[#CBD5E1]">
                      {tr(lang, 'Usage', 'उपयोग')}
                    </th>
                    <th className="text-center px-2 border-r border-[#CBD5E1]">
                      {tr(lang, 'Status', 'स्थिति')}
                    </th>
                    <th className="text-right px-2.5">
                      {tr(lang, 'Share / Action', 'साझा / कार्रवाई')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {autoSync.inviteCodes.map((inv) => (
                    <tr
                      key={inv.id}
                      className={`h-[36px] border-b last:border-b-0 border-[#CBD5E1] ${
                        inv.is_active ? 'bg-white' : 'bg-slate-50 opacity-60'
                      }`}
                    >
                      <td className="px-2.5 border-r border-[#CBD5E1]">
                        <span className="inline-flex items-center gap-1.5 font-mono font-bold text-sm tracking-widest text-[#0F172A] bg-amber-50 border border-amber-300 px-2 py-0.5 rounded">
                          <KeyRound className="w-3 h-3 text-[#D97706]" />
                          {inv.code}
                        </span>
                      </td>
                      <td className="px-2.5 border-r border-[#CBD5E1]">
                        <span className="font-semibold text-slate-900">
                          {roleLabel(inv.role)}
                        </span>
                        {inv.label && (
                          <span className="ml-1.5 text-[11px] text-slate-500">· {inv.label}</span>
                        )}
                      </td>
                      <td className="px-2 text-center font-mono text-[11px] border-r border-[#CBD5E1]">
                        {inv.used_count} {tr(lang, 'used', 'उपयोग')} ·{' '}
                        {inv.single_use ? tr(lang, 'Single', 'एकल') : tr(lang, 'Multi', 'बहु')}
                      </td>
                      <td className="px-2 text-center border-r border-[#CBD5E1]">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            inv.is_active
                              ? 'bg-[#ECFDF5] text-[#047857]'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {inv.is_active
                            ? tr(lang, 'ACTIVE', 'सक्रिय')
                            : tr(lang, 'USED / REVOKED', 'प्रयुक्त / रद्द')}
                        </span>
                      </td>
                      <td className="px-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopyCode(inv)}
                            className="h-[26px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-[11px] font-semibold inline-flex items-center gap-1"
                            title={tr(lang, 'Copy 6-character code', '6-अक्षरी कोड कॉपी करें')}
                          >
                            {copiedId === inv.id ? (
                              <Check className="w-3 h-3 text-[#047857]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>
                              {copiedId === inv.id
                                ? tr(lang, 'Copied', 'कॉपी हुआ')
                                : tr(lang, 'Copy', 'कॉपी')}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShareWhatsApp(inv)}
                            className="h-[26px] px-2 rounded bg-[#047857] hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            title={tr(lang, 'Share Invite Code on WhatsApp', 'व्हाट्सएप पर आमंत्रण कोड भेजें')}
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>{tr(lang, 'WhatsApp', 'व्हाट्सएप')}</span>
                          </button>
                          {inv.is_active && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeCode(inv)}
                              className="h-[26px] px-2 rounded border border-red-200 bg-[#FEF2F2] hover:bg-red-100 text-[#B91C1C] text-[11px] font-semibold"
                            >
                              {tr(lang, 'Revoke', 'रद्द करें')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* LIVE STAFF ROSTER & PERMISSION TOGGLES (Owner can edit live; Manager can view) */}
      {canViewStaff && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-slate-600">
            <span>
              {tr(
                lang,
                `Connected Shop Staff (${autoSync.shopMembers.length})`,
                `जुड़े हुए दुकान कर्मचारी (${autoSync.shopMembers.length})`
              )}
            </span>
            <span className="font-normal normal-case text-slate-500">
              {autoSync.isSupabaseConfigured
                ? tr(
                    lang,
                    'Live permission changes push instantaneously via Realtime Sync',
                    'अधिकारों में बदलाव तुरंत रियलटाइम सिंक से लागू होते हैं'
                  )
                : tr(
                    lang,
                    'Local offline staff roster (syncs automatically once cloud is configured)',
                    'स्थानीय ऑफ़लाइन कर्मचारी सूची (क्लाउड जुड़ते ही स्वतः सिंक होगी)'
                  )}
            </span>
          </div>

          <div className="overflow-x-auto border border-[#CBD5E1] rounded">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[32px] text-[10.5px] uppercase text-slate-600">
                  <th className="text-left px-2.5 border-r border-[#CBD5E1]">
                    {tr(lang, 'Staff / Email', 'कर्मचारी / ईमेल')}
                  </th>
                  <th className="text-center px-2 border-r border-[#CBD5E1]">
                    {tr(lang, 'Role & Prefix', 'भूमिका व उपसर्ग')}
                  </th>
                  {PERMISSION_COLUMNS.map((col) => (
                    <th key={col.key} className="text-center px-2 border-r border-[#CBD5E1]">
                      {lang === 'hi' ? col.hi : col.en}
                    </th>
                  ))}
                  {isOwner && (
                    <th className="text-center px-2">{tr(lang, 'Access', 'पहुँच')}</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {autoSync.shopMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 8 : 7}
                      className="px-3 py-4 text-center text-slate-500 text-xs"
                    >
                      {tr(
                        lang,
                        'No staff members joined yet. Generate a 6-character invite code above and share it on WhatsApp so staff can sign in with their personal Google account.',
                        'अभी तक कोई कर्मचारी नहीं जुड़ा है। ऊपर 6-अक्षरी आमंत्रण कोड बनाएँ और व्हाट्सएप पर साझा करें ताकि कर्मचारी अपने व्यक्तिगत गूगल खाते से जुड़ सकें।'
                      )}
                    </td>
                  </tr>
                ) : (
                  autoSync.shopMembers.map((member) => {
                    const isMemberOwner = member.role === 'OWNER';
                    const isBusy = busyMemberId === member.member_id;
                    return (
                      <tr
                        key={member.member_id}
                        className={`h-[38px] border-b last:border-b-0 border-[#CBD5E1] ${
                          member.is_active ? 'bg-white' : 'bg-red-50/40'
                        }`}
                      >
                        <td className="px-2.5 border-r border-[#CBD5E1]">
                          <div className="font-semibold text-slate-900">
                            {member.display_name || member.email}
                          </div>
                          <div className="font-mono text-[10.5px] text-slate-500">{member.email}</div>
                        </td>
                        <td className="px-2 text-center border-r border-[#CBD5E1]">
                          <div className="font-semibold text-[11px] text-slate-800">
                            {roleLabel(member.role)}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {member.device_prefix}
                          </div>
                        </td>
                        {PERMISSION_COLUMNS.map((col) => {
                          const enabled = Boolean(member.permissions?.[col.key]);
                          const colLbl = lang === 'hi' ? col.hi : col.en;
                          return (
                            <td
                              key={col.key}
                              className="px-2 text-center border-r border-[#CBD5E1]"
                            >
                              <input
                                type="checkbox"
                                aria-label={`${colLbl} - ${member.email}`}
                                checked={enabled}
                                disabled={!isOwner || isMemberOwner || !member.is_active || isBusy}
                                onChange={() => void handleTogglePermission(member, col.key)}
                                className="w-4 h-4 rounded accent-[#047857] cursor-pointer disabled:cursor-not-allowed"
                              />
                            </td>
                          );
                        })}
                        {isOwner && (
                          <td className="px-2 text-center">
                            {isMemberOwner ? (
                              <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-bold text-[10px]">
                                {tr(lang, 'OWNER', 'मालिक')}
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleActive(member)}
                                className={`h-[26px] px-2 rounded text-[11px] font-semibold inline-flex items-center gap-1 border ${
                                  member.is_active
                                    ? 'bg-[#FEF2F2] border-red-300 text-[#B91C1C] hover:bg-red-100'
                                    : 'bg-[#ECFDF5] border-emerald-300 text-[#047857] hover:bg-emerald-100'
                                }`}
                              >
                                {member.is_active ? (
                                  <>
                                    <Ban className="w-3 h-3" />
                                    <span>{tr(lang, 'Revoke Access', 'पहुँच रद्द करें')}</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3 h-3" />
                                    <span>{tr(lang, 'Restore', 'बहाल करें')}</span>
                                  </>
                                )}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
