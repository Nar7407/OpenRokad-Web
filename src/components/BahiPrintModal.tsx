import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Printer, X } from 'lucide-react';
import type {
  AccountingNotation,
  CompanySettings,
  Invoice,
  JournalEntry,
  Language,
  RokadEntry,
} from '../types/models';
import { computeRokadCashForDate } from '../engine/accounting';
import {
  formatDisplayDate,
  formatFinancialYear,
  formatINR,
  todayISO,
  tr,
  translateFirmName,
  translatePaymentMode,
  translateStateName,
} from '../i18n/translations';

export type BahiPrintFormat = 'rokad_panna' | 'jama_bahi' | 'nakal_bahi' | 'daybook_rokad';

interface BahiPrintModalProps {
  initialFormat?: BahiPrintFormat;
  initialDate?: string;
  lang: Language;
  notation: AccountingNotation;
  settings: CompanySettings;
  rokadEntries: RokadEntry[];
  invoices: Invoice[];
  journals: JournalEntry[];
  onClose: () => void;
}

export const BahiPrintModal: React.FC<BahiPrintModalProps> = ({
  initialFormat = 'rokad_panna',
  initialDate,
  lang,
  notation,
  settings,
  rokadEntries,
  invoices,
  journals,
  onClose,
}) => {
  const [format, setFormat] = useState<BahiPrintFormat>(initialFormat);
  const [selectedDate, setSelectedDate] = useState<string>(initialDate || todayISO());
  const [daybookFilter, setDaybookFilter] = useState<'all' | 'sale' | 'purchase' | 'bank' | 'journal'>('all');
  const [printLang, setPrintLang] = useState<Language>(lang);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const cashDay = useMemo(
    () => computeRokadCashForDate(selectedDate, settings.openingCashBalance, rokadEntries, invoices),
    [selectedDate, settings.openingCashBalance, rokadEntries, invoices]
  );

  const dayJama = useMemo(() => cashDay.dayEntries.filter((r) => r.side === 'jama'), [cashDay.dayEntries]);
  const dayNaam = useMemo(() => cashDay.dayEntries.filter((r) => r.side === 'naam'), [cashDay.dayEntries]);
  const rokadGrandBalance = cashDay.openingForDay + cashDay.dayJamaCash;

  const allJamaEntries = useMemo(
    () =>
      rokadEntries
        .filter((r) => !r.is_deleted && r.side === 'jama')
        .sort((a, b) => a.date.localeCompare(b.date) || a.updated_at - b.updated_at),
    [rokadEntries]
  );

  const invTypeLabel = (type: Invoice['type']) => {
    if (type === 'sale') return tr(printLang, 'SALE', 'बिक्री');
    if (type === 'purchase') return tr(printLang, 'PURCHASE', 'खरीद');
    if (type === 'estimate') return tr(printLang, 'ESTIMATE', 'अनुमान');
    if (type === 'challan') return tr(printLang, 'CHALLAN', 'चालान');
    if (type === 'vikray_parchi') return tr(printLang, 'VIKRAY', 'पर्ची');
    if (type === 'sale_order') return tr(printLang, 'SALE ORDER', 'बिक्री ऑर्डर');
    if (type === 'purchase_order') return tr(printLang, 'PUR ORDER', 'खरीद ऑर्डर');
    return tr(printLang, 'VOUCHER', 'वाउचर');
  };

  // Nakal Bahi chronological register (Invoices + Rokad)
  const nakalRows = useMemo(() => {
    const rows: Array<{
      date: string;
      vchNo: string;
      typeLabel: string;
      party: string;
      particulars: string;
      taxable: number;
      gst: number;
      amount: number;
    }> = [];

    for (const inv of invoices) {
      if (inv.is_deleted) continue;
      rows.push({
        date: inv.date,
        vchNo: inv.invoiceNo,
        typeLabel: invTypeLabel(inv.type),
        party: printLang === 'hi' ? inv.partyNameHi : inv.partyName,
        particulars: `${inv.lines.length} ${tr(printLang, 'item(s)', 'आइटम')} · ${translatePaymentMode(printLang, inv.paymentMode)}`,
        taxable: inv.subTotalTaxable,
        gst: inv.totalCgst + inv.totalSgst + inv.totalIgst + inv.totalCess,
        amount: inv.grandTotal,
      });
    }

    for (const r of rokadEntries) {
      if (r.is_deleted) continue;
      rows.push({
        date: r.date,
        vchNo: r.voucherNo || `RKD-${r.id.slice(-4).toUpperCase()}`,
        typeLabel: r.side === 'jama' ? tr(printLang, 'JAMA', 'जमा') : tr(printLang, 'NAAM', 'नाम'),
        party: printLang === 'hi' ? r.partyNameHi : r.partyName,
        particulars:
          r.narration ||
          `${translatePaymentMode(printLang, r.paymentChannel)} ${tr(printLang, 'entry', 'प्रविष्टि')}`,
        taxable: 0,
        gst: 0,
        amount: r.cashAmount,
      });
    }

    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }, [invoices, rokadEntries, printLang]);

  // Day Book formatted in Traditional Rokad Panna two-sided style
  const daybookTwoSided = useMemo(() => {
    const leftJama: Array<{ date: string; vch: string; party: string; note: string; amount: number }> = [];
    const rightNaam: Array<{ date: string; vch: string; party: string; note: string; amount: number }> = [];

    if (daybookFilter === 'all' || daybookFilter === 'sale') {
      for (const inv of invoices) {
        if (inv.is_deleted || inv.type !== 'sale') continue;
        leftJama.push({
          date: inv.date,
          vch: inv.invoiceNo,
          party: printLang === 'hi' ? inv.partyNameHi : inv.partyName,
          note: `${tr(printLang, 'Sale', 'बिक्री')} (${translatePaymentMode(printLang, inv.paymentMode)})`,
          amount: inv.grandTotal,
        });
      }
    }
    if (daybookFilter === 'all' || daybookFilter === 'purchase') {
      for (const inv of invoices) {
        if (inv.is_deleted || inv.type !== 'purchase') continue;
        rightNaam.push({
          date: inv.date,
          vch: inv.invoiceNo,
          party: printLang === 'hi' ? inv.partyNameHi : inv.partyName,
          note: `${tr(printLang, 'Purchase', 'खरीद')} (${translatePaymentMode(printLang, inv.paymentMode)})`,
          amount: inv.grandTotal,
        });
      }
    }
    if (daybookFilter === 'all' || daybookFilter === 'bank') {
      for (const r of rokadEntries) {
        if (r.is_deleted) continue;
        if (daybookFilter === 'bank' && r.paymentChannel === 'cash') continue;
        const item = {
          date: r.date,
          vch: r.voucherNo || 'RKD',
          party: printLang === 'hi' ? r.partyNameHi : r.partyName,
          note: `${translatePaymentMode(printLang, r.paymentChannel)}${r.narration ? ` · ${r.narration}` : ''}`,
          amount: r.cashAmount,
        };
        if (r.side === 'jama') leftJama.push(item);
        else rightNaam.push(item);
      }
    }
    if (daybookFilter === 'journal') {
      for (const j of journals) {
        if (j.sourceType === 'opening') continue;
        const inSum = j.lines.reduce((s, l) => s + l.inflowSide, 0);
        const outSum = j.lines.reduce((s, l) => s + l.outflowSide, 0);
        leftJama.push({
          date: j.date,
          vch: j.voucherNo,
          party: j.description,
          note: `${j.lines.length} ${tr(printLang, 'legs (Jama)', 'पक्ष (जमा)')}`,
          amount: outSum,
        });
        rightNaam.push({
          date: j.date,
          vch: j.voucherNo,
          party: j.description,
          note: `${j.lines.length} ${tr(printLang, 'legs (Naam)', 'पक्ष (नाम)')}`,
          amount: inSum,
        });
      }
    }

    return {
      leftJama,
      rightNaam,
      leftTotal: leftJama.reduce((s, x) => s + x.amount, 0),
      rightTotal: rightNaam.reduce((s, x) => s + x.amount, 0),
    };
  }, [daybookFilter, invoices, rokadEntries, journals, printLang]);

  const isWestern = notation === 'western';
  const daybookFilterLabel =
    daybookFilter === 'all'
      ? tr(printLang, 'ALL BOOKS', 'सभी बहियाँ')
      : daybookFilter === 'sale'
      ? tr(printLang, 'SALE BOOK', 'बिक्री बही')
      : daybookFilter === 'purchase'
      ? tr(printLang, 'PURCHASE BOOK', 'खरीद बही')
      : daybookFilter === 'bank'
      ? tr(printLang, 'BANK / UPI BOOK', 'बैंक / यूपीआई बही')
      : tr(printLang, 'JOURNAL BOOK', 'जर्नल बही');

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label={tr(printLang, 'Traditional Bahi Print Engine', 'पारंपरिक बही प्रिंट इंजन')}
    >
      <div className="bg-white border border-[#CBD5E1] rounded w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Top Toolbar (No-Print) */}
        <div className="no-print bg-[#0F172A] text-[#F8FAFC] px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-bold tracking-tight">
              {tr(printLang, 'Traditional Indian Bahi Print Engine', 'पारंपरिक भारतीय बही प्रिंट इंजन')}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['rokad_panna', tr(printLang, 'Rokad Panna (2-Side)', 'रोकड़ पन्ना (दो-पक्षीय)')],
                ['jama_bahi', tr(printLang, 'Jama Bahi', 'जमा बही')],
                ['nakal_bahi', tr(printLang, 'Nakal Bahi', 'नकल बही')],
                ['daybook_rokad', tr(printLang, 'Day Book (Rokad Style)', 'रोजनामचा (रोकड़ शैली)')],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFormat(id)}
                className={`h-[28px] px-2.5 rounded text-[11px] font-semibold border ${
                  format === id
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}

            {format === 'rokad_panna' && (
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-[28px] px-2 text-[11px] font-mono bg-slate-800 text-white border border-slate-700 rounded"
              />
            )}

            {format === 'daybook_rokad' && (
              <select
                value={daybookFilter}
                onChange={(e) =>
                  setDaybookFilter(e.target.value as 'all' | 'sale' | 'purchase' | 'bank' | 'journal')
                }
                className="h-[28px] px-2 text-[11px] bg-slate-800 text-white border border-slate-700 rounded"
              >
                <option value="all">{tr(printLang, 'All Books', 'सभी बहियाँ')}</option>
                <option value="sale">{tr(printLang, 'Sale Book', 'बिक्री बही')}</option>
                <option value="purchase">{tr(printLang, 'Purchase Book', 'खरीद बही')}</option>
                <option value="bank">{tr(printLang, 'Bank / UPI Book', 'बैंक / यूपीआई बही')}</option>
                <option value="journal">{tr(printLang, 'Journal Book', 'जर्नल बही')}</option>
              </select>
            )}

            <button
              type="button"
              onClick={() => setPrintLang((l) => (l === 'en' ? 'hi' : 'en'))}
              className="h-[28px] px-2 rounded bg-slate-800 border border-slate-700 text-[11px] font-semibold text-amber-300"
            >
              {printLang === 'en' ? 'हिन्दी' : 'अंग्रेज़ी'}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="h-[28px] px-3 rounded bg-[#047857] hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{tr(printLang, 'Print Bahi', 'बही प्रिंट करें')}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-slate-800 text-slate-300"
              aria-label={tr(printLang, 'Close', 'बंद करें')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet Body */}
        <div className="flex-1 overflow-auto bg-[#F1F5F9] p-4">
          <div
            id="printable-bahi-area"
            className="bg-white border border-[#CBD5E1] rounded mx-auto max-w-[960px] p-5 text-slate-900 shadow-sm"
          >
            {/* Traditional Header */}
            <div className="border-b-2 border-slate-900 pb-2.5 mb-3 flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                  {tr(printLang, 'TRADITIONAL BAHI-KHATA REGISTER', '॥ श्री गणेशाय नमः ॥')}
                </div>
                <h2 className="text-lg font-bold text-slate-900">
                  {translateFirmName(printLang, settings.firmName, settings.firmNameHi)}
                </h2>
                <div className="text-[11px] text-slate-600">
                  {settings.address || translateStateName(printLang, settings.stateName)}
                  {settings.gstin ? ` · ${tr(printLang, 'GSTIN:', 'जीएसटी:')} ${settings.gstin}` : ''} ·{' '}
                  {formatFinancialYear(printLang, settings.financialYear)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold uppercase text-slate-900">
                  {format === 'rokad_panna'
                    ? tr(printLang, 'ROKAD PANNA (CASH BOOK)', 'रोकड़ पन्ना')
                    : format === 'jama_bahi'
                      ? tr(printLang, 'JAMA BAHI (RECEIPTS REGISTER)', 'जमा बही')
                      : format === 'nakal_bahi'
                        ? tr(printLang, 'NAKAL BAHI (DAY COPY)', 'नकल बही')
                        : `${tr(printLang, 'DAY BOOK', 'रोजनामचा')} — ${daybookFilterLabel}`}
                </div>
                <div className="text-xs font-mono text-slate-600">
                  {format === 'rokad_panna'
                    ? `${tr(printLang, 'Date:', 'दिनांक:')} ${formatDisplayDate(selectedDate)}`
                    : `${tr(printLang, 'Printed:', 'मुद्रण तिथि:')} ${formatDisplayDate(todayISO())}`}
                </div>
              </div>
            </div>

            {/* FORMAT 1: TWO-SIDED ROKAD PANNA */}
            {format === 'rokad_panna' && (
              <div className="grid grid-cols-2 border border-slate-800 divide-x divide-slate-800 text-xs">
                {/* LEFT: JAMA */}
                <div className="flex flex-col">
                  <div className="px-2.5 py-1.5 bg-[#ECFDF5] text-[#047857] font-bold border-b border-slate-800 flex justify-between">
                    <span>
                      {isWestern
                        ? tr(printLang, 'RECEIPTS (Debit Cash)', 'आवक (नकद डेबिट)')
                        : tr(printLang, 'JAMA (Cash In)', 'जमा (रोकड़ आवक)')}
                    </span>
                    <span className="font-mono">
                      {tr(printLang, 'Day In:', 'दिन आवक:')} {formatINR(cashDay.dayJamaCash)}
                    </span>
                  </div>
                  <table className="w-full text-[11px] flex-1">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-400">
                        <th className="text-left px-2 py-1 border-r border-slate-300">{tr(printLang, 'Vch', 'वाउचर')}</th>
                        <th className="text-left px-2 py-1 border-r border-slate-300">{tr(printLang, 'Account / Narration', 'खाता / विवरण')}</th>
                        <th className="text-right px-2 py-1 border-r border-slate-300">{tr(printLang, 'Kasar', 'कसर')}</th>
                        <th className="text-right px-2 py-1">{tr(printLang, 'Amount ₹', 'राशि ₹')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-slate-300 bg-slate-50 font-semibold">
                        <td className="px-2 py-1.5 font-mono border-r border-slate-300">{tr(printLang, 'OPEN', 'प्रारंभ')}</td>
                        <td colSpan={2} className="px-2 py-1.5 border-r border-slate-300">
                          {tr(printLang, 'Opening Cash Balance B/F', 'प्रारंभिक रोकड़ शेष')}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                          {formatINR(cashDay.openingForDay, false)}
                        </td>
                      </tr>
                      {dayJama.map((r) => (
                        <tr key={r.id} className="border-b border-slate-200">
                          <td className="px-2 py-1.5 font-mono whitespace-nowrap border-r border-slate-200">
                            {r.voucherNo || tr(printLang, 'JV', 'जमा')}
                          </td>
                          <td className="px-2 py-1.5 border-r border-slate-200">
                            <div className="font-medium">{printLang === 'hi' ? r.partyNameHi : r.partyName}</div>
                            {r.narration && <div className="text-[10px] text-slate-500">{r.narration}</div>}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                            {r.discountAmount > 0 ? formatINR(r.discountAmount, false) : '—'}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums font-semibold text-[#047857]">
                            {formatINR(r.cashAmount, false)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="px-2.5 py-2 bg-[#ECFDF5] border-t-2 border-slate-800 font-bold flex justify-between text-xs text-[#047857]">
                    <span>{tr(printLang, 'Total (Opening + Jama)', 'कुल जोड़ (प्रारंभिक + जमा)')}</span>
                    <span className="font-mono tabular-nums">{formatINR(rokadGrandBalance)}</span>
                  </div>
                </div>

                {/* RIGHT: NAAM */}
                <div className="flex flex-col">
                  <div className="px-2.5 py-1.5 bg-[#FEF2F2] text-[#B91C1C] font-bold border-b border-slate-800 flex justify-between">
                    <span>
                      {isWestern
                        ? tr(printLang, 'PAYMENTS (Credit Cash)', 'भुगतान (नकद क्रेडिट)')
                        : tr(printLang, 'NAAM (Cash Out)', 'नाम (रोकड़ जावक)')}
                    </span>
                    <span className="font-mono">
                      {tr(printLang, 'Day Out:', 'दिन जावक:')} {formatINR(cashDay.dayNaamCash)}
                    </span>
                  </div>
                  <table className="w-full text-[11px] flex-1">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-400">
                        <th className="text-left px-2 py-1 border-r border-slate-300">{tr(printLang, 'Vch', 'वाउचर')}</th>
                        <th className="text-left px-2 py-1 border-r border-slate-300">{tr(printLang, 'Account / Narration', 'खाता / विवरण')}</th>
                        <th className="text-right px-2 py-1 border-r border-slate-300">{tr(printLang, 'Exp/Diff', 'खर्च/अंतर')}</th>
                        <th className="text-right px-2 py-1">{tr(printLang, 'Amount ₹', 'राशि ₹')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dayNaam.map((r) => (
                        <tr key={r.id} className="border-b border-slate-200">
                          <td className="px-2 py-1.5 font-mono whitespace-nowrap border-r border-slate-200">
                            {r.voucherNo || tr(printLang, 'NV', 'नाम')}
                          </td>
                          <td className="px-2 py-1.5 border-r border-slate-200">
                            <div className="font-medium">{printLang === 'hi' ? r.partyNameHi : r.partyName}</div>
                            {r.narration && <div className="text-[10px] text-slate-500">{r.narration}</div>}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                            {r.interestOrExpenseAmount > 0 ? formatINR(r.interestOrExpenseAmount, false) : '—'}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums font-semibold text-[#B91C1C]">
                            {formatINR(r.cashAmount, false)}
                          </td>
                        </tr>
                      ))}
                      <tr className="border-t border-slate-400 bg-slate-50 font-semibold">
                        <td className="px-2 py-1.5 font-mono border-r border-slate-300">{tr(printLang, 'CLOSE', 'अंतिम')}</td>
                        <td colSpan={2} className="px-2 py-1.5 border-r border-slate-300">
                          {tr(printLang, 'Closing Cash Balance C/F', 'अंतिम रोकड़ शेष')}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                          {formatINR(cashDay.closingForDay, false)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="px-2.5 py-2 bg-[#FEF2F2] border-t-2 border-slate-800 font-bold flex justify-between text-xs text-[#B91C1C]">
                    <span>{tr(printLang, 'Total (Naam + Closing)', 'कुल जोड़ (नाम + अंतिम शेष)')}</span>
                    <span className="font-mono tabular-nums">{formatINR(rokadGrandBalance)}</span>
                  </div>
                </div>
              </div>
            )}

            {/* FORMAT 2: JAMA BAHI */}
            {format === 'jama_bahi' && (
              <table className="w-full text-xs border border-slate-800">
                <thead>
                  <tr className="bg-[#ECFDF5] text-[#047857] border-b border-slate-800">
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Date', 'तिथि')}</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Vch #', 'वाउचर क्र.')}</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Party / Account', 'पार्टी / खाता')}</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Mode', 'माध्यम')}</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Kasar / Disc', 'कसर / छूट')}</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Interest', 'ब्याज')}</th>
                    <th className="text-right px-2 py-1.5">{tr(printLang, 'Jama Amount ₹', 'जमा राशि ₹')}</th>
                  </tr>
                </thead>
                <tbody>
                  {allJamaEntries.map((r) => (
                    <tr key={r.id} className="border-b border-slate-200">
                      <td className="px-2 py-1.5 font-mono border-r border-slate-200">{formatDisplayDate(r.date)}</td>
                      <td className="px-2 py-1.5 font-mono border-r border-slate-200">{r.voucherNo || tr(printLang, 'JV', 'जमा')}</td>
                      <td className="px-2 py-1.5 border-r border-slate-200">
                        <div className="font-medium">{printLang === 'hi' ? r.partyNameHi : r.partyName}</div>
                        {r.narration && <div className="text-[10px] text-slate-500">{r.narration}</div>}
                      </td>
                      <td className="px-2 py-1.5 uppercase font-mono border-r border-slate-200">
                        {translatePaymentMode(printLang, r.paymentChannel)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatINR(r.discountAmount, false)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatINR(r.interestOrExpenseAmount, false)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums font-bold text-[#047857]">
                        {formatINR(r.cashAmount)}
                      </td>
                    </tr>
                  ))}
                  {allJamaEntries.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                        {tr(printLang, 'No Jama (Receipt) entries recorded yet.', 'अभी तक कोई जमा प्रविष्टि दर्ज नहीं है।')}
                      </td>
                    </tr>
                  )}
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-800">
                    <td colSpan={4} className="px-2 py-2 border-r border-slate-400">
                      {tr(
                        printLang,
                        `TOTAL JAMA BAHI (${allJamaEntries.length} Receipts)`,
                        `कुल जमा बही (${allJamaEntries.length} रसीदें)`
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums border-r border-slate-400">
                      {formatINR(allJamaEntries.reduce((s, r) => s + r.discountAmount, 0), false)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums border-r border-slate-400">
                      {formatINR(allJamaEntries.reduce((s, r) => s + r.interestOrExpenseAmount, 0), false)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums text-[#047857]">
                      {formatINR(allJamaEntries.reduce((s, r) => s + r.cashAmount, 0))}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}

            {/* FORMAT 3: NAKAL BAHI */}
            {format === 'nakal_bahi' && (
              <table className="w-full text-xs border border-slate-800">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-800">
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Date', 'तिथि')}</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Vch #', 'वाउचर क्र.')}</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Book', 'बही')}</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Party & Particulars', 'पार्टी व विवरण')}</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'Taxable', 'कर-योग्य')}</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">{tr(printLang, 'GST', 'जीएसटी')}</th>
                    <th className="text-right px-2 py-1.5">{tr(printLang, 'Total ₹', 'कुल ₹')}</th>
                  </tr>
                </thead>
                <tbody>
                  {nakalRows.map((r, i) => (
                    <tr key={i} className="border-b border-slate-200">
                      <td className="px-2 py-1.5 font-mono border-r border-slate-200">{formatDisplayDate(r.date)}</td>
                      <td className="px-2 py-1.5 font-mono border-r border-slate-200">{r.vchNo}</td>
                      <td className="px-2 py-1.5 font-mono font-bold text-[10px] border-r border-slate-200">{r.typeLabel}</td>
                      <td className="px-2 py-1.5 border-r border-slate-200">
                        <div className="font-medium">{r.party}</div>
                        <div className="text-[10px] text-slate-500">{r.particulars}</div>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {r.taxable ? formatINR(r.taxable, false) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums border-r border-slate-200">
                        {r.gst ? formatINR(r.gst, false) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums font-bold">
                        {formatINR(r.amount)}
                      </td>
                    </tr>
                  ))}
                  {nakalRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                        {tr(printLang, 'No transactions recorded yet for Nakal Bahi.', 'नकल बही के लिए अभी तक कोई प्रविष्टि दर्ज नहीं है।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {/* FORMAT 4: DAY BOOK IN ROKAD PANNA STYLE */}
            {format === 'daybook_rokad' && (
              <div className="grid grid-cols-2 border border-slate-800 divide-x divide-slate-800 text-xs">
                <div>
                  <div className="px-2.5 py-1.5 bg-[#ECFDF5] text-[#047857] font-bold border-b border-slate-800 flex justify-between">
                    <span>{tr(printLang, 'JAMA / SALES / RECEIPTS', 'जमा / बिक्री / आवक')}</span>
                    <span className="font-mono">{formatINR(daybookTwoSided.leftTotal)}</span>
                  </div>
                  <table className="w-full text-[11px]">
                    <tbody>
                      {daybookTwoSided.leftJama.map((x, idx) => (
                        <tr key={idx} className="border-b border-slate-200">
                          <td className="px-2 py-1.5 font-mono text-[10px] border-r border-slate-200">
                            {formatDisplayDate(x.date)}
                          </td>
                          <td className="px-2 py-1.5 border-r border-slate-200">
                            <div className="font-medium">{x.party}</div>
                            <div className="text-[10px] text-slate-500">{x.vch} · {x.note}</div>
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums font-semibold text-[#047857]">
                            {formatINR(x.amount, false)}
                          </td>
                        </tr>
                      ))}
                      {daybookTwoSided.leftJama.length === 0 && (
                        <tr>
                          <td colSpan={3} className="px-2 py-4 text-center text-slate-400">
                            {tr(printLang, 'No entries', 'कोई प्रविष्टि नहीं')}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div>
                  <div className="px-2.5 py-1.5 bg-[#FEF2F2] text-[#B91C1C] font-bold border-b border-slate-800 flex justify-between">
                    <span>{tr(printLang, 'NAAM / PURCHASES / PAYMENTS', 'नाम / खरीद / भुगतान')}</span>
                    <span className="font-mono">{formatINR(daybookTwoSided.rightTotal)}</span>
                  </div>
                  <table className="w-full text-[11px]">
                    <tbody>
                      {daybookTwoSided.rightNaam.map((x, idx) => (
                        <tr key={idx} className="border-b border-slate-200">
                          <td className="px-2 py-1.5 font-mono text-[10px] border-r border-slate-200">
                            {formatDisplayDate(x.date)}
                          </td>
                          <td className="px-2 py-1.5 border-r border-slate-200">
                            <div className="font-medium">{x.party}</div>
                            <div className="text-[10px] text-slate-500">{x.vch} · {x.note}</div>
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono tabular-nums font-semibold text-[#B91C1C]">
                            {formatINR(x.amount, false)}
                          </td>
                        </tr>
                      ))}
                      {daybookTwoSided.rightNaam.length === 0 && (
                        <tr>
                          <td colSpan={3} className="px-2 py-4 text-center text-slate-400">
                            {tr(printLang, 'No entries', 'कोई प्रविष्टि नहीं')}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
