import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, PackagePlus, ShieldAlert, UserPlus, X } from 'lucide-react';
import type { Godown, InventoryItem, Language, Party, PartyRole } from '../types/models';
import { generateId, saveItem, saveParty } from '../db/database';
import { validateAndLookupGstin } from '../engine/erpEngines';
import { INDIAN_STATES, t, tr, translateStateName, translateUnit } from '../i18n/translations';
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
              {tr(lang, 'New Party / Ledger Master', 'नया पार्टी / खाता बनाएँ')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-0.5 rounded"
            aria-label={t(lang, 'close')}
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
            {tr(
              lang,
              'Creates a new ledger without losing your current bill or Rokad entry. Press Enter to advance fields.',
              'वर्तमान बिल या रोकड़ एंट्री खोए बिना नया खाता बनाएँ। अगले बॉक्स में जाने हेतु एंटर दबाएँ।'
            )}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'PARTY / ACCOUNT NAME *', 'पार्टी / खाते का नाम *')}
              </label>
              <input
                ref={nameRef}
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr(lang, 'e.g. Maheshwari Kirana Store', 'जैसे: माहेश्वरी किराना स्टोर')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'HINDI NAME', 'हिन्दी नाम (वैकल्पिक)')}
              </label>
              <input
                type="text"
                value={nameHi}
                onChange={(e) => setNameHi(e.target.value)}
                placeholder={tr(lang, 'Optional Devanagari name', 'देवनागरी नाम')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'LEDGER ROLE / GROUP', 'खाता वर्ग / समूह')}
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as PartyRole)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12.5px] bg-white"
              >
                <option value="customer">{tr(lang, 'Customer (Sundry Debtor)', 'ग्राहक (देनदार)')}</option>
                <option value="supplier">{tr(lang, 'Supplier (Sundry Creditor)', 'सप्लायर (लेनदार)')}</option>
                <option value="both">{tr(lang, 'Both (Customer + Supplier)', 'दोनों (ग्राहक + सप्लायर)')}</option>
                <option value="expense_ledger">{tr(lang, 'Expense Ledger', 'खर्च खाता')}</option>
                <option value="bank">{tr(lang, 'Bank / UPI Ledger', 'बैंक / यूपीआई खाता')}</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'SHORT ALIAS / BAZAAR CODE', 'संक्षिप्त कोड / उपनाम')}
              </label>
              <input
                type="text"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                placeholder={tr(lang, 'e.g. MKS', 'जैसे: एमकेएस')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'GSTIN (AUTO-VALIDATES & DETECTS STATE)', 'जीएसटीआईएन (स्वतः राज्य जाँच)')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => handleGstinChange(e.target.value)}
                  placeholder={tr(lang, '15-char GSTIN (optional)', '15-अक्षर जीएसटीआईएन (वैकल्पिक)')}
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
                        {gstCheck.stateCode}-{translateStateName(lang, gstCheck.stateName)}
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-3.5 h-3.5" />
                        {tr(lang, 'Check GSTIN', 'जीएसटीआईएन जाँचें')}
                      </>
                    )}
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'STATE', 'राज्य')}
              </label>
              <select
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12.5px] bg-white"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} — {lang === 'hi' ? st.nameHi : st.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'PHONE / WHATSAPP', 'फ़ोन / व्हाट्सएप')}
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={tr(lang, '10-digit mobile', '10-अंकीय मोबाइल')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded font-mono text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'CITY / TOWN (ROUTE)', 'शहर / कस्बा (मार्ग)')}
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder={tr(lang, 'e.g. Jaipur', 'जैसे: जयपुर')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'MARKET AREA / MANDI', 'बाज़ार क्षेत्र / मंडी')}
              </label>
              <input
                type="text"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder={tr(lang, 'e.g. Johari Bazar', 'जैसे: जौहरी बाज़ार')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'CREDIT DAYS (DEFAULT 15)', 'उधार अवधि (दिन)')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'INTEREST RATE (%/MONTH)', 'ब्याज दर (%/माह)')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(
                  lang,
                  'OPENING BALANCE ₹ (+ RECEIVABLE / LENA, − PAYABLE / DENA)',
                  'प्रारंभिक शेष ₹ (+ लेना, − देना)'
                )}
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
              {t(lang, 'cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="h-[34px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 text-white text-[12px] font-bold"
            >
              {saving
                ? tr(lang, 'Saving…', 'सहेजा जा रहा है…')
                : tr(lang, 'Save & Select Khata', 'खाता सहेजें व चुनें')}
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
              {tr(lang, 'New Item Master', 'नया माल / आइटम जोड़ें')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-0.5 rounded"
            aria-label={t(lang, 'close')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'ITEM / PRODUCT NAME *', 'माल / उत्पाद का नाम *')}
              </label>
              <input
                ref={nameRef}
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr(lang, 'e.g. Basmati Rice 25kg Bag', 'जैसे: बासमती चावल 25 किग्रा बोरी')}
                className="w-full h-[34px] px-2.5 border border-slate-300 rounded text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'HSN CODE', 'एचएसएन कोड')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'PRIMARY UNIT', 'मुख्य इकाई')}
              </label>
              <input
                type="text"
                value={primaryUnit}
                onChange={(e) => setPrimaryUnit(e.target.value)}
                placeholder={tr(lang, 'CTN / BAG', 'बोरी / पेटी')}
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'BASE / SEC UNIT', 'छोटी इकाई')}
              </label>
              <input
                type="text"
                value={secondaryUnit}
                onChange={(e) => setSecondaryUnit(e.target.value)}
                placeholder={tr(lang, 'PCS / KG', 'नग / किग्रा')}
                className="w-full h-[34px] px-2 border border-slate-300 rounded text-[12px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, '1 PRI = ? SEC', 'रूपांतरण अनुपात')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'GST SLAB %', 'जीएसटी दर %')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'WHOLESALE ₹', 'थोक भाव ₹')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'SEMI-WHSL ₹', 'अर्ध-थोक ₹')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'RETAIL ₹', 'खुदरा भाव ₹')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'MRP ₹', 'अधिकतम मूल्य ₹')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'PURCHASE / COST PRICE ₹', 'खरीद / लागत मूल्य ₹')}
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
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                {tr(lang, 'OPENING STOCK', 'प्रारंभिक स्टॉक')} ({translateUnit(lang, secondaryUnit)})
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
              {t(lang, 'cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="h-[34px] px-4 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 text-white text-[12px] font-bold"
            >
              {saving
                ? tr(lang, 'Saving…', 'सहेजा जा रहा है…')
                : tr(lang, 'Save & Use Item', 'आइटम सहेजें व चुनें')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
