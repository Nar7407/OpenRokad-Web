import React, { useState } from 'react';
import { ArrowRight, Building2, KeyRound, Store, Users, X } from 'lucide-react';
import type { GoogleUserProfile, Language, ShopMembership } from '../types/models';
import { isValidInviteCodeFormat, normalizeInviteCode } from '../engine/rbac';
import { t, tr } from '../i18n/translations';

interface ShopOnboardingModalProps {
  lang?: Language;
  profile: GoogleUserProfile | null;
  isSupabaseConfigured: boolean;
  canDismiss?: boolean;
  onChooseCreateOwnerShop: () => void;
  onJoinShop: (code: string, displayName?: string) => Promise<ShopMembership>;
  onJoinedSuccess: (membership: ShopMembership) => void;
  onDismiss?: () => void;
}

export const ShopOnboardingModal: React.FC<ShopOnboardingModalProps> = ({
  lang = 'en',
  profile,
  isSupabaseConfigured,
  canDismiss = true,
  onChooseCreateOwnerShop,
  onJoinShop,
  onJoinedSuccess,
  onDismiss,
}) => {
  const [step, setStep] = useState<'choice' | 'join_form'>('choice');
  const [inviteCode, setInviteCode] = useState('');
  const [displayName, setDisplayName] = useState(profile?.name || '');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanCode = normalizeInviteCode(inviteCode);
    if (!isValidInviteCodeFormat(cleanCode)) {
      setErrorMsg(
        tr(
          lang,
          'Enter the exact 6-character invite code shared by your Shop Owner.',
          'कृपया दुकान मालिक द्वारा दिया गया सही 6-अक्षर आमंत्रण कोड दर्ज करें।'
        )
      );
      return;
    }
    setSubmitting(true);
    try {
      const joined = await onJoinShop(cleanCode, displayName.trim() || profile?.name || '');
      onJoinedSuccess(joined);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr(lang, 'Invalid or expired invite code.', 'आमंत्रण कोड अमान्य या समाप्त हो चुका है।')
      );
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
      data-onboarding-state="NEEDS_SHOP_CHOICE"
    >
      <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded shadow-xl overflow-hidden">
        {/* Deep Slate Navy Header */}
        <div className="bg-[#0F172A] text-[#F8FAFC] px-4 py-3 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Store className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 id="shop-onboarding-title" className="text-sm font-bold tracking-tight truncate">
                {step === 'choice'
                  ? tr(lang, 'Choose Your Shop Role', 'अपनी दुकान की भूमिका चुनें')
                  : tr(lang, "Join Shop with Owner's Code", 'मालिक के कोड से दुकान से जुड़ें')}
              </h2>
              {profile?.email && (
                <div className="text-[10.5px] font-mono text-slate-300 truncate">
                  {tr(lang, 'Signed in as', 'साइन-इन खाता:')} {profile.email}
                </div>
              )}
            </div>
          </div>
          {canDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t(lang, 'close')}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {step === 'choice' ? (
          <div className="p-4 space-y-3 text-xs">
            <p className="text-slate-600 leading-relaxed">
              {lang === 'hi' ? (
                <>
                  क्या आप <strong className="text-slate-900">मालिक</strong> के रूप में नई दुकान शुरू कर रहे हैं, या आमंत्रण कोड से मौजूदा दुकान से जुड़ रहे हैं?
                </>
              ) : (
                <>
                  Are you setting up a new shop as the <strong className="text-slate-900">Owner</strong>, or joining an existing shop counter with an invite code?
                </>
              )}
            </p>

            {/* Option 1: Create My Shop (Owner) */}
            <button
              type="button"
              onClick={onChooseCreateOwnerShop}
              className="w-full text-left p-3 rounded border border-[#CBD5E1] bg-white hover:bg-[#ECFDF5]/60 hover:border-[#047857] transition-colors flex items-center justify-between gap-3 group"
            >
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded bg-[#ECFDF5] border border-emerald-200 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 text-[#047857]" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {tr(lang, 'Create My Shop (Owner)', 'मेरी दुकान बनाएँ (मालिक)')}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {tr(
                      lang,
                      'Configure shop name, GSTIN, financial year & opening cash to start a clean ledger.',
                      'स्वच्छ बही-खाता शुरू करने हेतु फर्म का नाम, जीएसटीआईएन, वित्तीय वर्ष और प्रारंभिक रोकड़ सेट करें।'
                    )}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#047857] shrink-0" />
            </button>

            {/* Option 2: Join Shop with Owner's Code (Staff) */}
            <button
              type="button"
              onClick={() => {
                setStep('join_form');
                setErrorMsg('');
              }}
              className="w-full text-left p-3 rounded border border-[#CBD5E1] bg-white hover:bg-amber-50/70 hover:border-[#D97706] transition-colors flex items-center justify-between gap-3 group"
            >
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4 text-[#D97706]" />
                </div>
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {tr(lang, "Join Shop with Owner's Code (Staff)", 'मालिक के कोड से दुकान से जुड़ें (कर्मचारी)')}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {tr(
                      lang,
                      "Enter your Owner's 6-character code to sync shop items, parties & counter prefix directly.",
                      'दुकान के माल, पार्टी खाते व काउंटर उपसर्ग को सीधे सिंक करने हेतु 6-अक्षर का कोड दर्ज करें।'
                    )}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#D97706] shrink-0" />
            </button>

            {!isSupabaseConfigured && (
              <div className="px-2.5 py-2 rounded bg-slate-50 border border-[#CBD5E1] text-slate-600 text-[11px]">
                {tr(
                  lang,
                  'Offline local mode active: You can test both Owner setup and locally generated 6-character invite codes right on this device.',
                  'ऑफ़लाइन स्थानीय मोड सक्रिय है: आप इसी डिवाइस पर मालिक सेटअप और स्थानीय आमंत्रण कोड का उपयोग कर सकते हैं।'
                )}
              </div>
            )}

            {canDismiss && onDismiss && (
              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={onDismiss}
                  className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                >
                  {t(lang, 'cancel')}
                </button>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleJoinSubmit} className="p-4 space-y-3 text-xs">
            <p className="text-slate-600 leading-relaxed">
              {tr(
                lang,
                'Enter the 6-character invite code shared by your Shop Owner. Your role, counter bill prefix, shop name, items, parties, and vouchers will sync directly to Rokad Panna.',
                'दुकान मालिक द्वारा दिया गया 6-अक्षर आमंत्रण कोड दर्ज करें। आपकी भूमिका, बिल उपसर्ग, माल, पार्टी खाते और वाउचर सीधे रोकड़ पन्ना में सिंक हो जाएँगे।'
              )}
            </p>

            <div>
              <label
                htmlFor="onboarding-invite-code"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                {tr(lang, '6-Character Owner Invite Code', '6-अक्षर मालिक आमंत्रण कोड')} <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                id="onboarding-invite-code"
                type="text"
                required
                autoFocus
                maxLength={6}
                value={inviteCode}
                onChange={(e) => setInviteCode(normalizeInviteCode(e.target.value))}
                placeholder={tr(lang, 'e.g. K7M4P9', 'जैसे: K7M4P9')}
                className="w-full h-[38px] px-3 text-base font-mono font-bold tracking-[0.25em] uppercase text-center bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            <div>
              <label
                htmlFor="onboarding-staff-name"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                {tr(lang, 'Your Name (Printed on Counter Audit Log)', 'आपका नाम (काउंटर रिकॉर्ड हेतु)')}
              </label>
              <input
                id="onboarding-staff-name"
                type="text"
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={tr(lang, 'e.g. Ramesh (Counter 1)', 'जैसे: रमेश (काउंटर 1)')}
                className="w-full h-[34px] px-2.5 text-xs bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            {errorMsg && (
              <div className="px-2.5 py-1.5 rounded bg-[#FEF2F2] border border-red-300 text-[#B91C1C] text-[11px] font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="pt-1 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setStep('choice');
                  setErrorMsg('');
                }}
                className="h-[34px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                {tr(lang, 'Back', 'वापस')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-[34px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {submitting
                    ? tr(lang, 'Joining Shop...', 'दुकान से जुड़ रहे हैं...')
                    : tr(lang, 'Redeem Code & Sync Shop', 'कोड लागू करें व सिंक करें')}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
