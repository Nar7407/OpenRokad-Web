import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, PackagePlus, ShieldAlert, UserPlus, X } from 'lucide-react';
import type { Godown, InventoryItem, Language, Party, PartyRole } from '../types/models';
import { generateId, saveItem, saveParty } from '../db/database';
import { validateAndLookupGstin } from '../engine/erpEngines';
import { INDIAN_STATES } from '../i18n/translations';
import { handleCounterKeyboardNav } from '../utils/keyboardNav';

interface QuickPartyModalProps {
  lang: Language;
  defaultRole?: PartyRole;
  defaultStateCode: string;
  initialName?: string;
  onClose: () => void;
  onCreated: (party: Party) => void;
}

export const QuickPartyModal: React.FC<QuickPartyModalProps> = ({
  lang,
  defaultRole = 'customer',
  defaultStateCode,
  initialName = '',
  onClose,
  onCreated,
}) => {
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [nameHi, setNameHi] = useState('');
  const [alias, setAlias] = useState('');
  const [role, setRole] = useState<PartyRole>(defaultRole);
  const [gstin, setGstin] = useState('');
  const [stateCode, setStateCode] = useState(defaultStateCode || '08');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [area, setArea] = useState('');
  const [creditDays, setCreditDays] = useState('15');
  const [monthlyInterestRate, setMonthlyInterestRate] = useState('1.5');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const gstCheck = gstin.trim() ? validateAndLookupGstin(gstin) : null;

  const handleGstinChange = (raw: string) => {
    const up = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 15);
    setGstin(up);
    if (up.length >= 2) {
      const st = INDIAN_STATES.find((s) => s.code === up.slice(0, 2));
      if (st) setStateCode(st.code);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const st = INDIAN_STATES.find((s) => s.code === stateCode);
      const party: Party = {
        id: generateId('pty'),
        name: name.trim(),
        nameHi: nameHi.trim() || name.trim(),
        alias: alias.trim(),
        role,
        phone: phone.trim(),
        whatsapp: phone.trim(),
        gstin: gstin.trim().toUpperCase(),
        dealerType: gstCheck?.valid ? 'Regular' : 'Unregistered',
        stateCode: stateCode || '08',
        stateName: st?.name ?? 'Rajasthan',
        city: city.trim(),
        area: area.trim(),
        areaOrRoute: area.trim() || city.trim(),
        accountHead:
          role === 'supplier'
            ? 'Sundry Creditors'
            : role === 'expense_ledger'
              ? 'Indirect Expenses'
              : role === 'bank'
                ? 'Bank Accounts'
                : 'Sundry Debtors',
        address: [area.trim(), city.trim(), st?.name].filter(Boolean).join(', '),
        creditLimitAmount: 0,
        creditLimitDays: Math.max(0, Number(creditDays) || 15),
        creditDays: Math.max(0, Number(creditDays) || 15),
        monthlyInterestRate: Math.max(0, Number(monthlyInterestRate) || 1.5),
        openingBalance: Number(openingBalance) || 0,
        updated_at: Date.now(),
      };
      await saveParty(party);
      onCreated(party);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="bg-white border border-slate-300 rounded w-full max-w-lg shadow-xl overflow-hidden">
        <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-amber-400" />
            <h3 className="text-[13px] font-bold">
              {lang === 'hi'
                ? 'नया खाता (Inline Naya Khata · Alt+C)'
                : 'Naya Khata — Quick Party / Ledger (Alt+C)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-0.5 rounded"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          onKeyDown={(e) => handleCounterKeyboardNav(e, formRef.current, onClose)}
          className="p-4 space-y-3"
        >
          <p className="text-[11px] text-slate-500">
            Creates a new ledger without losing your current bill or Rokad entry. Press{' '}
            <kbd className="px-1 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono text-[10px]">
              Enter
            </kbd>{' '}
            to advance fields.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Party / Account Name *
              </label>
              <input
                ref={nameRef}
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Maheshwari Kirana Store"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Hindi Name (हिन्दी नाम)
              </label>
              <input
                type="text"
                value={nameHi}
                onChange={(e) => setNameHi(e.target.value)}
                placeholder="Optional Devanagari name"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Ledger Role / Group
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as PartyRole)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12.5px] bg-white"
              >
                <option value="customer">Customer (ग्राहक / Sundry Debtor)</option>
                <option value="supplier">Supplier (व्यापारी / Sundry Creditor)</option>
                <option value="both">Both (Customer + Supplier)</option>
                <option value="expense_ledger">Expense Ledger (खर्च खाता)</option>
                <option value="bank">Bank / UPI Ledger (बैंक खाता)</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Short Alias / Bazaar Code
              </label>
              <input
                type="text"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                placeholder="e.g. MKS"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                GSTIN (Auto-Validates &amp; Detects State)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => handleGstinChange(e.target.value)}
                  placeholder="15-char GSTIN (optional)"
                  className="flex-1 h-[34px] px-2.5 border border-slate-300 rounded font-mono text-[12.5px] uppercase"
                />
                {gstCheck && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 h-[34px] rounded border text-[11px] font-semibold ${
                      gstCheck.valid
                        ? 'bg-[#ECFDF5] border-emerald-300 text-[#047857]'
                        : 'bg-[#FEF2F2] border-red-300 text-[#B91C1C]'
                    }`}
                  >
                    {gstCheck.valid ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {gstCheck.stateCode}-{gstCheck.stateName}
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Check GSTIN
                      </>
                    )}
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                State
              </label>
              <select
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12.5px] bg-white"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} — {st.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Phone / WhatsApp
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded font-mono text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                City / Town (Route)
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Jaipur"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Market Area / Mandi
              </label>
              <input
                type="text"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="e.g. Johari Bazar"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Credit Days (Default 15d)
              </label>
              <input
                type="number"
                min="0"
                value={creditDays}
                onChange={(e) => setCreditDays(e.target.value)}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Byaj Rate (%/Mo · Default 1.5%)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={monthlyInterestRate}
                onChange={(e) => setMonthlyInterestRate(e.target.value)}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Opening Balance ₹ (+ Lena / Receivable, − Dena / Payable)
              </label>
              <input
                type="number"
                step="0.01"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-[34px] px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[12px] font-semibold text-slate-700"
            >
              Cancel (Esc)
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="h-[34px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 text-white text-[12px] font-bold"
            >
              {saving ? 'Saving…' : 'Save & Select Khata'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface QuickItemModalProps {
  lang: Language;
  godowns: Godown[];
  onClose: () => void;
  onCreated: (item: InventoryItem) => void;
}

export const QuickItemModal: React.FC<QuickItemModalProps> = ({
  lang,
  godowns,
  onClose,
  onCreated,
}) => {
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [hsnCode, setHsnCode] = useState('');
  const [primaryUnit, setPrimaryUnit] = useState('BAG');
  const [secondaryUnit, setSecondaryUnit] = useState('KG');
  const [conversionFactor, setConversionFactor] = useState('1');
  const [gstPercent, setGstPercent] = useState('5');
  const [costPrice, setCostPrice] = useState('0');
  const [wholesaleRate, setWholesaleRate] = useState('0');
  const [semiWholesaleRate, setSemiWholesaleRate] = useState('0');
  const [retailRate, setRetailRate] = useState('0');
  const [mrp, setMrp] = useState('0');
  const [openingStock, setOpeningStock] = useState('0');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const defaultGdw = godowns.find((g) => g.isDefault)?.id ?? godowns[0]?.id ?? 'gdw_main';
      const openQty = Number(openingStock) || 0;
      const whsl = Number(wholesaleRate) || 0;
      const semi = Number(semiWholesaleRate) || whsl;
      const rtl = Number(retailRate) || semi;
      const mrpNum = Number(mrp) || rtl;
      const costNum = Number(costPrice) || 0;

      const item: InventoryItem = {
        id: generateId('itm'),
        name: name.trim(),
        nameHi: name.trim(),
        barcode: '',
        hsnCode: hsnCode.trim(),
        category: 'General',
        primaryUnit: primaryUnit.trim().toUpperCase() || 'PCS',
        secondaryUnit: secondaryUnit.trim().toUpperCase() || 'PCS',
        conversionFactor: Math.max(1, Number(conversionFactor) || 1),
        mrp: mrpNum,
        wholesaleRate: whsl,
        semiWholesaleRate: semi,
        retailRate: rtl,
        costPrice: costNum,
        marginPercent: costNum > 0 ? Math.round(((whsl - costNum) / costNum) * 100) : 0,
        gstPercent: Number(gstPercent) || 0,
        cessPercent: 0,
        reorderLevel: 5,
        openingStock: openQty,
        godownStock: { [defaultGdw]: openQty },
        batches: [],
        variants: [],
        updated_at: Date.now(),
      };
      await saveItem(item);
      onCreated(item);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="bg-white border border-slate-300 rounded w-full max-w-lg shadow-xl overflow-hidden">
        <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PackagePlus className="w-4 h-4 text-amber-400" />
            <h3 className="text-[13px] font-bold">
              {lang === 'hi'
                ? 'नया माल — Quick Item Master'
                : 'Naya Maal — Quick Item Master'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-0.5 rounded"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          onKeyDown={(e) => handleCounterKeyboardNav(e, formRef.current, onClose)}
          className="p-4 space-y-3"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="col-span-2 sm:col-span-3">
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Item / Product Name *
              </label>
              <input
                ref={nameRef}
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Basmati Rice 25kg Bag"
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                HSN Code
              </label>
              <input
                type="text"
                value={hsnCode}
                onChange={(e) => setHsnCode(e.target.value)}
                placeholder="1006"
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Primary Unit
              </label>
              <input
                type="text"
                value={primaryUnit}
                onChange={(e) => setPrimaryUnit(e.target.value)}
                placeholder="CTN / BAG"
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12px] uppercase"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Base / Sec Unit
              </label>
              <input
                type="text"
                value={secondaryUnit}
                onChange={(e) => setSecondaryUnit(e.target.value)}
                placeholder="PCS / KG"
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12px] uppercase"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                1 Pri = ? Sec
              </label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={conversionFactor}
                onChange={(e) => setConversionFactor(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                GST Slab %
              </label>
              <select
                value={gstPercent}
                onChange={(e) => setGstPercent(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono text-[12.5px] bg-white"
              >
                <option value="0">0%</option>
                <option value="5">5%</option>
                <option value="12">12%</option>
                <option value="18">18%</option>
                <option value="28">28%</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Wholesale ₹
              </label>
              <input
                type="number"
                step="0.01"
                value={wholesaleRate}
                onChange={(e) => setWholesaleRate(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Semi-Whsl ₹
              </label>
              <input
                type="number"
                step="0.01"
                value={semiWholesaleRate}
                onChange={(e) => setSemiWholesaleRate(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Retail ₹
              </label>
              <input
                type="number"
                step="0.01"
                value={retailRate}
                onChange={(e) => setRetailRate(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                MRP ₹
              </label>
              <input
                type="number"
                step="0.01"
                value={mrp}
                onChange={(e) => setMrp(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>

            <div className="col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Purchase / Cost Price ₹
              </label>
              <input
                type="number"
                step="0.01"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                Opening Stock ({secondaryUnit || 'Unit'})
              </label>
              <input
                type="number"
                step="0.01"
                value={openingStock}
                onChange={(e) => setOpeningStock(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded font-mono tabular-nums text-[12.5px]"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-[34px] px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[12px] font-semibold text-slate-700"
            >
              Cancel (Esc)
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="h-[34px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 text-white text-[12px] font-bold"
            >
              {saving ? 'Saving…' : 'Save & Use Item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
