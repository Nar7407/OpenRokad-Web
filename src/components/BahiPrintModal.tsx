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
import { formatDisplayDate, formatINR, todayISO } from '../i18n/translations';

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

  // All Jama entries for Jama Bahi
  const allJamaEntries = useMemo(
    () =>
      rokadEntries
        .filter((r) => !r.is_deleted && r.side === 'jama')
        .sort((a, b) => a.date.localeCompare(b.date) || a.updated_at - b.updated_at),
    [rokadEntries]
  );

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
        typeLabel: inv.type.toUpperCase(),
        party: printLang === 'hi' ? inv.partyNameHi : inv.partyName,
        particulars: `${inv.lines.length} item(s) · ${inv.paymentMode.toUpperCase()}`,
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
        typeLabel: r.side === 'jama' ? 'JAMA' : 'NAAM',
        party: printLang === 'hi' ? r.partyNameHi : r.partyName,
        particulars: r.narration || `${r.paymentChannel.toUpperCase()} entry`,
        taxable: 0,
        gst: 0,
        amount: r.cashAmount,
      });
    }

    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }, [invoices, rokadEntries, printLang]);

  // Day Book formatted in Traditional Rokad Panna two-sided style (filterable by Sale / Purchase / Bank / Journal)
  const daybookTwoSided = useMemo(() => {
    const leftJama: Array<{ date: string; vch: string; party: string; note: string; amount: number }> = [];
    const rightNaam: Array<{ date: string; vch: string; party: string; note: string; amount: number }> = [];

    if (daybookFilter === 'all' || daybookFilter === 'sale') {
      for (const inv of invoices) {
        if (inv.is_deleted || inv.type !== 'sale') continue;
        leftJama.push({
          date: inv.date,
          vch: inv.invoiceNo,
          party: inv.partyName,
          note: `Sale (${inv.paymentMode.toUpperCase()})`,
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
          party: inv.partyName,
          note: `Purchase (${inv.paymentMode.toUpperCase()})`,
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
          party: r.partyName,
          note: `${r.paymentChannel.toUpperCase()}${r.narration ? ` · ${r.narration}` : ''}`,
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
          note: `${j.lines.length} legs (Cr/Jama)`,
          amount: outSum,
        });
        rightNaam.push({
          date: j.date,
          vch: j.voucherNo,
          party: j.description,
          note: `${j.lines.length} legs (Dr/Naam)`,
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
  }, [daybookFilter, invoices, rokadEntries, journals]);

  const isWestern = notation === 'western';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Traditional Bahi Print Engine"
    >
      <div className="bg-white border border-[#CBD5E1] rounded w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Top Toolbar (No-Print) */}
        <div className="no-print bg-[#0F172A] text-[#F8FAFC] px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-bold tracking-tight">
              Traditional Indian Bahi Print Engine
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['rokad_panna', 'Rokad Panna (2-Side)'],
                ['jama_bahi', 'Jama Bahi'],
                ['nakal_bahi', 'Nakal Bahi'],
                ['daybook_rokad', 'Day Book (Rokad Style)'],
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
                <option value="all">All Books</option>
                <option value="sale">Sale Book</option>
                <option value="purchase">Purchase Book</option>
                <option value="bank">Bank / UPI Book</option>
                <option value="journal">Journal Book</option>
              </select>
            )}

            <button
              type="button"
              onClick={() => setPrintLang((l) => (l === 'en' ? 'hi' : 'en'))}
              className="h-[28px] px-2 rounded bg-slate-800 border border-slate-700 text-[11px] font-semibold text-amber-300"
            >
              {printLang === 'en' ? 'EN / हिं' : 'हिं / EN'}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="h-[28px] px-3 rounded bg-[#047857] hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Bahi</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-slate-800 text-slate-300"
              aria-label="Close"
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
                  {printLang === 'hi' ? '॥ श्री गणेशाय नमः ॥' : 'TRADITIONAL BAHI-KHATA REGISTER'}
                </div>
                <h2 className="text-lg font-bold text-slate-900">
                  {printLang === 'hi' ? settings.firmNameHi : settings.firmName}
                </h2>
                <div className="text-[11px] text-slate-600">
                  {settings.address || settings.stateName}
                  {settings.gstin ? ` · GSTIN: ${settings.gstin}` : ''} · {settings.financialYear}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold uppercase text-slate-900">
                  {format === 'rokad_panna'
                    ? printLang === 'hi'
                      ? 'रोकड़ पन्ना (ROKAD PANNA)'
                      : 'ROKAD PANNA (CASH BOOK)'
                    : format === 'jama_bahi'
                      ? printLang === 'hi'
                        ? 'जमा बही (JAMA BAHI)'
                        : 'JAMA BAHI (RECEIPTS REGISTER)'
                      : format === 'nakal_bahi'
                        ? printLang === 'hi'
                          ? 'नकल बही (NAKAL BAHI)'
                          : 'NAKAL BAHI (DAY COPY)'
                        : `DAY BOOK — ${daybookFilter.toUpperCase()} (ROKAD STYLE)`}
                </div>
                <div className="text-xs font-mono text-slate-600">
                  {format === 'rokad_panna'
                    ? `Date: ${formatDisplayDate(selectedDate)}`
                    : `Printed: ${formatDisplayDate(todayISO())}`}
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
                        ? 'RECEIPTS (Debit Cash)'
                        : printLang === 'hi'
                          ? 'जमा (रोकड़ आवक)'
                          : 'JAMA (जमा · Cash In)'}
                    </span>
                    <span className="font-mono">Day In: {formatINR(cashDay.dayJamaCash)}</span>
                  </div>
                  <table className="w-full text-[11px] flex-1">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-400">
                        <th className="text-left px-2 py-1 border-r border-slate-300">Vch</th>
                        <th className="text-left px-2 py-1 border-r border-slate-300">Account / Narration</th>
                        <th className="text-right px-2 py-1 border-r border-slate-300">Kasar</th>
                        <th className="text-right px-2 py-1">Amount ₹</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-slate-300 bg-slate-50 font-semibold">
                        <td className="px-2 py-1.5 font-mono border-r border-slate-300">OPEN</td>
                        <td colSpan={2} className="px-2 py-1.5 border-r border-slate-300">
                          {printLang === 'hi' ? 'प्रारंभिक रोकड़ शेष' : 'Opening Cash Balance B/F'}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                          {formatINR(cashDay.openingForDay, false)}
                        </td>
                      </tr>
                      {dayJama.map((r) => (
                        <tr key={r.id} className="border-b border-slate-200">
                          <td className="px-2 py-1.5 font-mono whitespace-nowrap border-r border-slate-200">{r.voucherNo || 'JV'}</td>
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
                    <span>{printLang === 'hi' ? 'कुल जोड़ (Opening + जमा)' : 'Total (Opening + Jama)'}</span>
                    <span className="font-mono tabular-nums">{formatINR(rokadGrandBalance)}</span>
                  </div>
                </div>

                {/* RIGHT: NAAM */}
                <div className="flex flex-col">
                  <div className="px-2.5 py-1.5 bg-[#FEF2F2] text-[#B91C1C] font-bold border-b border-slate-800 flex justify-between">
                    <span>
                      {isWestern
                        ? 'PAYMENTS (Credit Cash)'
                        : printLang === 'hi'
                          ? 'नाम (रोकड़ जावक)'
                          : 'NAAM (नाम · Cash Out)'}
                    </span>
                    <span className="font-mono">Day Out: {formatINR(cashDay.dayNaamCash)}</span>
                  </div>
                  <table className="w-full text-[11px] flex-1">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-400">
                        <th className="text-left px-2 py-1 border-r border-slate-300">Vch</th>
                        <th className="text-left px-2 py-1 border-r border-slate-300">Account / Narration</th>
                        <th className="text-right px-2 py-1 border-r border-slate-300">Exp/Diff</th>
                        <th className="text-right px-2 py-1">Amount ₹</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dayNaam.map((r) => (
                        <tr key={r.id} className="border-b border-slate-200">
                          <td className="px-2 py-1.5 font-mono whitespace-nowrap border-r border-slate-200">{r.voucherNo || 'NV'}</td>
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
                        <td className="px-2 py-1.5 font-mono border-r border-slate-300">CLOSE</td>
                        <td colSpan={2} className="px-2 py-1.5 border-r border-slate-300">
                          {printLang === 'hi' ? 'अंतिम रोकड़ शेष' : 'Closing Cash Balance C/F'}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                          {formatINR(cashDay.closingForDay, false)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="px-2.5 py-2 bg-[#FEF2F2] border-t-2 border-slate-800 font-bold flex justify-between text-xs text-[#B91C1C]">
                    <span>{printLang === 'hi' ? 'कुल जोड़ (नाम + Closing)' : 'Total (Naam + Closing)'}</span>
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
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Date</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Vch #</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Party / Account</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Mode</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">Kasar / Disc</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">Interest</th>
                    <th className="text-right px-2 py-1.5">Jama Amount ₹</th>
                  </tr>
                </thead>
                <tbody>
                  {allJamaEntries.map((r) => (
                    <tr key={r.id} className="border-b border-slate-200">
                      <td className="px-2 py-1.5 font-mono border-r border-slate-200">{formatDisplayDate(r.date)}</td>
                      <td className="px-2 py-1.5 font-mono border-r border-slate-200">{r.voucherNo || 'JV'}</td>
                      <td className="px-2 py-1.5 border-r border-slate-200">
                        <div className="font-medium">{printLang === 'hi' ? r.partyNameHi : r.partyName}</div>
                        {r.narration && <div className="text-[10px] text-slate-500">{r.narration}</div>}
                      </td>
                      <td className="px-2 py-1.5 uppercase font-mono border-r border-slate-200">{r.paymentChannel}</td>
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
                        No Jama (Receipt) entries recorded yet.
                      </td>
                    </tr>
                  )}
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-800">
                    <td colSpan={4} className="px-2 py-2 border-r border-slate-400">
                      TOTAL JAMA BAHI ({allJamaEntries.length} Receipts)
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
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Date</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Vch #</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Book</th>
                    <th className="text-left px-2 py-1.5 border-r border-slate-400">Party & Particulars</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">Taxable</th>
                    <th className="text-right px-2 py-1.5 border-r border-slate-400">GST</th>
                    <th className="text-right px-2 py-1.5">Total ₹</th>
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
                        No transactions recorded yet for Nakal Bahi.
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
                    <span>JAMA / SALES / RECEIPTS</span>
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
                            No entries
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div>
                  <div className="px-2.5 py-1.5 bg-[#FEF2F2] text-[#B91C1C] font-bold border-b border-slate-800 flex justify-between">
                    <span>NAAM / PURCHASES / PAYMENTS</span>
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
                            No entries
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
