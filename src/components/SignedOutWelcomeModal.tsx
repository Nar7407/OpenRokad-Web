import React from 'react';
import { BookOpen, HardDrive, KeyRound, ShieldCheck } from 'lucide-react';
import type { Language } from '../types/models';
import { tr } from '../i18n/translations';

interface SignedOutWelcomeModalProps {
  lang?: Language;
  isSupabaseConfigured: boolean;
  isSigningIn: boolean;
  authError: string;
  onSignInWithGoogle: () => Promise<void>;
  onContinueOffline: () => void;
  onOpenShopChoice: () => void;
}

export const SignedOutWelcomeModal: React.FC<SignedOutWelcomeModalProps> = ({
  lang = 'en',
  isSupabaseConfigured,
  isSigningIn,
  authError,
  onSignInWithGoogle,
  onContinueOffline,
  onOpenShopChoice,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="signed-out-welcome-title"
      data-onboarding-state="SIGNED_OUT"
    >
      <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded shadow-xl overflow-hidden">
        {/* Deep Slate Navy Header */}
        <div className="bg-[#0F172A] text-[#F8FAFC] px-4 py-3 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <h1 id="signed-out-welcome-title" className="text-sm font-bold tracking-tight">
                {tr(lang, 'KhataPanna — Open Rokad Ledger', 'खाता पन्ना — ओपन रोकड़ बही-खाता')}
              </h1>
              <div className="text-[10.5px] text-slate-300">
                {tr(
                  lang,
                  'Offline-First Indian Accounting, GST Billing & Live Shop Sync',
                  'ऑफ़लाइन भारतीय बही-खाता, जीएसटी बिलिंग और लाइव दुकान सिंक'
                )}
              </div>
            </div>
          </div>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-emerald-300">
            {tr(lang, '₹0.00 Clean', '₹0.00 स्वच्छ')}
          </span>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <p className="text-slate-600 leading-relaxed">
            {lang === 'hi' ? (
              <>
                अपनी दुकान बनाने या मालिक के 6-अक्षर आमंत्रण कोड से जुड़ने के लिए अपने निजी <strong className="text-slate-900">गूगल खाते</strong> से साइन-इन करें, या सीधे ऑफ़लाइन स्थानीय मोड में कार्य शुरू करें।
              </>
            ) : (
              <>
                Sign in with your personal <strong className="text-slate-900">@gmail.com</strong> account to create your shop or join an existing shop with your Owner&apos;s 6-character code, or start working right away in offline local mode.
              </>
            )}
          </p>

          {/* Primary Action: Sign in with Google */}
          <button
            type="button"
            disabled={isSigningIn}
            onClick={() => void onSignInWithGoogle()}
            className="w-full h-[38px] px-3 rounded bg-white hover:bg-slate-50 border border-[#CBD5E1] text-slate-900 font-semibold text-xs flex items-center justify-center gap-2 shadow-xs disabled:opacity-60"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45c-.28 1.49-1.12 2.75-2.38 3.6v2.99h3.85c2.25-2.07 3.57-5.13 3.57-8.62z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.85-2.99c-1.07.72-2.44 1.14-4.08 1.14-3.14 0-5.8-2.12-6.75-4.97H1.28v3.09C3.25 21.3 7.31 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.25 14.27A7.22 7.22 0 0 1 4.87 12c0-.79.14-1.56.38-2.27V6.64H1.28A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.28 5.36l3.97-3.09z"
              />
              <path
                fill="#EA4335"
                d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.7 1.28 6.64l3.97 3.09c.95-2.85 3.61-4.97 6.75-4.97z"
              />
            </svg>
            <span>
              {isSigningIn
                ? tr(lang, 'Redirecting to Google...', 'गूगल साइन-इन पर जा रहे हैं...')
                : tr(lang, 'Sign in with Google', 'गूगल साइन-इन')}
            </span>
          </button>

          {/* Secondary Action: Continue in Offline Local Mode */}
          <button
            type="button"
            onClick={onContinueOffline}
            className="w-full h-[36px] px-3 rounded bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs flex items-center justify-center gap-2"
          >
            <HardDrive className="w-3.5 h-3.5 text-amber-400" />
            <span>{tr(lang, 'Continue in Offline Local Mode', 'ऑफ़लाइन स्थानीय मोड में जारी रखें')}</span>
          </button>

          {!isSupabaseConfigured && (
            <div className="px-2.5 py-2 rounded bg-slate-50 border border-[#CBD5E1] text-slate-600 text-[11px] flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#047857] shrink-0 mt-0.5" />
              <span>
                {tr(
                  lang,
                  'Local database works 100% offline with zero setup. Configure cloud sync environment keys when ready for multi-device sync.',
                  'स्थानीय डेटाबेस बिना किसी सेटअप के 100% ऑफ़लाइन चलता है। बहु-उपकरण क्लाउड सिंक के लिए बाद में क्लाउड सेटिंग्स जोड़ सकते हैं।'
                )}
              </span>
            </div>
          )}

          {authError && (
            <div className="px-2.5 py-1.5 rounded bg-[#FEF2F2] border border-red-300 text-[#B91C1C] text-[11px] font-medium">
              {authError}
            </div>
          )}

          <div className="pt-1 border-t border-slate-200 flex items-center justify-between text-[11px]">
            <span className="text-slate-500">
              {tr(lang, 'Joining or setting up a shop now?', 'क्या अभी दुकान बनानी या जुड़नी है?')}
            </span>
            <button
              type="button"
              onClick={onOpenShopChoice}
              className="font-semibold text-[#047857] hover:underline inline-flex items-center gap-1"
            >
              <KeyRound className="w-3 h-3" />
              <span>{tr(lang, 'Create / Join Shop', 'दुकान बनाएँ / जुड़ें')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
