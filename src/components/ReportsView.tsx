import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  Landmark,
  Percent,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type {
  AccountingNotation,
  CompanySettings,
  Gstr2bRecord,
  InventoryItem,
  Invoice,
  JournalEntry,
  Language,
  Party,
  RokadEntry,
  ShopMemberPermissions,
  TdsEntry,
  UserRoleProfile,
} from '../types/models';
import {
  computeGstReports,
  computePartyLedger,
  computeProfitAndLoss,
  computeStockValuation,
  computeTaxWiseTradingAccount,
  computeTrialBalance,
  reconcileGstr2b,
} from '../engine/accounting';
import {
  calculateTdsDeduction,
  parseBankCsv,
  parseGstr2bCsv,
  reconcileBankStatement,
  TDS_SECTIONS,
} from '../engine/erpEngines';
import {
  generateId,
  recalculateAndRepostTds,
  saveRokadEntry,
  saveTdsEntry,
} from '../db/database';
import { formatDisplayDate, formatINR, todayISO } from '../i18n/translations';
import type { BahiPrintFormat } from './BahiPrintModal';

interface ReportsViewProps {
  lang: Language;
  notation: AccountingNotation;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  permissions?: ShopMemberPermissions;
  parties: Party[];
  items: InventoryItem[];
  invoices: Invoice[];
  rokadEntries: RokadEntry[];
  tdsEntries: TdsEntry[];
  journals: JournalEntry[];
  onOpenBahiPrint?: (format?: BahiPrintFormat) => void;
}

type ReportTab =
  | 'tax_trading'
  | 'pnl'
  | 'gst'
  | 'gstr2b'
  | 'tds'
  | 'brs'
  | 'party_ledger'
  | 'daybook'
  | 'final_ac';



