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

interface StaffAccessPanelProps {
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
  label: string;
}> = [
  { key: 'canEditBills', label: 'Edit Bills' },
  { key: 'canDeleteBills', label: 'Delete Bills' },
  { key: 'canGiveDiscount', label: 'Give Disc.' },
  { key: 'canViewGST', label: 'View GST' },
  { key: 'canViewProfit', label: 'View Profit' },
];

export const StaffAccessPanel: React.FC<StaffAccessPanelProps> = ({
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
  const activeShopName = autoSync.membership?.shop_name || settings.firmName;

  const handleGenerateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) {
      onNotify('Only the Shop Owner can generate invite codes.');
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
        `Generated 6-char ${SHOP_ROLE_LABELS[created.role].en} invite code: ${created.code} (${
          created.single_use ? 'Single-Use' : 'Multi-Use'
        }).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate invite code.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyCode = async (inv: ShopInviteCode) => {
    try {
      await navigator.clipboard.writeText(inv.code);
      setCopiedId(inv.id);
      setTimeout(() => setCopiedId(null), 1800);
      onNotify(`Copied invite code ${inv.code} to clipboard.`);
    } catch {
      onNotify(`Invite code: ${inv.code}`);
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
      onNotify(`Invite code ${inv.code} revoked.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to revoke code.');
    }
  };

  const handleTogglePermission = async (
    member: ShopMembership,
    key: keyof ShopMemberPermissions
  ) => {
    if (!isOwner) return;
    if (member.role === 'OWNER') {
      onNotify('Owner retains full permissions.');
      return;
    }
    setBusyMemberId(member.member_id);
    try {
      const nextVal = !member.permissions[key];
      await updateShopMemberPermissions(member, { [key]: nextVal });
      onNotify(
        `Updated ${member.display_name || member.email}: ${key} ${nextVal ? 'ENABLED' : 'DISABLED'}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update permission.');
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
          ? `Restored shop access for ${member.email}.`
          : `Revoked shop access immediately for ${member.email}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update staff access.');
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
          <span>Staff &amp; Counter Access — Unlimited Invite Codes &amp; Live Permissions</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={autoSync.openOnboardingModal}
            className="h-[28px] px-2.5 rounded border border-[#CBD5E1] bg-slate-50 hover:bg-slate-100 text-slate-800 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <Store className="w-3.5 h-3.5 text-[#D97706]" />
            <span>Create / Join Shop</span>
          </button>
          <button
            type="button"
            onClick={() => void autoSync.refreshShopTeam()}
            className="h-[28px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
            title="Refresh staff list & invite codes"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Role Summary Banner for non-Owner staff */}
      {!isOwner && (
        <div className="px-3 py-2 rounded bg-slate-50 border border-[#CBD5E1] text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#047857]" />
            <span>
              Your Role: <strong>{SHOP_ROLE_LABELS[shopRole].en}</strong>
              {autoSync.membership?.device_prefix && (
                <span className="ml-2 font-mono text-[11px] px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1]">
                  Prefix: {autoSync.membership.device_prefix}
                </span>
              )}
            </span>
          </div>
          <span className="text-[11px] text-slate-500">
            {canViewStaff
              ? 'Manager view: You can inspect the staff roster. Only Owner can generate invite codes or revoke access.'
              : 'Permissions are controlled live by your Shop Owner.'}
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
                Staff Role
              </label>
              <select
                id="invite-role-select"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as Exclude<ShopRole, 'OWNER'>)}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded font-medium"
              >
                <option value="COUNTER_OPERATOR">Counter Operator (POS &amp; Cash)</option>
                <option value="ACCOUNTANT">Accountant (Full Books &amp; GST)</option>
                <option value="MANAGER">Manager (Bills, Stock &amp; Parties)</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="invite-usage-select"
                className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1"
              >
                Code Type
              </label>
              <select
                id="invite-usage-select"
                value={singleUse ? 'single' : 'multi'}
                onChange={(e) => setSingleUse(e.target.value === 'single')}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded font-medium"
              >
                <option value="single">Single-Use (1 Staff)</option>
                <option value="multi">Multi-Use (Multiple Counters)</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="invite-label-input"
                className="block text-[10.5px] font-bold uppercase text-slate-600 mb-1"
              >
                Counter / Desk Note (Optional)
              </label>
              <input
                id="invite-label-input"
                type="text"
                maxLength={50}
                value={counterLabel}
                onChange={(e) => setCounterLabel(e.target.value)}
                placeholder="e.g. Counter 1 / CA Desk"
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
                <span>{generating ? 'Generating...' : 'Generate 6-Char Code'}</span>
              </button>
            </div>
          </form>

          {/* Generated Invite Codes List */}
          {autoSync.inviteCodes.length > 0 && (
            <div className="overflow-x-auto border border-[#CBD5E1] rounded">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[30px] text-[10.5px] uppercase text-slate-600">
                    <th className="text-left px-2.5 border-r border-[#CBD5E1]">Invite Code</th>
                    <th className="text-left px-2.5 border-r border-[#CBD5E1]">Role &amp; Label</th>
                    <th className="text-center px-2 border-r border-[#CBD5E1]">Usage</th>
                    <th className="text-center px-2 border-r border-[#CBD5E1]">Status</th>
                    <th className="text-right px-2.5">Share / Action</th>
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
                          {SHOP_ROLE_LABELS[inv.role]?.en ?? inv.role}
                        </span>
                        {inv.label && (
                          <span className="ml-1.5 text-[11px] text-slate-500">· {inv.label}</span>
                        )}
                      </td>
                      <td className="px-2 text-center font-mono text-[11px] border-r border-[#CBD5E1]">
                        {inv.used_count} used · {inv.single_use ? 'Single' : 'Multi'}
                      </td>
                      <td className="px-2 text-center border-r border-[#CBD5E1]">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            inv.is_active
                              ? 'bg-[#ECFDF5] text-[#047857]'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {inv.is_active ? 'ACTIVE' : 'USED / REVOKED'}
                        </span>
                      </td>
                      <td className="px-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopyCode(inv)}
                            className="h-[26px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-[11px] font-semibold inline-flex items-center gap-1"
                            title="Copy 6-character code"
                          >
                            {copiedId === inv.id ? (
                              <Check className="w-3 h-3 text-[#047857]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedId === inv.id ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShareWhatsApp(inv)}
                            className="h-[26px] px-2 rounded bg-[#047857] hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            title="Share Invite Code on WhatsApp"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>WhatsApp</span>
                          </button>
                          {inv.is_active && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeCode(inv)}
                              className="h-[26px] px-2 rounded border border-red-200 bg-[#FEF2F2] hover:bg-red-100 text-[#B91C1C] text-[11px] font-semibold"
                            >
                              Revoke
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
            <span>Connected Shop Staff ({autoSync.shopMembers.length})</span>
            <span className="font-normal normal-case text-slate-500">
              {autoSync.isSupabaseConfigured
                ? 'Live permission changes push instantaneously via Supabase Realtime'
                : 'Local offline staff roster (syncs automatically when Supabase env vars are configured)'}
            </span>
          </div>

          <div className="overflow-x-auto border border-[#CBD5E1] rounded">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[32px] text-[10.5px] uppercase text-slate-600">
                  <th className="text-left px-2.5 border-r border-[#CBD5E1]">Staff / @gmail.com</th>
                  <th className="text-center px-2 border-r border-[#CBD5E1]">Role &amp; Prefix</th>
                  {PERMISSION_COLUMNS.map((col) => (
                    <th key={col.key} className="text-center px-2 border-r border-[#CBD5E1]">
                      {col.label}
                    </th>
                  ))}
                  {isOwner && <th className="text-center px-2">Access</th>}
                </tr>
              </thead>
              <tbody>
                {autoSync.shopMembers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 8 : 7}
                      className="px-3 py-4 text-center text-slate-500 text-xs"
                    >
                      No staff members joined yet. Generate a 6-character invite code above and share it on WhatsApp so staff can sign in with their personal @gmail.com account.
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
                            {SHOP_ROLE_LABELS[member.role]?.en ?? member.role}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {member.device_prefix}
                          </div>
                        </td>
                        {PERMISSION_COLUMNS.map((col) => {
                          const enabled = Boolean(member.permissions?.[col.key]);
                          return (
                            <td
                              key={col.key}
                              className="px-2 text-center border-r border-[#CBD5E1]"
                            >
                              <input
                                type="checkbox"
                                aria-label={`${col.label} for ${member.email}`}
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
                                OWNER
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
                                    <span>Revoke Access</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3 h-3" />
                                    <span>Restore</span>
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
