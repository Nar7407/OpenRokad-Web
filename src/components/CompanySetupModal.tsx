import React, { useMemo, useState } from 'react';
import { Building2, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import type { CompanySettings, Language, ShopMembership } from '../types/models';
import { validateAndLookupGstin } from '../engine/erpEngines';
import { formatFinancialYear, INDIAN_STATES, tr, translateStateName } from '../i18n/translations';

export interface OwnerCompanySetupPayload {
  shopName: string;
  gstin: string;
  stateCode: string;
  stateName: string;
  financialYear: string;
  openingCashBalance: number;
}

interface CompanySetupModalProps {
  lang?: Language;
  settings: CompanySettings;
  isSupabaseConfigured: boolean;
  onCreateOwnerShop: (payload: OwnerCompanySetupPayload) => Promise<ShopMembership>;
  onComplete: (membership: ShopMembership) => void;
  onBack?: () => void;
}

const FINANCIAL_YEARS = ['FY 2025-26', 'FY 2026-27', 'FY 2027-28'];

export const CompanySetupModal: React.FC<CompanySetupModalProps> = ({
  lang = 'en',
  settings,
  isSupabaseConfigured,
  onCreateOwnerShop,
  onComplete,
  onBack,
}) => {
  const [shopName, setShopName] = useState(
    settings.firmName === 'My Business' ? '' : settings.firmName
  );
  const [gstin, setGstin] = useState(settings.gstin || '');
  const [stateCode, setStateCode] = useState(settings.stateCode || '08');
  const [financialYear, setFinancialYear] = useState(
    settings.financialYear || 'FY 2026-27'
  );
  const [openingCash, setOpeningCash] = useState(
    settings.openingCashBalance ? String(settings.openingCashBalance) : '0'
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const gstinCheck = useMemo(() => {
    const trimmed = gstin.trim();
    if (!trimmed) return null;
    return validateAndLookupGstin(trimmed);
  }, [gstin]);

  const handleGstinChange = (val: string) => {
    const upper = val.toUpperCase().slice(0, 15);
    setGstin(upper);
    if (upper.length >= 2) {
      const st = INDIAN_STATES.find((s) => s.code === upper.slice(0, 2));
      if (st) setStateCode(st.code);
    }
  };

  const commitOwnerShop = async (isSkip: boolean) => {
    setErrorMsg('');
    setSaving(true);
    try {
      const cleanName = shopName.trim() || (isSkip ? 'My Shop' : 'My Business');
      const cleanGstin = isSkip ? '' : gstin.trim().toUpperCase();
      const stateObj = INDIAN_STATES.find((s) => s.code === stateCode);
      const stateName = stateObj?.name ?? settings.stateName;
      const openCashNum = isSkip ? 0 : Math.max(0, Number(openingCash) || 0);

      const membership = await onCreateOwnerShop({
        shopName: cleanName,
        gstin: cleanGstin,
        stateCode,
        stateName,
        financialYear,
        openingCashBalance: openCashNum,
      });
      onComplete(membership);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : tr(lang, 'Unable to create shop.', 'दुकान बनाई नहीं जा सकी।')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await commitOwnerShop(false);
  };

  const handleSkip = async () => {
    await commitOwnerShop(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="company-setup-title"
      data-onboarding-state="OWNER_COMPANY_SETUP"
    >
      <form
        onSubmit={handleSave}
        className="w-full max-w-md bg-white border border-[#CBD5E1] rounded shadow-xl overflow-hidden"
      >
        {/* Deep Slate Navy Header */}
        <div className="bg-[#0F172A] text-[#F8FAFC] px-4 py-3 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-amber-400" />
            <h1 id="company-setup-title" className="text-sm font-bold tracking-tight">
              {tr(lang, 'Company Setup — Create My Shop (Owner)', 'फर्म सेटअप — नई दुकान बनाएँ (मालिक)')}
            </h1>
          </div>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300">
            {isSupabaseConfigured
              ? tr(lang, 'Owner · Sync', 'मालिक · सिंक')
              : tr(lang, 'Owner · Offline', 'मालिक · ऑफ़लाइन')}
          </span>
        </div>

        {/* Compact Form Body */}
        <div className="p-4 space-y-3 text-xs">
          <p className="text-slate-600 leading-relaxed">
            {lang === 'hi' ? (
              <>
                आपकी बही <strong className="font-mono text-slate-900">₹0.00</strong> से स्वच्छ शुरू होती है और सभी जीएसटी दरें व मानक खाते पहले से तैयार हैं। नीचे अपने व्यवसाय का विवरण दर्ज करें।
              </>
            ) : (
              <>
                Your books start at <strong className="font-mono text-slate-900">₹0.00</strong> with pre-configured GST/RCM tax slabs and standard system account heads. Enter your business details below.
              </>
            )}
          </p>

          <div>
            <label htmlFor="setup-shop-name" className="block text-[11px] font-semibold text-slate-700 mb-1">
              {tr(lang, 'Shop / Firm Name', 'दुकान / फर्म का नाम')} <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="setup-shop-name"
              type="text"
              required
              autoFocus
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder={tr(lang, 'e.g. Sharma Trading Co.', 'जैसे: शर्मा ट्रेडिंग कंपनी')}
              className="w-full h-[34px] px-2.5 text-xs bg-white border border-[#CBD5E1] rounded"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="setup-gstin" className="block text-[11px] font-semibold text-slate-700 mb-1">
                {tr(lang, 'GSTIN', 'जीएसटीआईएन')}{' '}
                <span className="text-slate-400 font-normal">{tr(lang, '(Optional)', '(वैकल्पिक)')}</span>
              </label>
              <input
                id="setup-gstin"
                type="text"
                maxLength={15}
                value={gstin}
                onChange={(e) => handleGstinChange(e.target.value)}
                placeholder={tr(lang, '15-digit GSTIN', '15-अंकीय जीएसटीआईएन')}
                className="w-full h-[34px] px-2.5 text-xs font-mono uppercase bg-white border border-[#CBD5E1] rounded"
              />
              {gstinCheck && (
                <div
                  className={`mt-1 flex items-center gap-1 text-[10px] font-medium ${
                    gstinCheck.valid && gstinCheck.checksumOk
                      ? 'text-[#047857]'
                      : 'text-amber-700'
                  }`}
                >
                  {gstinCheck.valid && gstinCheck.checksumOk ? (
                    <>
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {tr(lang, 'Valid', 'मान्य')} · {translateStateName(lang, gstinCheck.stateName)}
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{tr(lang, gstinCheck.error || 'Invalid GSTIN', 'अमान्य जीएसटीआईएन')}</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="setup-state" className="block text-[11px] font-semibold text-slate-700 mb-1">
                {tr(lang, 'State (Place of Supply)', 'राज्य (आपूर्ति स्थान)')}
              </label>
              <select
                id="setup-state"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} — {lang === 'hi' ? st.nameHi : st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="setup-fy" className="block text-[11px] font-semibold text-slate-700 mb-1">
                {tr(lang, 'Financial Year', 'वित्तीय वर्ष')}
              </label>
              <select
                id="setup-fy"
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded"
              >
                {FINANCIAL_YEARS.map((fy) => (
                  <option key={fy} value={fy}>
                    {formatFinancialYear(lang, fy)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="setup-opening-cash" className="block text-[11px] font-semibold text-slate-700 mb-1">
                {tr(lang, 'Opening Cash Balance (₹)', 'प्रारंभिक रोकड़ शेष (₹)')}
              </label>
              <input
                id="setup-opening-cash"
                type="number"
                step="0.01"
                min="0"
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                placeholder="0.00"
                className="w-full h-[34px] px-2.5 text-xs font-mono tabular-nums text-right bg-white border border-[#CBD5E1] rounded"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="px-2.5 py-1.5 rounded bg-[#FEF2F2] border border-red-300 text-[#B91C1C] text-[11px] font-semibold">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-[#CBD5E1] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {onBack && (
              <button
                type="button"
                disabled={saving}
                onClick={onBack}
                className="h-[32px] px-2.5 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>{tr(lang, 'Back', 'वापस')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={handleSkip}
              className="h-[32px] px-2.5 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium"
            >
              {tr(lang, 'Skip', 'छोड़ें')}
            </button>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="h-[32px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold"
          >
            {saving
              ? tr(lang, 'Creating Shop...', 'दुकान बन रही है...')
              : tr(lang, 'Start Clean Ledger', 'स्वच्छ बही शुरू करें')}
          </button>
        </div>
      </form>
    </div>
  );
};
