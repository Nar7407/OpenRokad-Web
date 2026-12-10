import React, { useMemo, useState } from 'react';
import { Building2, CheckCircle2, AlertCircle } from 'lucide-react';
import type { CompanySettings } from '../types/models';
import { saveSettings } from '../db/database';
import { validateAndLookupGstin } from '../engine/erpEngines';
import { INDIAN_STATES } from '../i18n/translations';

interface CompanySetupModalProps {
  settings: CompanySettings;
  onComplete: () => void;
}

const FINANCIAL_YEARS = ['FY 2025-26', 'FY 2026-27', 'FY 2027-28'];

export const CompanySetupModal: React.FC<CompanySetupModalProps> = ({
  settings,
  onComplete,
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanName = shopName.trim() || 'My Business';
      const cleanGstin = gstin.trim().toUpperCase();
      const stateObj = INDIAN_STATES.find((s) => s.code === stateCode);
      const stateName = stateObj?.name ?? settings.stateName;
      const openCashNum = Math.max(0, Number(openingCash) || 0);

      const updatedFirms = settings.firms.map((f) =>
        f.id === settings.activeFirmId
          ? {
              ...f,
              firmName: cleanName,
              firmNameHi: cleanName,
              gstin: cleanGstin,
              financialYear,
              stateCode,
              stateName,
            }
          : f
      );

      await saveSettings({
        ...settings,
        firmName: cleanName,
        firmNameHi: cleanName,
        gstin: cleanGstin,
        financialYear,
        stateCode,
        stateName,
        openingCashBalance: openCashNum,
        firms: updatedFirms,
        setupCompleted: true,
      });
      onComplete();
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    setSaving(true);
    try {
      await saveSettings({
        ...settings,
        openingCashBalance: 0,
        setupCompleted: true,
      });
      onComplete();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="company-setup-title"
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
              Company Setup — Start Clean Ledger
            </h1>
          </div>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300">
            100% Offline
          </span>
        </div>

        {/* Compact Form Body */}
        <div className="p-4 space-y-3 text-xs">
          <p className="text-slate-600 leading-relaxed">
            Your books start at <strong className="font-mono text-slate-900">₹0.00</strong> with pre-configured GST/RCM tax slabs and standard system account heads. Enter your business details below.
          </p>

          <div>
            <label htmlFor="setup-shop-name" className="block text-[11px] font-semibold text-slate-700 mb-1">
              Shop / Firm Name <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              id="setup-shop-name"
              type="text"
              required
              autoFocus
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="e.g. Sharma Trading Co."
              className="w-full h-[34px] px-2.5 text-xs bg-white border border-[#CBD5E1] rounded"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="setup-gstin" className="block text-[11px] font-semibold text-slate-700 mb-1">
                GSTIN <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <input
                id="setup-gstin"
                type="text"
                maxLength={15}
                value={gstin}
                onChange={(e) => handleGstinChange(e.target.value)}
                placeholder="15-digit GSTIN"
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
                      <span>Valid · {gstinCheck.stateName}</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{gstinCheck.error}</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="setup-state" className="block text-[11px] font-semibold text-slate-700 mb-1">
                State (Place of Supply)
              </label>
              <select
                id="setup-state"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} — {st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="setup-fy" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Financial Year
              </label>
              <select
                id="setup-fy"
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded"
              >
                {FINANCIAL_YEARS.map((fy) => (
                  <option key={fy} value={fy}>
                    {fy}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="setup-opening-cash" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Opening Cash Balance (₹)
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
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-[#CBD5E1] flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSkip}
            className="h-[32px] px-2.5 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium"
          >
            Start with ₹0.00
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-[32px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold"
          >
            {saving ? 'Saving...' : 'Save & Open Ledger'}
          </button>
        </div>
      </form>
    </div>
  );
};