export const ReportsView: React.FC<ReportsViewProps> = ({
  lang,
  notation,
  settings,
  activeUser,
  permissions,
  parties,
  items,
  invoices,
  rokadEntries,
  tdsEntries,
  journals,
  onOpenBahiPrint,
}) => {
  const canViewGST = permissions?.canViewGST !== false;
  const canViewProfit = permissions?.canViewProfit !== false;
  const [activeTab, setActiveTab] = useState<ReportTab>(
    canViewProfit ? 'tax_trading' : canViewGST ? 'gst' : 'daybook'
  );
  const [pnlMode, setPnlMode] = useState<'summary' | 'day' | 'item' | 'party'>('summary');
  const [selectedPartyId, setSelectedPartyId] = useState<string>(
    parties.find((p) => !p.is_deleted && p.role !== 'expense_ledger')?.id ?? ''
  );
  const [statusMsg, setStatusMsg] = useState('');

  // GSTR-2B reconciliation state
  const [gstr2bJson, setGstr2bJson] = useState('');
  const [gstr2bFileName, setGstr2bFileName] = useState('');
  const gstr2bFileRef = useRef<HTMLInputElement | null>(null);

  // TDS state
  const [tdsPartyId, setTdsPartyId] = useState(
    parties.find((p) => !p.is_deleted && (p.role === 'supplier' || p.role === 'both'))?.id ?? ''
  );
  const [tdsSection, setTdsSection] = useState<TdsEntry['section']>('194C');
  const [tdsGross, setTdsGross] = useState('');
  const [tdsCustomRate, setTdsCustomRate] = useState('');
  const [tdsNotes, setTdsNotes] = useState('');
  const [recalcSection, setRecalcSection] = useState<TdsEntry['section']>('194C');
  const [recalcRate, setRecalcRate] = useState('2');

  // BRS state
  const [bankCsv, setBankCsv] = useState('');

  const isWestern = notation === 'western';
  const lblNaam = isWestern ? 'Debit (Dr)' : lang === 'hi' ? 'नाम (लेना +)' : 'Naam (Lena +)';
  const lblJama = isWestern ? 'Credit (Cr)' : lang === 'hi' ? 'जमा (देना +)' : 'Jama (Dena +)';

  const taxWiseRows = useMemo(() => computeTaxWiseTradingAccount(invoices), [invoices]);
  const pnl = useMemo(() => computeProfitAndLoss(journals, invoices, items), [journals, invoices, items]);
  const gst = useMemo(() => computeGstReports(invoices), [invoices]);
  const trialBalance = useMemo(() => computeTrialBalance(journals), [journals]);
  const stockVal = useMemo(() => computeStockValuation(items), [items]);

  // Broad Account Head Trading summary (zero subledger design)
  const accountHeadSummary = useMemo(() => {
    const itemHeadMap = new Map(items.map((i) => [i.id, i.accountHead || i.category || 'General Trading A/c']));
    const agg = new Map<string, { head: string; sales: number; purchases: number; grossDiff: number }>();
    for (const inv of invoices) {
      if (inv.is_deleted || (inv.type !== 'sale' && inv.type !== 'purchase')) continue;
      for (const l of inv.lines) {
        const head = itemHeadMap.get(l.itemId) || 'General Trading A/c';
        const rec = agg.get(head) ?? { head, sales: 0, purchases: 0, grossDiff: 0 };
        if (inv.type === 'sale') rec.sales += l.taxableValue;
        else rec.purchases += l.taxableValue;
        rec.grossDiff = rec.sales - rec.purchases;
        agg.set(head, rec);
      }
    }
    return Array.from(agg.values()).sort((a, b) => b.sales - a.sales);
  }, [items, invoices]);

  // RCM invoices summary
  const rcmTotalTax = useMemo(() => {
    return invoices
      .filter((i) => !i.is_deleted && i.type === 'purchase' && i.isRcm)
      .reduce((s, i) => s + i.totalCgst + i.totalSgst + i.totalIgst, 0);
  }, [invoices]);

  // GSTR-2B parsed & matched (supports JSON array, portal B2B JSON, or GSTR-2B CSV)
  const gstr2bResults = useMemo(() => {
    const raw = gstr2bJson.trim();
    if (!raw) return [];
    try {
      if (raw.startsWith('[') || raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          return reconcileGstr2b(parsed as Gstr2bRecord[], invoices);
        }
      }
      const csvRows = parseGstr2bCsv(raw);
      return reconcileGstr2b(csvRows, invoices);
    } catch {
      const csvRows = parseGstr2bCsv(raw);
      return reconcileGstr2b(csvRows, invoices);
    }
  }, [gstr2bJson, invoices]);

  const handleGstr2bFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setGstr2bFileName(file.name);
      if (file.name.toLowerCase().endsWith('.csv')) {
        const rows = parseGstr2bCsv(text);
        if (rows.length === 0) {
          notify('No valid GSTR-2B invoice rows found in CSV.');
        } else {
          setGstr2bJson(JSON.stringify(rows, null, 2));
          notify(`Loaded ${rows.length} GSTR-2B rows from ${file.name} and reconciled.`);
        }
      } else {
        setGstr2bJson(text);
        notify(`Loaded GSTR-2B JSON from ${file.name}.`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to read GSTR-2B file.');
    } finally {
      e.target.value = '';
    }
  };

  // BRS parsed & matched
  const brsResults = useMemo(() => {
    const parsed = parseBankCsv(bankCsv);
    return reconcileBankStatement(parsed, rokadEntries);
  }, [bankCsv, rokadEntries]);

  // Party ledger
  const selectedParty = useMemo(
    () => parties.find((p) => p.id === selectedPartyId) ?? parties.find((p) => !p.is_deleted),
    [parties, selectedPartyId]
  );
  const partyLedger = useMemo(
    () => (selectedParty ? computePartyLedger(selectedParty, journals) : { rows: [], closingBalance: 0 }),
    [selectedParty, journals]
  );

  // Active TDS list
  const activeTds = useMemo(
    () => tdsEntries.filter((t) => !t.is_deleted).sort((a, b) => b.date.localeCompare(a.date)),
    [tdsEntries]
  );

  const tdsPreview = useMemo(() => {
    const amt = Number(tdsGross) || 0;
    const override = tdsCustomRate.trim() !== '' ? Number(tdsCustomRate) : undefined;
    return calculateTdsDeduction(amt, tdsSection, override);
  }, [tdsGross, tdsSection, tdsCustomRate]);

  const notify = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 4000);
  };

  // One-click Monthly GST & RCM Auto-Posting
  const handleAutoPostMonthlyGst = async () => {
    if (!activeUser.canCreate) {
      notify('Current user role is Read-Only.');
      return;
    }
    const netPayable = Math.max(0, gst.gstr3b.netTaxPayable) + rcmTotalTax;
    if (netPayable <= 0) {
      notify('Net GST + RCM Payable is ₹0.00 (ITC covers Output GST). No challan needed.');
      return;
    }
    try {
      const entry: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `GST-${todayISO().slice(5, 7)}`,
        date: todayISO(),
        side: 'naam',
        partyId: 'sys_gst_out',
        partyName: 'GST Electronic Cash Ledger (PMT-06)',
        partyNameHi: 'GST चालान भुगतान (PMT-06)',
        cashAmount: Math.round(netPayable * 100) / 100,
        discountAmount: 0,
        interestOrExpenseAmount: Math.round(netPayable * 100) / 100,
        interestExpenseLabel: rcmTotalTax > 0 ? 'Monthly GST + RCM Challan' : 'Monthly GST Challan',
        paymentChannel: 'bank',
        narration: `Auto-posted GST3B Net ${formatINR(gst.gstr3b.netTaxPayable)} + RCM ${formatINR(rcmTotalTax)}`,
        updated_at: Date.now(),
      };
      await saveRokadEntry(entry);
      notify(`Posted GST/RCM Liability Challan of ${formatINR(netPayable)} to Bank/Rokad.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to post GST entry.');
    }
  };

  const handleSaveTds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canCreate) {
      notify('Current user role cannot create TDS entries.');
      return;
    }
    const party = parties.find((p) => p.id === tdsPartyId) ?? parties[0];
    if (!party) return;
    const gross = Number(tdsGross) || 0;
    if (gross <= 0) return;

    try {
      await saveTdsEntry({
        id: generateId('tds'),
        date: todayISO(),
        partyId: party.id,
        partyName: party.name,
        section: tdsSection,
        grossAmount: gross,
        tdsRate: tdsPreview.tdsRate,
        tdsAmount: tdsPreview.tdsAmount,
        netPayable: tdsPreview.netPayable,
        notes: tdsNotes.trim() || TDS_SECTIONS[tdsSection].label,
        updated_at: Date.now(),
      });
      setTdsNotes('');
      notify(`TDS ${tdsSection} (${formatINR(tdsPreview.tdsAmount)}) recorded for ${party.name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error saving TDS entry.');
    }
  };

  const handleRecalculateTds = async () => {
    if (!activeUser.canEdit) {
      notify('Current user role cannot modify TDS records.');
      return;
    }
    const r = Number(recalcRate);
    if (!Number.isFinite(r) || r < 0) return;
    const count = await recalculateAndRepostTds(recalcSection, r);
    notify(`Auto-deleted old ${recalcSection} entries & re-posted ${count} recalculated entries @ ${r}%.`);
  };

  const handleMarkBrsReconciled = async () => {
    if (!activeUser.canEdit) {
      notify('Current user role cannot reconcile bank records.');
      return;
    }
    const matchedIds = brsResults.filter((m) => m.status === 'matched' && m.matchedRokadId).map((m) => m.matchedRokadId!);
    let count = 0;
    for (const id of matchedIds) {
      const entry = rokadEntries.find((r) => r.id === id);
      if (entry && !entry.bankReconciled) {
        await saveRokadEntry({ ...entry, bankReconciled: true });
        count++;
      }
    }
    notify(`Reconciled ${count} matched Bank/UPI entries in Rokad Panna.`);
  };

  const handleDraftVoucherFromBankRow = async (bankRow: {
    date: string;
    description: string;
    referenceNo: string;
    withdrawal: number;
    deposit: number;
  }) => {
    if (!activeUser.canCreate) {
      notify('Current user role cannot create bank vouchers.');
      return;
    }
    const isDeposit = bankRow.deposit > 0;
    const amt = isDeposit ? bankRow.deposit : bankRow.withdrawal;
    if (amt <= 0) return;

    // Try matching a party name mentioned inside the bank narration, otherwise use bank/suspense ledger
    const descLower = bankRow.description.toLowerCase();
    const matchedParty =
      parties.find(
        (p) => !p.is_deleted && p.name.trim().length >= 3 && descLower.includes(p.name.trim().toLowerCase())
      ) ??
      parties.find((p) => !p.is_deleted && p.role === 'bank') ??
      parties.find((p) => !p.is_deleted);

    const partyId = matchedParty?.id ?? 'bank_brs_suspense';
    const partyName = matchedParty?.name ?? (isDeposit ? 'Bank Receipt (BRS)' : 'Bank Payment (BRS)');
    const partyNameHi = matchedParty?.nameHi ?? partyName;
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(bankRow.date) ? bankRow.date : todayISO();

    try {
      await saveRokadEntry({
        id: generateId('rkd'),
        voucherNo: `BRS/${Date.now().toString().slice(-4)}`,
        date: cleanDate,
        side: isDeposit ? 'jama' : 'naam',
        partyId,
        partyName,
        partyNameHi,
        cashAmount: amt,
        discountAmount: 0,
        interestOrExpenseAmount: 0,
        interestExpenseLabel: '',
        paymentChannel: 'bank',
        utrOrChequeNo: bankRow.referenceNo || undefined,
        bankReconciled: true,
        narration: `BRS Draft: ${bankRow.description}${bankRow.referenceNo ? ` (${bankRow.referenceNo})` : ''}`,
        updated_at: Date.now(),
      });
      notify(
        `Drafted ${isDeposit ? 'Jama (Receipt)' : 'Naam (Payment)'} bank voucher of ${formatINR(amt)} for "${partyName}" and reconciled.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to draft voucher from bank row.');
    }
  };

  const exportGstJson = () => {
    const payload = {
      gstin: settings.gstin,
      fp: todayISO().slice(5, 7) + todayISO().slice(0, 4),
      b2b: gst.gstr1B2B.map((inv) => ({
        ctin: inv.partyGstin,
        inv: [
          {
            inum: inv.invoiceNo,
            idt: formatDisplayDate(inv.date),
            val: inv.grandTotal,
            pos: inv.partyStateCode,
            rchrg: inv.isRcm ? 'Y' : 'N',
            txval: inv.subTotalTaxable,
            camt: inv.totalCgst,
            samt: inv.totalSgst,
            iamt: inv.totalIgst,
          },
        ],
      })),
      hsn: gst.hsnSummary,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR1_${settings.gstin}_${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Balance sheet groupings
  const balanceSheet = useMemo(() => {
    const assets: Array<{ label: string; amount: number }> = [];
    const liabilities: Array<{ label: string; amount: number }> = [];

    for (const r of trialBalance.rows) {
      if (r.category === 'income' || r.category === 'expense') continue;
      if (r.netAmount > 0) {
        assets.push({ label: lang === 'hi' ? r.accountNameHi : r.accountName, amount: r.netAmount });
      } else if (r.netAmount < 0) {
        liabilities.push({ label: lang === 'hi' ? r.accountNameHi : r.accountName, amount: Math.abs(r.netAmount) });
      }
    }
    assets.push({ label: lang === 'hi' ? 'अंतिम स्टॉक (FIFO मूल्यांकन)' : 'Closing Stock (FIFO Valuation)', amount: stockVal.totalFifoValue });
    if (pnl.netProfit >= 0) {
      liabilities.push({ label: lang === 'hi' ? 'शुद्ध लाभ (Net Profit)' : 'Net Profit (Transferred to Capital)', amount: pnl.netProfit });
    } else {
      assets.push({ label: lang === 'hi' ? 'शुद्ध हानि (Net Loss)' : 'Net Loss', amount: Math.abs(pnl.netProfit) });
    }
    return {
      assets,
      liabilities,
      totalAssets: assets.reduce((s, a) => s + a.amount, 0),
      totalLiabilities: liabilities.reduce((s, l) => s + l.amount, 0),
    };
  }, [trialBalance, stockVal, pnl, lang]);

  const allTabs: Array<{ id: ReportTab; label: string; icon: React.ReactNode; allowed: boolean }> = [
    { id: 'tax_trading', label: 'Tax-Wise Trading', icon: <FileSpreadsheet className="w-3.5 h-3.5" />, allowed: canViewProfit },
    { id: 'pnl', label: 'P&L Statement', icon: <TrendingUp className="w-3.5 h-3.5" />, allowed: canViewProfit },
    { id: 'gst', label: 'GSTR-1 / 3B / RCM', icon: <FileCheck2 className="w-3.5 h-3.5" />, allowed: canViewGST },
    { id: 'gstr2b', label: 'GSTR-2A / 2B Match', icon: <CheckCircle2 className="w-3.5 h-3.5" />, allowed: canViewGST },
    { id: 'tds', label: 'Auto TDS', icon: <Percent className="w-3.5 h-3.5" />, allowed: canViewGST },
    { id: 'brs', label: 'Bank Reco (BRS)', icon: <Landmark className="w-3.5 h-3.5" />, allowed: canViewGST || canViewProfit },
    { id: 'party_ledger', label: isWestern ? 'Account Ledger' : 'Party Khata', icon: <BookOpen className="w-3.5 h-3.5" />, allowed: true },
    { id: 'daybook', label: 'Day Book', icon: <Building2 className="w-3.5 h-3.5" />, allowed: true },
    { id: 'final_ac', label: 'Trial Bal & B/S', icon: <Scale className="w-3.5 h-3.5" />, allowed: canViewProfit },
  ];
  const tabs = allTabs.filter((t) => t.allowed);
  const effectiveTab: ReportTab = tabs.some((t) => t.id === activeTab)
    ? activeTab
    : (tabs[0]?.id ?? 'daybook');

  return (
    <div className="flex flex-col h-full bg-[#F1F5F9] text-slate-900 overflow-hidden">
      {/* Sub-navigation bar */}
      <div className="bg-white border-b border-[#CBD5E1] px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-1 flex-wrap">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`h-[30px] px-2.5 rounded text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                effectiveTab === tab.id
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-slate-50 text-slate-700 border-[#CBD5E1] hover:bg-slate-100'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          {onOpenBahiPrint && (
            <button
              type="button"
              onClick={() => onOpenBahiPrint(effectiveTab === 'daybook' ? 'daybook_rokad' : 'rokad_panna')}
              className="h-[30px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Traditional Bahi
            </button>
          )}
          <span className="px-2 py-0.5 rounded bg-slate-100 border border-[#CBD5E1] font-mono text-[11px] text-slate-700">
            Mode: {isWestern ? 'Western (Dr / Cr)' : 'Mahajani (Jama / Naam)'}
          </span>
          {statusMsg && (
            <span className="px-2.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] font-medium">
              {statusMsg}
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Report Body */}
      <div className="flex-1 overflow-auto p-3 space-y-3">
        {/* 1. ZERO-SUBLEDGER TAX-WISE TRADING ACCOUNT */}
        {effectiveTab === 'tax_trading' && (
          <div className="space-y-3">
            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Tax-Wise Trading Account (0% · 5% · 12% · 18% · 28%)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Zero-Subledger architecture — automatically classified from item GST slabs without manual tax sub-ledgers.
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-slate-700 bg-white border border-[#CBD5E1] px-2 py-1 rounded">
                  {settings.financialYear}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 font-semibold border-r border-[#CBD5E1]">GST Slab</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">Purchase Taxable</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">Input GST (ITC)</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">Sales Taxable</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">Output GST</th>
                      <th className="text-right px-3 font-semibold">Net GST Diff</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taxWiseRows.map((row) => (
                      <tr key={row.gstRate} className="h-[36px] border-b border-[#CBD5E1] hover:bg-slate-50">
                        <td className="px-3 font-semibold text-slate-900 border-r border-[#CBD5E1]">{row.label}</td>
                        <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] border-r border-[#CBD5E1]">
                          {formatINR(row.purchaseTaxable)}
                        </td>
                        <td className="px-3 text-right font-mono tabular-nums text-slate-700 border-r border-[#CBD5E1]">
                          {formatINR(row.purchaseGst)}
                        </td>
                        <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                          {formatINR(row.saleTaxable)}
                        </td>
                        <td className="px-3 text-right font-mono tabular-nums text-slate-700 border-r border-[#CBD5E1]">
                          {formatINR(row.saleGst)}
                        </td>
                        <td
                          className={`px-3 text-right font-mono tabular-nums font-semibold ${
                            row.netTaxDiff >= 0 ? 'text-[#B91C1C]' : 'text-[#047857]'
                          }`}
                        >
                          {formatINR(row.netTaxDiff)}
                        </td>
                      </tr>
                    ))}
                    <tr className="h-[38px] bg-slate-100 font-bold">
                      <td className="px-3 border-r border-[#CBD5E1]">TOTAL ALL SLABS</td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] border-r border-[#CBD5E1]">
                        {formatINR(taxWiseRows.reduce((s, r) => s + r.purchaseTaxable, 0))}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                        {formatINR(taxWiseRows.reduce((s, r) => s + r.purchaseGst, 0))}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                        {formatINR(taxWiseRows.reduce((s, r) => s + r.saleTaxable, 0))}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                        {formatINR(taxWiseRows.reduce((s, r) => s + r.saleGst, 0))}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums">
                        {formatINR(taxWiseRows.reduce((s, r) => s + r.netTaxDiff, 0))}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Broad Account Head Trading Breakdown */}
            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1]">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Broad Account Head Trading Summary (Item Category Grouping)
                </h3>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 font-semibold border-r border-[#CBD5E1]">Account Head</th>
                    <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">Purchase Value</th>
                    <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">Sales Value</th>
                    <th className="text-right px-3 font-semibold">Trading Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {accountHeadSummary.map((h) => (
                    <tr key={h.head} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-medium border-r border-[#CBD5E1]">{h.head}</td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] border-r border-[#CBD5E1]">
                        {formatINR(h.purchases)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                        {formatINR(h.sales)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums font-semibold">
                        {formatINR(h.grossDiff)}
                      </td>
                    </tr>
                  ))}
                  {accountHeadSummary.length === 0 && (
                    <tr className="h-[36px]">
                      <td colSpan={4} className="px-3 text-center text-slate-500">
                        No sales or purchase vouchers recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 2. PROFIT & LOSS STATEMENT */}
        {effectiveTab === 'pnl' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">Total Sales (Taxable)</div>
                <div className="text-lg font-mono tabular-nums font-bold text-[#047857] mt-0.5">
                  {formatINR(pnl.totalSales)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">Total Purchases</div>
                <div className="text-lg font-mono tabular-nums font-bold text-[#B91C1C] mt-0.5">
                  {formatINR(pnl.totalPurchases)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">Closing Stock (FIFO)</div>
                <div className="text-lg font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                  {formatINR(pnl.closingStockValue)}
                </div>
              </div>
              <div
                className={`border rounded p-2.5 ${
                  pnl.netProfit >= 0
                    ? 'bg-[#ECFDF5] border-emerald-300 text-[#047857]'
                    : 'bg-[#FEF2F2] border-red-300 text-[#B91C1C]'
                }`}
              >
                <div className="text-[11px] uppercase font-semibold">Net Profit / Loss</div>
                <div className="text-lg font-mono tabular-nums font-bold mt-0.5">
                  {formatINR(pnl.netProfit)}
                </div>
              </div>
            </div>

            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center gap-1.5">
                {(['summary', 'day', 'item', 'party'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setPnlMode(m)}
                    className={`h-[28px] px-2.5 rounded text-xs font-semibold border ${
                      pnlMode === m
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-slate-700 border-[#CBD5E1]'
                    }`}
                  >
                    {m === 'summary' ? 'P&L Summary' : m === 'day' ? 'Day-Wise' : m === 'item' ? 'Item-Wise' : 'Party-Wise'}
                  </button>
                ))}
              </div>

              {pnlMode === 'summary' && (
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#CBD5E1]">
                  <div>
                    <div className="px-3 py-1.5 bg-[#FEF2F2] text-[#B91C1C] font-bold text-xs border-b border-[#CBD5E1]">
                      EXPENSES & PURCHASES ({isWestern ? 'Debit' : 'Naam'})
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">Total Purchases</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.totalPurchases)}</td>
                        </tr>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">Indirect Expenses, Discounts & Interest Paid</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.indirectExpenses)}</td>
                        </tr>
                        <tr className="h-[36px] font-bold bg-[#ECFDF5] text-[#047857]">
                          <td className="px-3">Estimated Net Profit</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.netProfit)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <div className="px-3 py-1.5 bg-[#ECFDF5] text-[#047857] font-bold text-xs border-b border-[#CBD5E1]">
                      INCOME & SALES ({isWestern ? 'Credit' : 'Jama'})
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">Total Sales (Net Taxable)</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.totalSales)}</td>
                        </tr>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">Other Income (Discounts, Freight, Interest)</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.otherIncome)}</td>
                        </tr>
                        <tr className="h-[36px] border-b border-[#CBD5E1] font-semibold">
                          <td className="px-3">Gross Trading Profit (FIFO Cost Basis)</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.grossProfit)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {pnlMode === 'day' && (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 border-r border-[#CBD5E1]">Date</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">Taxable Sales</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">Est. Cost</th>
                      <th className="text-right px-3">Est. Profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pnl.dayWise.map((d) => (
                      <tr key={d.date} className="h-[36px] border-b border-[#CBD5E1]">
                        <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(d.date)}</td>
                        <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(d.sales)}</td>
                        <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(d.cost)}</td>
                        <td className="px-3 text-right font-mono tabular-nums font-semibold text-[#047857]">{formatINR(d.profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {pnlMode === 'item' && (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 border-r border-[#CBD5E1]">Item Name</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">Base Qty Sold</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">Sales Value</th>
                      <th className="text-right px-3">Est. Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pnl.itemWise.map((it) => (
                      <tr key={it.itemId} className="h-[36px] border-b border-[#CBD5E1]">
                        <td className="px-3 font-medium border-r border-[#CBD5E1]">{it.itemName}</td>
                        <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{it.qtySold}</td>
                        <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(it.sales)}</td>
                        <td className="px-3 text-right font-mono tabular-nums font-semibold text-[#047857]">{formatINR(it.estProfit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {pnlMode === 'party' && (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 border-r border-[#CBD5E1]">Party Name</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">Total Sales</th>
                      <th className="text-right px-3">Est. Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pnl.partyWise.map((p) => (
                      <tr key={p.partyId} className="h-[36px] border-b border-[#CBD5E1]">
                        <td className="px-3 font-medium border-r border-[#CBD5E1]">{p.partyName}</td>
                        <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(p.sales)}</td>
                        <td className="px-3 text-right font-mono tabular-nums font-semibold text-[#047857]">{formatINR(p.estProfit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* 3. GSTR-1 / 3B & MONTHLY RCM AUTO-POSTING */}
        {effectiveTab === 'gst' && (
          <div className="space-y-3">
            <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">GSTR-1, GSTR-3B & Reverse Charge (RCM)</h2>
                <p className="text-[11px] text-slate-500">
                  Pre-built GST & RCM masters with one-click monthly tax payable settlement posting.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleAutoPostMonthlyGst}
                  className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>One-Click Monthly GST & RCM Auto-Post</span>
                </button>
                <button
                  onClick={exportGstJson}
                  className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export GSTR-1 JSON</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">Output GST (Sales)</div>
                <div className="text-base font-mono tabular-nums font-bold text-[#B91C1C]">
                  {formatINR(gst.gstr3b.outwardCgst + gst.gstr3b.outwardSgst + gst.gstr3b.outwardIgst + gst.gstr3b.outwardCess)}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  C:{formatINR(gst.gstr3b.outwardCgst)} · S:{formatINR(gst.gstr3b.outwardSgst)} · I:{formatINR(gst.gstr3b.outwardIgst)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">Input Tax Credit (ITC)</div>
                <div className="text-base font-mono tabular-nums font-bold text-[#047857]">
                  {formatINR(gst.gstr3b.inputCgst + gst.gstr3b.inputSgst + gst.gstr3b.inputIgst)}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  Taxable Pur: {formatINR(gst.gstr3b.inputTaxable)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">RCM Tax Liability</div>
                <div className="text-base font-mono tabular-nums font-bold text-amber-700">
                  {formatINR(rcmTotalTax)}
                </div>
                <div className="text-[11px] text-slate-500">Reverse Charge Purchases</div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">Net GST Cash Payable</div>
                <div className="text-base font-mono tabular-nums font-bold text-slate-900">
                  {formatINR(Math.max(0, gst.gstr3b.netTaxPayable) + rcmTotalTax)}
                </div>
                <div className="text-[11px] text-slate-500">
                  B2B: {gst.gstr1B2B.length} · B2C: {gst.gstr1B2C.length} bills
                </div>
              </div>
            </div>

            {/* HSN Summary Table */}
            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] text-xs font-bold uppercase text-slate-700">
                HSN / SAC Outward Summary (GSTR-1 Table 12)
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">HSN Code</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Description</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Qty</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Taxable Value</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">CGST</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">SGST</th>
                    <th className="text-right px-3">IGST</th>
                  </tr>
                </thead>
                <tbody>
                  {gst.hsnSummary.map((h) => (
                    <tr key={h.hsnCode} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-mono font-semibold border-r border-[#CBD5E1]">{h.hsnCode}</td>
                      <td className="px-3 border-r border-[#CBD5E1]">{h.description}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{h.qty}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(h.taxableValue)}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(h.cgst)}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(h.sgst)}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(h.igst)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. GSTR-2A / 2B RECONCILIATION */}
        {effectiveTab === 'gstr2b' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold uppercase text-slate-700">
                  Upload or Paste GSTR-2A / 2B (CSV / JSON)
                </div>
                <button
                  type="button"
                  onClick={() => gstr2bFileRef.current?.click()}
                  className="h-[28px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3 h-3 shrink-0" />
                  <span>Upload CSV/JSON</span>
                </button>
                <input
                  ref={gstr2bFileRef}
                  type="file"
                  accept=".csv,.json"
                  onChange={handleGstr2bFileUpload}
                  className="hidden"
                />
              </div>
              {gstr2bFileName && (
                <div className="text-[11px] font-mono text-[#047857] bg-[#ECFDF5] border border-emerald-200 rounded px-2 py-1">
                  Loaded: {gstr2bFileName}
                </div>
              )}
              <textarea
                value={gstr2bJson}
                onChange={(e) => setGstr2bJson(e.target.value)}
                rows={12}
                placeholder={'Upload GSTR-2B CSV/JSON or paste JSON array or CSV rows:\nGSTIN,Supplier,Invoice No,Date,Taxable Value,IGST,CGST,SGST\n08AABCU9603R1ZM,Shree Mills,PUR-101,2026-04-05,10000,0,250,250'}
                className="w-full font-mono text-[11px] p-2 border border-[#CBD5E1] rounded bg-slate-50"
              />
              {gstr2bJson && (
                <button
                  type="button"
                  onClick={() => {
                    setGstr2bJson('');
                    setGstr2bFileName('');
                  }}
                  className="h-[32px] px-3 rounded border border-[#CBD5E1] text-xs font-semibold bg-slate-50 hover:bg-slate-100"
                >
                  Clear Data
                </button>
              )}
            </div>
            <div className="lg:col-span-2 bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase text-slate-700">
                  Purchase Register vs GSTR-2B Match Status
                </span>
                {gstr2bResults.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-bold">
                      Matched: {gstr2bResults.filter((r) => r.status === 'matched').length}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-bold">
                      Mismatch: {gstr2bResults.filter((r) => r.status === 'amount_mismatch').length}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] font-bold">
                      Missing: {gstr2bResults.filter((r) => r.status === 'missing_in_books').length}
                    </span>
                  </div>
                )}
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Supplier / GSTIN</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Bill #</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">2B Taxable</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Book Taxable</th>
                    <th className="text-left px-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {gstr2bResults.map((m, idx) => (
                    <tr key={idx} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 border-r border-[#CBD5E1]">
                        <div className="font-medium">{m.record.supplierName}</div>
                        <div className="font-mono text-[10px] text-slate-500">{m.record.supplierGstin}</div>
                      </td>
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{m.record.invoiceNo}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                        {formatINR(m.record.taxableValue)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                        {m.bookTaxable !== undefined ? formatINR(m.bookTaxable) : '—'}
                      </td>
                      <td className="px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            m.status === 'matched'
                              ? 'bg-[#ECFDF5] text-[#047857]'
                              : m.status === 'amount_mismatch'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-[#FEF2F2] text-[#B91C1C]'
                          }`}
                        >
                          {m.status === 'matched'
                            ? 'Matched'
                            : m.status === 'amount_mismatch'
                              ? `Diff ${formatINR(m.difference ?? 0)}`
                              : 'Missing in Books'}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {gstr2bResults.length === 0 && (
                    <tr className="h-[44px]">
                      <td colSpan={5} className="px-3 text-center text-slate-500">
                        Upload a GST Portal GSTR-2B CSV/JSON file or paste rows on the left to match against your Purchase Register.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 5. AUTO TDS REGISTER & RECALCULATION */}
        {effectiveTab === 'tds' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* New TDS Entry */}
              <form onSubmit={handleSaveTds} className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
                <div className="text-xs font-bold uppercase text-slate-800">Record Auto TDS Deduction</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Party / Deductee</label>
                    <select
                      value={tdsPartyId}
                      onChange={(e) => setTdsPartyId(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {parties
                        .filter((p) => !p.is_deleted)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Section</label>
                    <select
                      value={tdsSection}
                      onChange={(e) => setTdsSection(e.target.value as TdsEntry['section'])}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {(Object.keys(TDS_SECTIONS) as Array<TdsEntry['section']>).map((sec) => (
                        <option key={sec} value={sec}>
                          {TDS_SECTIONS[sec].label} ({TDS_SECTIONS[sec].defaultRate}%)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Gross Amount (₹)</label>
                    <input
                      type="number"
                      value={tdsGross}
                      onChange={(e) => setTdsGross(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      Rate % (Blank = Default {TDS_SECTIONS[tdsSection].defaultRate}%)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder={String(TDS_SECTIONS[tdsSection].defaultRate)}
                      value={tdsCustomRate}
                      onChange={(e) => setTdsCustomRate(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between bg-slate-50 border border-[#CBD5E1] rounded px-2.5 py-1.5 text-xs">
                  <span>
                    TDS @ <strong className="font-mono">{tdsPreview.tdsRate}%</strong>:{' '}
                    <strong className="font-mono text-[#B91C1C]">{formatINR(tdsPreview.tdsAmount)}</strong> · Net Payable:{' '}
                    <strong className="font-mono text-[#047857]">{formatINR(tdsPreview.netPayable)}</strong>
                  </span>
                  <button
                    type="submit"
                    className="h-[30px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Post TDS</span>
                  </button>
                </div>
              </form>

              {/* TDS Rate Revision Bulk Recalculate & Auto-Repost */}
              <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-col justify-between gap-2">
                <div>
                  <div className="text-xs font-bold uppercase text-slate-800">
                    TDS Rate Revision — Auto-Delete Old & Re-Post
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    If a TDS section rate is amended mid-year or PAN was updated, recalculate all entries under that section and auto-repost cleanly.
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Section</label>
                    <select
                      value={recalcSection}
                      onChange={(e) => setRecalcSection(e.target.value as TdsEntry['section'])}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {(Object.keys(TDS_SECTIONS) as Array<TdsEntry['section']>).map((sec) => (
                        <option key={sec} value={sec}>
                          {sec}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Revised Rate %</label>
                    <input
                      type="number"
                      step="0.1"
                      value={recalcRate}
                      onChange={(e) => setRecalcRate(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleRecalculateTds}
                    className="h-[34px] px-3 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center justify-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Recalculate & Re-Post</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Date</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Party</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Section</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Gross Amt</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Rate %</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">TDS Deducted</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Net Payable</th>
                    <th className="text-left px-3">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {activeTds.map((t) => (
                    <tr key={t.id} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(t.date)}</td>
                      <td className="px-3 font-medium border-r border-[#CBD5E1]">{t.partyName}</td>
                      <td className="px-3 font-mono font-semibold border-r border-[#CBD5E1]">{t.section}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(t.grossAmount)}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{t.tdsRate}%</td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] font-semibold border-r border-[#CBD5E1]">
                        {formatINR(t.tdsAmount)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                        {formatINR(t.netPayable)}
                      </td>
                      <td className="px-3 text-slate-600">{t.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 6. AUTO BANK RECONCILIATION (BRS) */}
        {effectiveTab === 'brs' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-col gap-2">
              <div className="text-xs font-bold uppercase text-slate-700">Bank Statement CSV (Date,Desc,Ref,Dr,Cr)</div>
              <textarea
                value={bankCsv}
                onChange={(e) => setBankCsv(e.target.value)}
                rows={10}
                className="w-full font-mono text-[11px] p-2 border border-[#CBD5E1] rounded bg-slate-50"
              />
              <button
                onClick={handleMarkBrsReconciled}
                className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800"
              >
                Mark Matched Entries Reconciled
              </button>
            </div>
            <div className="lg:col-span-2 bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between text-xs">
                <span className="font-bold uppercase text-slate-700">Auto-Reconciliation Results</span>
                <span className="font-mono text-slate-600">
                  Matched: {brsResults.filter((r) => r.status === 'matched').length} / {brsResults.length}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Date</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Bank Narration / UTR</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Withdrawal</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Deposit</th>
                    <th className="text-left px-3">Book Match</th>
                  </tr>
                </thead>
                <tbody>
                  {brsResults.map((res, idx) => (
                    <tr key={idx} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{res.bankRow.date}</td>
                      <td className="px-3 border-r border-[#CBD5E1]">
                        <div className="font-medium">{res.bankRow.description}</div>
                        <div className="font-mono text-[10px] text-slate-500">{res.bankRow.referenceNo}</div>
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] border-r border-[#CBD5E1]">
                        {res.bankRow.withdrawal > 0 ? formatINR(res.bankRow.withdrawal) : '—'}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                        {res.bankRow.deposit > 0 ? formatINR(res.bankRow.deposit) : '—'}
                      </td>
                      <td className="px-3">
                        {res.status === 'matched' ? (
                          <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-semibold">
                            {res.matchedParty} ({res.matchReason})
                          </span>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] font-semibold">
                              Unmatched
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDraftVoucherFromBankRow(res.bankRow)}
                              className="h-[24px] inline-flex items-center gap-1 px-2 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap"
                            >
                              <Plus className="w-3 h-3" />
                              Draft Voucher
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 7. PARTY LEDGER / KHATA STATEMENT */}
        {effectiveTab === 'party_ledger' && (
          <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="text-xs font-semibold text-slate-700">Select Party:</label>
                <select
                  value={selectedParty?.id ?? ''}
                  onChange={(e) => setSelectedPartyId(e.target.value)}
                  className="h-[32px] px-2 text-xs border border-[#CBD5E1] rounded bg-white min-w-[220px]"
                >
                  {parties
                    .filter((p) => !p.is_deleted)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {lang === 'hi' ? p.nameHi : p.name} ({p.city || p.stateName})
                      </option>
                    ))}
                </select>
              </div>
              <div className="text-xs font-mono font-bold">
                Closing Balance:{' '}
                <span className={partyLedger.closingBalance >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                  {formatINR(Math.abs(partyLedger.closingBalance))}{' '}
                  {partyLedger.closingBalance >= 0
                    ? isWestern
                      ? 'Dr'
                      : 'Lena'
                    : isWestern
                      ? 'Cr'
                      : 'Dena'}
                </span>
              </div>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                  <th className="text-left px-3 border-r border-[#CBD5E1]">Date</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">Voucher #</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">Particulars</th>
                  <th className="text-right px-3 border-r border-[#CBD5E1]">{lblNaam}</th>
                  <th className="text-right px-3 border-r border-[#CBD5E1]">{lblJama}</th>
                  <th className="text-right px-3">Running Balance</th>
                </tr>
              </thead>
              <tbody>
                {partyLedger.rows.map((r, i) => (
                  <tr key={i} className="h-[36px] border-b border-[#CBD5E1] hover:bg-slate-50">
                    <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(r.date)}</td>
                    <td className="px-3 font-mono border-r border-[#CBD5E1]">{r.voucherNo}</td>
                    <td className="px-3 border-r border-[#CBD5E1]">{r.description}</td>
                    <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] border-r border-[#CBD5E1]">
                      {r.naamAmount > 0 ? formatINR(r.naamAmount) : '—'}
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                      {r.jamaAmount > 0 ? formatINR(r.jamaAmount) : '—'}
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums font-semibold">
                      {formatINR(Math.abs(r.runningBalance))}{' '}
                      <span className="text-[10px] text-slate-500">
                        {r.runningBalance >= 0 ? (isWestern ? 'Dr' : 'Lena') : isWestern ? 'Cr' : 'Dena'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 8. DAY BOOK */}
        {effectiveTab === 'daybook' && (
          <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] text-xs font-bold uppercase text-slate-700">
              Complete Day Book ({journals.length} Balanced Journal Vouchers)
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                  <th className="text-left px-3 border-r border-[#CBD5E1]">Date</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">Voucher #</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">Description</th>
                  <th className="text-right px-3 border-r border-[#CBD5E1]">{isWestern ? 'Debit Total' : 'Naam Side'}</th>
                  <th className="text-right px-3">{isWestern ? 'Credit Total' : 'Jama Side'}</th>
                </tr>
              </thead>
              <tbody>
                {[...journals].reverse().map((j) => {
                  const inSum = j.lines.reduce((s, l) => s + l.inflowSide, 0);
                  const outSum = j.lines.reduce((s, l) => s + l.outflowSide, 0);
                  return (
                    <tr key={j.id} className="h-[36px] border-b border-[#CBD5E1] hover:bg-slate-50">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(j.date)}</td>
                      <td className="px-3 font-mono font-semibold border-r border-[#CBD5E1]">{j.voucherNo}</td>
                      <td className="px-3 border-r border-[#CBD5E1]">{j.description}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(inSum)}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(outSum)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* 9. TRIAL BALANCE & BALANCE SHEET */}
        {effectiveTab === 'final_ac' && (
          <div className="space-y-3">
            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-slate-800">
                  Trial Balance ({isWestern ? 'Debit / Credit' : 'Naam / Jama'})
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    trialBalance.isBalanced ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {trialBalance.isBalanced ? 'Balanced to Exact Paisa' : 'Out of Balance'}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Account Head</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Group</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{isWestern ? 'Debit (Dr)' : 'Naam (Left)'}</th>
                    <th className="text-right px-3">{isWestern ? 'Credit (Cr)' : 'Jama (Right)'}</th>
                  </tr>
                </thead>
                <tbody>
                  {trialBalance.rows.map((r) => (
                    <tr key={r.accountId} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-medium border-r border-[#CBD5E1]">
                        {lang === 'hi' ? r.accountNameHi : r.accountName}
                      </td>
                      <td className="px-3 uppercase text-[10px] text-slate-500 border-r border-[#CBD5E1]">{r.category}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                        {formatINR(r.naamTotal)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(r.jamaTotal)}</td>
                    </tr>
                  ))}
                  <tr className="h-[38px] bg-slate-100 font-bold">
                    <td colSpan={2} className="px-3 border-r border-[#CBD5E1]">
                      GRAND TOTAL
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                      {formatINR(trialBalance.totalNaam)}
                    </td>
                    <td className="px-3 text-right font-mono tabular-nums">{formatINR(trialBalance.totalJama)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Balance Sheet */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
                <div className="px-3 py-2 bg-[#FEF2F2] text-[#B91C1C] border-b border-[#CBD5E1] text-xs font-bold uppercase">
                  Liabilities & Capital ({isWestern ? 'Credit' : 'Dena / Jama'})
                </div>
                <table className="w-full text-xs">
                  <tbody>
                    {balanceSheet.liabilities.map((l, i) => (
                      <tr key={i} className="h-[36px] border-b border-[#CBD5E1]">
                        <td className="px-3">{l.label}</td>
                        <td className="px-3 text-right font-mono tabular-nums">{formatINR(l.amount)}</td>
                      </tr>
                    ))}
                    <tr className="h-[38px] bg-slate-100 font-bold">
                      <td className="px-3">Total Liabilities & Capital</td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(balanceSheet.totalLiabilities)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
                <div className="px-3 py-2 bg-[#ECFDF5] text-[#047857] border-b border-[#CBD5E1] text-xs font-bold uppercase">
                  Assets & Receivables ({isWestern ? 'Debit' : 'Lena / Sampatti'})
                </div>
                <table className="w-full text-xs">
                  <tbody>
                    {balanceSheet.assets.map((a, i) => (
                      <tr key={i} className="h-[36px] border-b border-[#CBD5E1]">
                        <td className="px-3">{a.label}</td>
                        <td className="px-3 text-right font-mono tabular-nums">{formatINR(a.amount)}</td>
                      </tr>
                    ))}
                    <tr className="h-[38px] bg-slate-100 font-bold">
                      <td className="px-3">Total Assets</td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(balanceSheet.totalAssets)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
