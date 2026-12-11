import React, { useState } from 'react';
import { Building2, KeyRound, ShieldCheck, Store, Users, X } from 'lucide-react';
import type { GoogleUserProfile, ShopMembership } from '../types/models';
import { isValidInviteCodeFormat, normalizeInviteCode } from '../engine/rbac';

interface ShopOnboardingModalProps {
  profile: GoogleUserProfile | null;
  isSupabaseConfigured: boolean;
  defaultShopName?: string;
  canDismiss?: boolean;
  onCreateShop: (shopName: string) => Promise<ShopMembership>;
  onJoinShop: (code: string, displayName?: string) => Promise<ShopMembership>;
  onComplete: (membership: ShopMembership) => void;
  onDismiss?: () => void;
}

export const ShopOnboardingModal: React.FC<ShopOnboardingModalProps> = ({
  profile,
  isSupabaseConfigured,
  defaultShopName,
  canDismiss = true,
  onCreateShop,
  onJoinShop,
  onComplete,
  onDismiss,
}) => {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [shopName, setShopName] = useState(
    defaultShopName && defaultShopName !== 'My Business' ? defaultShopName : ''
  );
  const [inviteCode, setInviteCode] = useState('');
  const [displayName, setDisplayName] = useState(profile?.name || '');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const clean = shopName.trim();
    if (!clean) {
      setErrorMsg('Please enter your Shop Name to continue.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await onCreateShop(clean);
      onComplete(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create shop.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanCode = normalizeInviteCode(inviteCode);
    if (!isValidInviteCodeFormat(cleanCode)) {
      setErrorMsg('Enter the exact 6-character invite code shared by your Shop Owner.');
      return;
    }
    setSubmitting(true);
    try {
      const joined = await onJoinShop(cleanCode, displayName.trim() || profile?.name || '');
      onComplete(joined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid or expired invite code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shop-onboarding-title"
    >
      <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded shadow-xl overflow-hidden">
        {/* Deep Slate Navy Header */}
        <div className="bg-[#0F172A] text-[#F8FAFC] px-4 py-3 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Store className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 id="shop-onboarding-title" className="text-sm font-bold tracking-tight truncate">
                Welcome to KhataPanna Shop Account
              </h2>
              {profile?.email && (
                <div className="text-[10.5px] font-mono text-slate-300 truncate">
                  Signed in as {profile.email}
                </div>
              )}
            </div>
          </div>
          {canDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close Shop Onboarding"
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Two-Option Selector */}
        <div className="grid grid-cols-2 border-b border-[#CBD5E1] bg-slate-50">
          <button
            type="button"
            onClick={() => {
              setMode('create');
              setErrorMsg('');
            }}
            className={`px-3 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
              mode === 'create'
                ? 'bg-white text-[#0F172A] border-[#D97706]'
                : 'text-slate-600 border-transparent hover:bg-slate-100'
            }`}
          >
            <Building2 className="w-3.5 h-3.5 text-[#047857]" />
            <span>Create My Shop (Owner)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('join');
              setErrorMsg('');
            }}
            className={`px-3 py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
              mode === 'join'
                ? 'bg-white text-[#0F172A] border-[#D97706]'
                : 'text-slate-600 border-transparent hover:bg-slate-100'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 text-[#D97706]" />
            <span>Join Shop with Code (Staff)</span>
          </button>
        </div>

        {mode === 'create' ? (
          <form onSubmit={handleCreateSubmit} className="p-4 space-y-3 text-xs">
            <p className="text-slate-600 leading-relaxed">
              Start as <strong className="text-slate-900">Shop Owner</strong> with full access to Rokad Panna, GST &amp; Final A/c, and unlimited staff invite codes.
            </p>

            <div>
              <label
                htmlFor="onboarding-shop-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Shop / Firm Name <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="onboarding-shop-name"
                type="text"
                required
                autoFocus
                maxLength={120}
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="e.g. Shree Balaji Hardware & Paints"
                className="w-full h-[36px] px-2.5 text-xs bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            {!isSupabaseConfigured && (
              <div className="px-2.5 py-2 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[11px]">
                Offline local mode active: Shop name saves immediately to Dexie.js. Configure Supabase env vars when ready for cloud sync.
              </div>
            )}

            {errorMsg && (
              <div className="px-2.5 py-1.5 rounded bg-[#FEF2F2] border border-red-300 text-[#B91C1C] text-[11px] font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="pt-1 flex items-center justify-end gap-2">
              {canDismiss && onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  className="h-[34px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="h-[34px] px-4 rounded bg-[#047857] hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{submitting ? 'Creating Shop...' : 'Create Shop & Open Rokad Panna'}</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleJoinSubmit} className="p-4 space-y-3 text-xs">
            <p className="text-slate-600 leading-relaxed">
              Enter the <strong className="text-slate-900">6-character invite code</strong> generated by your Shop Owner. Your role, counter bill prefix, and live shop items/parties will sync automatically.
            </p>

            <div>
              <label
                htmlFor="onboarding-invite-code"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                6-Character Owner Invite Code <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="onboarding-invite-code"
                type="text"
                required
                autoFocus
                maxLength={6}
                value={inviteCode}
                onChange={(e) => setInviteCode(normalizeInviteCode(e.target.value))}
                placeholder="e.g. K7M4P9"
                className="w-full h-[38px] px-3 text-base font-mono font-bold tracking-[0.25em] uppercase text-center bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            <div>
              <label
                htmlFor="onboarding-staff-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Your Name (Printed on Counter Audit Log)
              </label>
              <input
                id="onboarding-staff-name"
                type="text"
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Ramesh (Counter 1)"
                className="w-full h-[34px] px-2.5 text-xs bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            {errorMsg && (
              <div className="px-2.5 py-1.5 rounded bg-[#FEF2F2] border border-red-300 text-[#B91C1C] text-[11px] font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="pt-1 flex items-center justify-end gap-2">
              {canDismiss && onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  className="h-[34px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="h-[34px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5 text-amber-400" />
                <span>{submitting ? 'Joining Shop...' : 'Redeem Code & Sync Shop'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
