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
import {
  formatDisplayDate,
  formatFinancialYear,
  formatINR,
  todayISO,
  tr,
  translateStateName,
  translateSystemAccount,
} from '../i18n/translations';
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

const TDS_SECTION_HI: Record<TdsEntry['section'], string> = {
  '194C': 'धारा 194C — ठेकेदार / परिवहन भुगतान',
  '194J': 'धारा 194J — पेशेवर / तकनीकी सेवा शुल्क',
  '194H': 'धारा 194H — कमीशन व दलाली',
  '194I': 'धारा 194I — किराया भुगतान',
  '194Q': 'धारा 194Q — माल खरीद पर स्रोत कर',
};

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
  const lblNaam = isWestern
    ? tr(lang, 'Debit (Dr)', 'डेबिट')
    : tr(lang, 'Naam (Lena +)', 'नाम (लेना +)');
  const lblJama = isWestern
    ? tr(lang, 'Credit (Cr)', 'क्रेडिट')
    : tr(lang, 'Jama (Dena +)', 'जमा (देना +)');

  const translateCategory = (cat: string) => {
    if (lang === 'en') return cat;
    const c = cat.toLowerCase();
    if (c === 'asset') return 'संपत्ति';
    if (c === 'liability') return 'दायित्व';
    if (c === 'income') return 'आय';
    if (c === 'expense') return 'खर्च';
    if (c === 'party') return 'पार्टी';
    if (c === 'capital') return 'पूंजी';
    return cat;
  };

  const translateSlabLabel = (gstRate: number, fallback: string) => {
    if (lang === 'en') return fallback;
    if (gstRate === 0) return 'कर-मुक्त (0%)';
    return `जीएसटी ${gstRate}% स्लैब`;
  };

  const taxWiseRows = useMemo(() => computeTaxWiseTradingAccount(invoices), [invoices]);
  const pnl = useMemo(() => computeProfitAndLoss(journals, invoices, items), [journals, invoices, items]);
  const gst = useMemo(() => computeGstReports(invoices), [invoices]);
  const trialBalance = useMemo(() => computeTrialBalance(journals), [journals]);
  const stockVal = useMemo(() => computeStockValuation(items), [items]);

  // Broad Account Head Trading summary
  const accountHeadSummary = useMemo(() => {
    const fallbackHead = tr(lang, 'General Trading A/c', 'सामान्य व्यापार खाता');
    const itemHeadMap = new Map(items.map((i) => [i.id, i.accountHead || i.category || fallbackHead]));
    const agg = new Map<string, { head: string; sales: number; purchases: number; grossDiff: number }>();
    for (const inv of invoices) {
      if (inv.is_deleted || (inv.type !== 'sale' && inv.type !== 'purchase')) continue;
      for (const l of inv.lines) {
        const rawHead = itemHeadMap.get(l.itemId) || fallbackHead;
        const head =
          lang === 'hi' && (rawHead === 'Trading Goods A/c' || rawHead === 'General Trading A/c')
            ? 'सामान्य व्यापार खाता'
            : rawHead;
        const rec = agg.get(head) ?? { head, sales: 0, purchases: 0, grossDiff: 0 };
        if (inv.type === 'sale') rec.sales += l.taxableValue;
        else rec.purchases += l.taxableValue;
        rec.grossDiff = rec.sales - rec.purchases;
        agg.set(head, rec);
      }
    }
    return Array.from(agg.values()).sort((a, b) => b.sales - a.sales);
  }, [items, invoices, lang]);

  // RCM invoices summary
  const rcmTotalTax = useMemo(() => {
    return invoices
      .filter((i) => !i.is_deleted && i.type === 'purchase' && i.isRcm)
      .reduce((s, i) => s + i.totalCgst + i.totalSgst + i.totalIgst, 0);
  }, [invoices]);

  // GSTR-2B parsed & matched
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
          notify(tr(lang, 'No valid GSTR-2B invoice rows found in CSV.', 'फ़ाइल में कोई मान्य जीएसटीआर-2बी प्रविष्टि नहीं मिली।'));
        } else {
          setGstr2bJson(JSON.stringify(rows, null, 2));
          notify(
            tr(
              lang,
              `Loaded ${rows.length} GSTR-2B rows from ${file.name} and reconciled.`,
              `${file.name} से ${rows.length} जीएसटीआर-2बी प्रविष्टियाँ लोड व मिलान की गईं।`
            )
          );
        }
      } else {
        setGstr2bJson(text);
        notify(tr(lang, `Loaded GSTR-2B file ${file.name}.`, `जीएसटीआर-2बी फ़ाइल ${file.name} लोड हुई।`));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : tr(lang, 'Unable to read GSTR-2B file.', 'जीएसटीआर-2बी फ़ाइल पढ़ी नहीं जा सकी।'));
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
      notify(tr(lang, 'Current user role is Read-Only.', 'वर्तमान उपयोगकर्ता को केवल देखने का अधिकार है।'));
      return;
    }
    const netPayable = Math.max(0, gst.gstr3b.netTaxPayable) + rcmTotalTax;
    if (netPayable <= 0) {
      notify(
        tr(
          lang,
          'Net GST + RCM Payable is ₹0.00 (ITC covers Output GST). No challan needed.',
          'शुद्ध देय जीएसटी + आरसीएम ₹0.00 है (इनपुट टैक्स क्रेडिट पर्याप्त है)। चालान आवश्यक नहीं।'
        )
      );
      return;
    }
    try {
      const entry: RokadEntry = {
        id: generateId('rkd'),
        voucherNo: `GST-${todayISO().slice(5, 7)}`,
        date: todayISO(),
        side: 'naam',
        partyId: 'sys_gst_out',
        partyName: 'GST Electronic Cash Ledger',
        partyNameHi: 'जीएसटी नकद चालान भुगतान',
        cashAmount: Math.round(netPayable * 100) / 100,
        discountAmount: 0,
        interestOrExpenseAmount: Math.round(netPayable * 100) / 100,
        interestExpenseLabel:
          rcmTotalTax > 0
            ? tr(lang, 'Monthly GST + RCM Challan', 'मासिक जीएसटी व आरसीएम चालान')
            : tr(lang, 'Monthly GST Challan', 'मासिक जीएसटी चालान'),
        paymentChannel: 'bank',
        narration: tr(
          lang,
          `Auto-posted GSTR-3B Net ${formatINR(gst.gstr3b.netTaxPayable)} + RCM ${formatINR(rcmTotalTax)}`,
          `स्वतः दर्ज जीएसटीआर-3बी शुद्ध ${formatINR(gst.gstr3b.netTaxPayable)} + आरसीएम ${formatINR(rcmTotalTax)}`
        ),
        updated_at: Date.now(),
      };
      await saveRokadEntry(entry);
      notify(
        tr(
          lang,
          `Posted GST/RCM Liability Challan of ${formatINR(netPayable)} to Bank/Rokad.`,
          `${formatINR(netPayable)} का जीएसटी/आरसीएम चालान बैंक/रोकड़ में दर्ज हुआ।`
        )
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : tr(lang, 'Failed to post GST entry.', 'जीएसटी प्रविष्टि दर्ज करने में विफल।'));
    }
  };

  const handleSaveTds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canCreate) {
      notify(tr(lang, 'Current user role cannot create TDS entries.', 'वर्तमान भूमिका टीडीएस प्रविष्टि नहीं बना सकती।'));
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
        partyName: lang === 'hi' ? party.nameHi : party.name,
        section: tdsSection,
        grossAmount: gross,
        tdsRate: tdsPreview.tdsRate,
        tdsAmount: tdsPreview.tdsAmount,
        netPayable: tdsPreview.netPayable,
        notes: tdsNotes.trim() || (lang === 'hi' ? TDS_SECTION_HI[tdsSection] : TDS_SECTIONS[tdsSection].label),
        updated_at: Date.now(),
      });
      setTdsNotes('');
      notify(
        tr(
          lang,
          `TDS ${tdsSection} (${formatINR(tdsPreview.tdsAmount)}) recorded for ${party.name}.`,
          `${party.nameHi} के लिए धारा ${tdsSection} टीडीएस (${formatINR(tdsPreview.tdsAmount)}) दर्ज किया गया।`
        )
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : tr(lang, 'Error saving TDS entry.', 'टीडीएस सहेजने में त्रुटि।'));
    }
  };

  const handleRecalculateTds = async () => {
    if (!activeUser.canEdit) {
      notify(tr(lang, 'Current user role cannot modify TDS records.', 'वर्तमान भूमिका टीडीएस रिकॉर्ड नहीं बदल सकती।'));
      return;
    }
    const r = Number(recalcRate);
    if (!Number.isFinite(r) || r < 0) return;
    const count = await recalculateAndRepostTds(recalcSection, r);
    notify(
      tr(
        lang,
        `Auto-deleted old ${recalcSection} entries & re-posted ${count} recalculated entries @ ${r}%.`,
        `धारा ${recalcSection} की पुरानी प्रविष्टियाँ हटाकर ${r}% दर से ${count} प्रविष्टियाँ पुनः दर्ज की गईं।`
      )
    );
  };

  const handleMarkBrsReconciled = async () => {
    if (!activeUser.canEdit) {
      notify(tr(lang, 'Current user role cannot reconcile bank records.', 'वर्तमान भूमिका बैंक मिलान नहीं कर सकती।'));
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
    notify(
      tr(
        lang,
        `Reconciled ${count} matched Bank/UPI entries in Rokad Panna.`,
        `रोकड़ पन्ना में ${count} मिलान हुई बैंक/यूपीआई प्रविष्टियाँ चिह्नित की गईं।`
      )
    );
  };

  const handleDraftVoucherFromBankRow = async (bankRow: {
    date: string;
    description: string;
    referenceNo: string;
    withdrawal: number;
    deposit: number;
  }) => {
    if (!activeUser.canCreate) {
      notify(tr(lang, 'Current user role cannot create bank vouchers.', 'वर्तमान भूमिका बैंक वाउचर नहीं बना सकती।'));
      return;
    }
    const isDeposit = bankRow.deposit > 0;
    const amt = isDeposit ? bankRow.deposit : bankRow.withdrawal;
    if (amt <= 0) return;

    const descLower = bankRow.description.toLowerCase();
    const matchedParty =
      parties.find(
        (p) => !p.is_deleted && p.name.trim().length >= 3 && descLower.includes(p.name.trim().toLowerCase())
      ) ??
      parties.find((p) => !p.is_deleted && p.role === 'bank') ??
      parties.find((p) => !p.is_deleted);

    const partyId = matchedParty?.id ?? 'bank_brs_suspense';
    const partyName = matchedParty?.name ?? (isDeposit ? 'Bank Receipt' : 'Bank Payment');
    const partyNameHi = matchedParty?.nameHi ?? (isDeposit ? 'बैंक आवक' : 'बैंक भुगतान');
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
        narration: `${tr(lang, 'Bank Match:', 'बैंक मिलान:')} ${bankRow.description}${bankRow.referenceNo ? ` (${bankRow.referenceNo})` : ''}`,
        updated_at: Date.now(),
      });
      notify(
        tr(
          lang,
          `Drafted ${isDeposit ? 'Jama (Receipt)' : 'Naam (Payment)'} bank voucher of ${formatINR(amt)} for "${partyName}" and reconciled.`,
          `"${partyNameHi}" के लिए ${formatINR(amt)} का ${isDeposit ? 'जमा' : 'नाम'} बैंक वाउचर बनाकर मिलान किया गया।`
        )
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : tr(lang, 'Unable to draft voucher from bank row.', 'बैंक पंक्ति से वाउचर नहीं बन सका।'));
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
      const lbl =
        lang === 'hi'
          ? translateSystemAccount(lang, r.accountId || r.accountNameHi || r.accountName)
          : r.accountName;
      if (r.netAmount > 0) {
        assets.push({ label: lbl, amount: r.netAmount });
      } else if (r.netAmount < 0) {
        liabilities.push({ label: lbl, amount: Math.abs(r.netAmount) });
      }
    }
    assets.push({
      label: tr(lang, 'Closing Stock (FIFO Valuation)', 'अंतिम स्टॉक (क्रमबद्ध मूल्यांकन)'),
      amount: stockVal.totalFifoValue,
    });
    if (pnl.netProfit >= 0) {
      liabilities.push({
        label: tr(lang, 'Net Profit (Transferred to Capital)', 'शुद्ध लाभ (पूंजी खाते में अंतरित)'),
        amount: pnl.netProfit,
      });
    } else {
      assets.push({
        label: tr(lang, 'Net Loss', 'शुद्ध हानि'),
        amount: Math.abs(pnl.netProfit),
      });
    }
    return {
      assets,
      liabilities,
      totalAssets: assets.reduce((s, a) => s + a.amount, 0),
      totalLiabilities: liabilities.reduce((s, l) => s + l.amount, 0),
    };
  }, [trialBalance, stockVal, pnl, lang]);

  const allTabs: Array<{ id: ReportTab; label: string; icon: React.ReactNode; allowed: boolean }> = [
    { id: 'tax_trading', label: tr(lang, 'Tax-Wise Trading', 'कर-वार व्यापार खाता'), icon: <FileSpreadsheet className="w-3.5 h-3.5" />, allowed: canViewProfit },
    { id: 'pnl', label: tr(lang, 'P&L Statement', 'लाभ-हानि विवरण'), icon: <TrendingUp className="w-3.5 h-3.5" />, allowed: canViewProfit },
    { id: 'gst', label: tr(lang, 'GSTR-1 / 3B / RCM', 'जीएसटीआर-1 / 3बी / आरसीएम'), icon: <FileCheck2 className="w-3.5 h-3.5" />, allowed: canViewGST },
    { id: 'gstr2b', label: tr(lang, 'GSTR-2A / 2B Match', 'जीएसटीआर-2ए/2बी मिलान'), icon: <CheckCircle2 className="w-3.5 h-3.5" />, allowed: canViewGST },
    { id: 'tds', label: tr(lang, 'Auto TDS', 'स्वतः टीडीएस'), icon: <Percent className="w-3.5 h-3.5" />, allowed: canViewGST },
    { id: 'brs', label: tr(lang, 'Bank Reco (BRS)', 'बैंक मिलान'), icon: <Landmark className="w-3.5 h-3.5" />, allowed: canViewGST || canViewProfit },
    {
      id: 'party_ledger',
      label: isWestern ? tr(lang, 'Account Ledger', 'खाता बही') : tr(lang, 'Party Khata', 'पार्टी खाता'),
      icon: <BookOpen className="w-3.5 h-3.5" />,
      allowed: true,
    },
    { id: 'daybook', label: tr(lang, 'Day Book', 'रोजनामचा'), icon: <Building2 className="w-3.5 h-3.5" />, allowed: true },
    { id: 'final_ac', label: tr(lang, 'Trial Bal & B/S', 'तलपट व आर्थिक चिट्ठा'), icon: <Scale className="w-3.5 h-3.5" />, allowed: canViewProfit },
  ];
  const tabs = allTabs.filter((tabItem) => tabItem.allowed);
  const effectiveTab: ReportTab = tabs.some((tabItem) => tabItem.id === activeTab)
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
              {tr(lang, 'Print Traditional Bahi', 'पारंपरिक बही प्रिंट करें')}
            </button>
          )}
          <span className="px-2 py-0.5 rounded bg-slate-100 border border-[#CBD5E1] font-mono text-[11px] text-slate-700">
            {tr(lang, 'Mode:', 'शैली:')}{' '}
            {isWestern
              ? tr(lang, 'Western (Dr / Cr)', 'पश्चिमी (डेबिट / क्रेडिट)')
              : tr(lang, 'Mahajani (Jama / Naam)', 'महाजनी (जमा / नाम)')}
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
                    {tr(
                      lang,
                      'Tax-Wise Trading Account (0% · 5% · 12% · 18% · 28%)',
                      'कर-वार व्यापार खाता (0% · 5% · 12% · 18% · 28%)'
                    )}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {tr(
                      lang,
                      'Zero-Subledger architecture — automatically classified from item GST slabs without manual tax sub-ledgers.',
                      'आइटम की जीएसटी दरों के आधार पर स्वतः वर्गीकृत व्यापार खाता — अलग से टैक्स उप-खाता बनाने की आवश्यकता नहीं।'
                    )}
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-slate-700 bg-white border border-[#CBD5E1] px-2 py-1 rounded">
                  {formatFinancialYear(lang, settings.financialYear)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'GST Slab', 'जीएसटी स्लैब')}</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Purchase Taxable', 'कर-योग्य खरीद')}</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Input GST (ITC)', 'इनपुट जीएसटी (क्रेडिट)')}</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Sales Taxable', 'कर-योग्य बिक्री')}</th>
                      <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Output GST', 'आउटपुट जीएसटी')}</th>
                      <th className="text-right px-3 font-semibold">{tr(lang, 'Net GST Diff', 'शुद्ध जीएसटी अंतर')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taxWiseRows.map((row) => (
                      <tr key={row.gstRate} className="h-[36px] border-b border-[#CBD5E1] hover:bg-slate-50">
                        <td className="px-3 font-semibold text-slate-900 border-r border-[#CBD5E1]">
                          {translateSlabLabel(row.gstRate, row.label)}
                        </td>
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
                      <td className="px-3 border-r border-[#CBD5E1]">{tr(lang, 'TOTAL ALL SLABS', 'सभी स्लैब का कुल योग')}</td>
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
                  {tr(lang, 'Broad Account Head Trading Summary (Item Category Grouping)', 'खाता शीर्ष-वार व्यापार सारांश (आइटम श्रेणी अनुसार)')}
                </h3>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Account Head', 'खाता शीर्ष')}</th>
                    <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Purchase Value', 'खरीद मूल्य')}</th>
                    <th className="text-right px-3 font-semibold border-r border-[#CBD5E1]">{tr(lang, 'Sales Value', 'बिक्री मूल्य')}</th>
                    <th className="text-right px-3 font-semibold">{tr(lang, 'Trading Margin', 'व्यापारिक मार्जिन')}</th>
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
                        {tr(lang, 'No sales or purchase vouchers recorded yet.', 'अभी तक कोई बिक्री या खरीद बिल दर्ज नहीं हुआ है।')}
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
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'Total Sales (Taxable)', 'कुल बिक्री (कर-योग्य)')}
                </div>
                <div className="text-lg font-mono tabular-nums font-bold text-[#047857] mt-0.5">
                  {formatINR(pnl.totalSales)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'Total Purchases', 'कुल खरीद')}
                </div>
                <div className="text-lg font-mono tabular-nums font-bold text-[#B91C1C] mt-0.5">
                  {formatINR(pnl.totalPurchases)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'Closing Stock (FIFO)', 'अंतिम स्टॉक (क्रमबद्ध)')}
                </div>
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
                <div className="text-[11px] uppercase font-semibold">
                  {tr(lang, 'Net Profit / Loss', 'शुद्ध लाभ / हानि')}
                </div>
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
                    {m === 'summary'
                      ? tr(lang, 'P&L Summary', 'लाभ-हानि सारांश')
                      : m === 'day'
                      ? tr(lang, 'Day-Wise', 'तिथि-वार')
                      : m === 'item'
                      ? tr(lang, 'Item-Wise', 'आइटम-वार')
                      : tr(lang, 'Party-Wise', 'पार्टी-वार')}
                  </button>
                ))}
              </div>

              {pnlMode === 'summary' && (
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#CBD5E1]">
                  <div>
                    <div className="px-3 py-1.5 bg-[#FEF2F2] text-[#B91C1C] font-bold text-xs border-b border-[#CBD5E1]">
                      {tr(lang, 'EXPENSES & PURCHASES', 'खर्च व खरीद')} (
                      {isWestern ? tr(lang, 'Debit', 'डेबिट') : tr(lang, 'Naam', 'नाम')})
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">{tr(lang, 'Total Purchases', 'कुल खरीद')}</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.totalPurchases)}</td>
                        </tr>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">{tr(lang, 'Indirect Expenses, Discounts & Interest Paid', 'अप्रत्यक्ष खर्च, छूट व दिया गया ब्याज')}</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.indirectExpenses)}</td>
                        </tr>
                        <tr className="h-[36px] font-bold bg-[#ECFDF5] text-[#047857]">
                          <td className="px-3">{tr(lang, 'Estimated Net Profit', 'अनुमानित शुद्ध लाभ')}</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.netProfit)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <div className="px-3 py-1.5 bg-[#ECFDF5] text-[#047857] font-bold text-xs border-b border-[#CBD5E1]">
                      {tr(lang, 'INCOME & SALES', 'आय व बिक्री')} (
                      {isWestern ? tr(lang, 'Credit', 'क्रेडिट') : tr(lang, 'Jama', 'जमा')})
                    </div>
                    <table className="w-full text-xs">
                      <tbody>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">{tr(lang, 'Total Sales (Net Taxable)', 'कुल बिक्री (शुद्ध कर-योग्य)')}</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.totalSales)}</td>
                        </tr>
                        <tr className="h-[36px] border-b border-[#CBD5E1]">
                          <td className="px-3">{tr(lang, 'Other Income (Discounts, Freight, Interest)', 'अन्य आय (छूट, भाड़ा, ब्याज)')}</td>
                          <td className="px-3 text-right font-mono tabular-nums">{formatINR(pnl.otherIncome)}</td>
                        </tr>
                        <tr className="h-[36px] border-b border-[#CBD5E1] font-semibold">
                          <td className="px-3">{tr(lang, 'Gross Trading Profit (FIFO Cost Basis)', 'सकल व्यापारिक लाभ (क्रमबद्ध लागत आधार)')}</td>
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
                      <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Date', 'तिथि')}</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Taxable Sales', 'कर-योग्य बिक्री')}</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Est. Cost', 'अनुमानित लागत')}</th>
                      <th className="text-right px-3">{tr(lang, 'Est. Profit', 'अनुमानित लाभ')}</th>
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
                      <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Item Name', 'आइटम का नाम')}</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Base Qty Sold', 'बिकी मात्रा')}</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Sales Value', 'बिक्री मूल्य')}</th>
                      <th className="text-right px-3">{tr(lang, 'Est. Margin', 'अनुमानित मार्जिन')}</th>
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
                      <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Party Name', 'पार्टी का नाम')}</th>
                      <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Total Sales', 'कुल बिक्री')}</th>
                      <th className="text-right px-3">{tr(lang, 'Est. Margin', 'अनुमानित मार्जिन')}</th>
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
                <h2 className="text-sm font-bold text-slate-900">
                  {tr(lang, 'GSTR-1, GSTR-3B & Reverse Charge (RCM)', 'जीएसटीआर-1, जीएसटीआर-3बी व रिवर्स चार्ज (आरसीएम)')}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {tr(
                    lang,
                    'Pre-built GST & RCM masters with one-click monthly tax payable settlement posting.',
                    'पूर्व-निर्मित जीएसटी व आरसीएम खाते और एक क्लिक में मासिक कर चालान प्रविष्टि।'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleAutoPostMonthlyGst}
                  className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'One-Click Monthly GST & RCM Auto-Post', 'मासिक जीएसटी व आरसीएम स्वतः दर्ज करें')}</span>
                </button>
                <button
                  onClick={exportGstJson}
                  className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Export GSTR-1 JSON', 'जीएसटीआर-1 फ़ाइल डाउनलोड')}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'Output GST (Sales)', 'आउटपुट जीएसटी (बिक्री)')}
                </div>
                <div className="text-base font-mono tabular-nums font-bold text-[#B91C1C]">
                  {formatINR(gst.gstr3b.outwardCgst + gst.gstr3b.outwardSgst + gst.gstr3b.outwardIgst + gst.gstr3b.outwardCess)}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {tr(lang, 'C:', 'कें:')}{formatINR(gst.gstr3b.outwardCgst)} · {tr(lang, 'S:', 'रा:')}{formatINR(gst.gstr3b.outwardSgst)} · {tr(lang, 'I:', 'अं:')}{formatINR(gst.gstr3b.outwardIgst)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'Input Tax Credit (ITC)', 'इनपुट टैक्स क्रेडिट')}
                </div>
                <div className="text-base font-mono tabular-nums font-bold text-[#047857]">
                  {formatINR(gst.gstr3b.inputCgst + gst.gstr3b.inputSgst + gst.gstr3b.inputIgst)}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {tr(lang, 'Taxable Pur:', 'कर-योग्य खरीद:')} {formatINR(gst.gstr3b.inputTaxable)}
                </div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'RCM Tax Liability', 'आरसीएम कर देनदारी')}
                </div>
                <div className="text-base font-mono tabular-nums font-bold text-amber-700">
                  {formatINR(rcmTotalTax)}
                </div>
                <div className="text-[11px] text-slate-500">{tr(lang, 'Reverse Charge Purchases', 'रिवर्स चार्ज खरीद')}</div>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded p-2.5">
                <div className="text-[11px] uppercase font-semibold text-slate-500">
                  {tr(lang, 'Net GST Cash Payable', 'शुद्ध देय जीएसटी नकद')}
                </div>
                <div className="text-base font-mono tabular-nums font-bold text-slate-900">
                  {formatINR(Math.max(0, gst.gstr3b.netTaxPayable) + rcmTotalTax)}
                </div>
                <div className="text-[11px] text-slate-500">
                  {tr(lang, 'B2B:', 'व्यापारी:')} {gst.gstr1B2B.length} · {tr(lang, 'B2C:', 'ग्राहक:')} {gst.gstr1B2C.length} {tr(lang, 'bills', 'बिल')}
                </div>
              </div>
            </div>

            {/* HSN Summary Table */}
            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] text-xs font-bold uppercase text-slate-700">
                {tr(lang, 'HSN / SAC Outward Summary (GSTR-1 Table 12)', 'एचएसएन / एसएसी बिक्री सारांश (जीएसटीआर-1 तालिका 12)')}
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'HSN Code', 'एचएसएन कोड')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Description', 'विवरण')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Qty', 'मात्रा')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Taxable Value', 'कर-योग्य मूल्य')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'CGST', 'सीजीएसटी')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'SGST', 'एसजीएसटी')}</th>
                    <th className="text-right px-3">{tr(lang, 'IGST', 'आईजीएसटी')}</th>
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
                  {tr(lang, 'Upload or Paste GSTR-2A / 2B', 'जीएसटीआर-2ए/2बी अपलोड या पेस्ट करें')}
                </div>
                <button
                  type="button"
                  onClick={() => gstr2bFileRef.current?.click()}
                  className="h-[28px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3 h-3 shrink-0" />
                  <span>{tr(lang, 'Upload File', 'फ़ाइल अपलोड करें')}</span>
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
                  {tr(lang, 'Loaded:', 'लोड हुई फ़ाइल:')} {gstr2bFileName}
                </div>
              )}
              <textarea
                value={gstr2bJson}
                onChange={(e) => setGstr2bJson(e.target.value)}
                rows={12}
                placeholder={tr(
                  lang,
                  'Upload GSTR-2B CSV/JSON or paste rows:\nGSTIN,Supplier,Invoice No,Date,Taxable Value,IGST,CGST,SGST',
                  'जीएसटीआर-2बी फ़ाइल अपलोड करें या पंक्तियाँ पेस्ट करें:\nजीएसटी नंबर, सप्लायर, बिल संख्या, तिथि, कर-योग्य मूल्य, आईजीएसटी, सीजीएसटी, एसजीएसटी'
                )}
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
                  {tr(lang, 'Clear Data', 'डेटा साफ़ करें')}
                </button>
              )}
            </div>
            <div className="lg:col-span-2 bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase text-slate-700">
                  {tr(lang, 'Purchase Register vs GSTR-2B Match Status', 'खरीद रजिस्टर बनाम जीएसटीआर-2बी मिलान स्थिति')}
                </span>
                {gstr2bResults.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-bold">
                      {tr(lang, 'Matched:', 'मिलान:')} {gstr2bResults.filter((r) => r.status === 'matched').length}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-bold">
                      {tr(lang, 'Mismatch:', 'अंतर:')} {gstr2bResults.filter((r) => r.status === 'amount_mismatch').length}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] font-bold">
                      {tr(lang, 'Missing:', 'अनुपस्थित:')} {gstr2bResults.filter((r) => r.status === 'missing_in_books').length}
                    </span>
                  </div>
                )}
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Supplier / GSTIN', 'सप्लायर / जीएसटी नंबर')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Bill #', 'बिल क्र.')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, '2B Taxable', '2बी कर-योग्य')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Book Taxable', 'बही कर-योग्य')}</th>
                    <th className="text-left px-3">{tr(lang, 'Status', 'स्थिति')}</th>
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
                            ? tr(lang, 'Matched', 'मिलान हुआ')
                            : m.status === 'amount_mismatch'
                              ? `${tr(lang, 'Diff', 'अंतर')} ${formatINR(m.difference ?? 0)}`
                              : tr(lang, 'Missing in Books', 'बही में नहीं है')}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {gstr2bResults.length === 0 && (
                    <tr className="h-[44px]">
                      <td colSpan={5} className="px-3 text-center text-slate-500">
                        {tr(
                          lang,
                          'Upload a GST Portal GSTR-2B file or paste rows on the left to match against your Purchase Register.',
                          'अपने खरीद रजिस्टर से मिलान करने के लिए बाईं ओर जीएसटी पोर्टल की जीएसटीआर-2बी फ़ाइल अपलोड या पेस्ट करें।'
                        )}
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
                <div className="text-xs font-bold uppercase text-slate-800">
                  {tr(lang, 'Record Auto TDS Deduction', 'स्वतः टीडीएस कटौती दर्ज करें')}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Party / Deductee', 'पार्टी / प्राप्तकर्ता')}
                    </label>
                    <select
                      value={tdsPartyId}
                      onChange={(e) => setTdsPartyId(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {parties
                        .filter((p) => !p.is_deleted)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {lang === 'hi' ? p.nameHi : p.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Section', 'धारा')}
                    </label>
                    <select
                      value={tdsSection}
                      onChange={(e) => setTdsSection(e.target.value as TdsEntry['section'])}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {(Object.keys(TDS_SECTIONS) as Array<TdsEntry['section']>).map((sec) => (
                        <option key={sec} value={sec}>
                          {lang === 'hi' ? TDS_SECTION_HI[sec] : TDS_SECTIONS[sec].label} ({TDS_SECTIONS[sec].defaultRate}%)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Gross Amount (₹)', 'कुल राशि (₹)')}
                    </label>
                    <input
                      type="number"
                      value={tdsGross}
                      onChange={(e) => setTdsGross(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(
                        lang,
                        `Rate % (Blank = Default ${TDS_SECTIONS[tdsSection].defaultRate}%)`,
                        `दर % (खाली = सामान्य ${TDS_SECTIONS[tdsSection].defaultRate}%)`
                      )}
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
                    {tr(lang, 'TDS @', 'टीडीएस @')} <strong className="font-mono">{tdsPreview.tdsRate}%</strong>:{' '}
                    <strong className="font-mono text-[#B91C1C]">{formatINR(tdsPreview.tdsAmount)}</strong> ·{' '}
                    {tr(lang, 'Net Payable:', 'शुद्ध देय:')}{' '}
                    <strong className="font-mono text-[#047857]">{formatINR(tdsPreview.netPayable)}</strong>
                  </span>
                  <button
                    type="submit"
                    className="h-[30px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{tr(lang, 'Post TDS', 'टीडीएस दर्ज करें')}</span>
                  </button>
                </div>
              </form>

              {/* TDS Rate Revision Bulk Recalculate & Auto-Repost */}
              <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-col justify-between gap-2">
                <div>
                  <div className="text-xs font-bold uppercase text-slate-800">
                    {tr(lang, 'TDS Rate Revision — Auto-Delete Old & Re-Post', 'टीडीएस दर संशोधन — पुरानी हटाएँ व पुनः दर्ज करें')}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {tr(
                      lang,
                      'If a TDS section rate is amended mid-year or PAN was updated, recalculate all entries under that section and auto-repost cleanly.',
                      'यदि वर्ष के बीच किसी टीडीएस धारा की दर बदले या पैन अपडेट हो, तो सभी प्रविष्टियों की पुनः गणना कर स्वतः दर्ज करें।'
                    )}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">{tr(lang, 'Section', 'धारा')}</label>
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
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">{tr(lang, 'Revised Rate %', 'संशोधित दर %')}</label>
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
                    <span>{tr(lang, 'Recalculate & Re-Post', 'पुनः गणना व दर्ज')}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Date', 'तिथि')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Party', 'पार्टी')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Section', 'धारा')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Gross Amt', 'कुल राशि')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Rate %', 'दर %')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'TDS Deducted', 'टीडीएस कटौती')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Net Payable', 'शुद्ध देय')}</th>
                    <th className="text-left px-3">{tr(lang, 'Remarks', 'टिप्पणी')}</th>
                  </tr>
                </thead>
                <tbody>
                  {activeTds.map((tItem) => (
                    <tr key={tItem.id} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(tItem.date)}</td>
                      <td className="px-3 font-medium border-r border-[#CBD5E1]">{tItem.partyName}</td>
                      <td className="px-3 font-mono font-semibold border-r border-[#CBD5E1]">{tItem.section}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(tItem.grossAmount)}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{tItem.tdsRate}%</td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] font-semibold border-r border-[#CBD5E1]">
                        {formatINR(tItem.tdsAmount)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#047857] border-r border-[#CBD5E1]">
                        {formatINR(tItem.netPayable)}
                      </td>
                      <td className="px-3 text-slate-600">{tItem.notes}</td>
                    </tr>
                  ))}
                  {activeTds.length === 0 && (
                    <tr className="h-[40px]">
                      <td colSpan={8} className="px-3 text-center text-slate-500">
                        {tr(lang, 'No TDS deductions recorded yet.', 'अभी तक कोई टीडीएस कटौती दर्ज नहीं है।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 6. AUTO BANK RECONCILIATION (BRS) */}
        {effectiveTab === 'brs' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-col gap-2">
              <div className="text-xs font-bold uppercase text-slate-700">
                {tr(lang, 'Bank Statement CSV (Date,Desc,Ref,Dr,Cr)', 'बैंक विवरण पंक्तियाँ (तिथि, विवरण, संदर्भ, निकासी, जमा)')}
              </div>
              <textarea
                value={bankCsv}
                onChange={(e) => setBankCsv(e.target.value)}
                rows={10}
                placeholder={tr(
                  lang,
                  'Paste CSV rows: Date,Description,UTR/Ref,Withdrawal,Deposit',
                  'बैंक विवरण पेस्ट करें: तिथि, विवरण, संदर्भ संख्या, निकासी, जमा'
                )}
                className="w-full font-mono text-[11px] p-2 border border-[#CBD5E1] rounded bg-slate-50"
              />
              <button
                onClick={handleMarkBrsReconciled}
                className="h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800"
              >
                {tr(lang, 'Mark Matched Entries Reconciled', 'मिलान हुई प्रविष्टियाँ पक्की करें')}
              </button>
            </div>
            <div className="lg:col-span-2 bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between text-xs">
                <span className="font-bold uppercase text-slate-700">
                  {tr(lang, 'Auto-Reconciliation Results', 'स्वतः बैंक मिलान परिणाम')}
                </span>
                <span className="font-mono text-slate-600">
                  {tr(lang, 'Matched:', 'मिलान:')} {brsResults.filter((r) => r.status === 'matched').length} / {brsResults.length}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Date', 'तिथि')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Bank Narration / UTR', 'बैंक विवरण / संदर्भ संख्या')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Withdrawal', 'निकासी')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Deposit', 'जमा')}</th>
                    <th className="text-left px-3">{tr(lang, 'Book Match', 'बही मिलान')}</th>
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
                              {tr(lang, 'Unmatched', 'बेमेल')}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDraftVoucherFromBankRow(res.bankRow)}
                              className="h-[24px] inline-flex items-center gap-1 px-2 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap"
                            >
                              <Plus className="w-3 h-3" />
                              {tr(lang, 'Draft Voucher', 'वाउचर बनाएँ')}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {brsResults.length === 0 && (
                    <tr className="h-[44px]">
                      <td colSpan={5} className="px-3 text-center text-slate-500">
                        {tr(lang, 'Paste bank statement rows on the left to match automatically against your Rokad Bank/UPI entries.', 'अपने रोकड़ बैंक/यूपीआई प्रविष्टियों से मिलान करने के लिए बाईं ओर बैंक विवरण पेस्ट करें।')}
                      </td>
                    </tr>
                  )}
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
                <label className="text-xs font-semibold text-slate-700">{tr(lang, 'Select Party:', 'पार्टी चुनें:')}</label>
                <select
                  value={selectedParty?.id ?? ''}
                  onChange={(e) => setSelectedPartyId(e.target.value)}
                  className="h-[32px] px-2 text-xs border border-[#CBD5E1] rounded bg-white min-w-[220px]"
                >
                  {parties
                    .filter((p) => !p.is_deleted)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {lang === 'hi' ? p.nameHi : p.name} ({p.city || translateStateName(lang, p.stateName)})
                      </option>
                    ))}
                </select>
              </div>
              <div className="text-xs font-mono font-bold">
                {tr(lang, 'Closing Balance:', 'अंतिम शेष:')}{' '}
                <span className={partyLedger.closingBalance >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                  {formatINR(Math.abs(partyLedger.closingBalance))}{' '}
                  {partyLedger.closingBalance >= 0
                    ? isWestern
                      ? tr(lang, 'Dr', 'डेबिट')
                      : tr(lang, 'Lena', 'लेना')
                    : isWestern
                      ? tr(lang, 'Cr', 'क्रेडिट')
                      : tr(lang, 'Dena', 'देना')}
                </span>
              </div>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                  <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Date', 'तिथि')}</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Voucher #', 'वाउचर क्र.')}</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Particulars', 'विवरण')}</th>
                  <th className="text-right px-3 border-r border-[#CBD5E1]">{lblNaam}</th>
                  <th className="text-right px-3 border-r border-[#CBD5E1]">{lblJama}</th>
                  <th className="text-right px-3">{tr(lang, 'Running Balance', 'चालू शेष')}</th>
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
                        {r.runningBalance >= 0
                          ? isWestern
                            ? tr(lang, 'Dr', 'डेबिट')
                            : tr(lang, 'Lena', 'लेना')
                          : isWestern
                          ? tr(lang, 'Cr', 'क्रेडिट')
                          : tr(lang, 'Dena', 'देना')}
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
              {tr(
                lang,
                `Complete Day Book (${journals.length} Balanced Journal Vouchers)`,
                `संपूर्ण रोजनामचा (${journals.length} संतुलित प्रविष्टियाँ)`
              )}
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                  <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Date', 'तिथि')}</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Voucher #', 'वाउचर क्र.')}</th>
                  <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Description', 'विवरण')}</th>
                  <th className="text-right px-3 border-r border-[#CBD5E1]">
                    {isWestern ? tr(lang, 'Debit Total', 'कुल डेबिट') : tr(lang, 'Naam Side', 'नाम पक्ष')}
                  </th>
                  <th className="text-right px-3">
                    {isWestern ? tr(lang, 'Credit Total', 'कुल क्रेडिट') : tr(lang, 'Jama Side', 'जमा पक्ष')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...journals].reverse().map((j) => {
                  const inSum = j.lines.reduce((s, l) => s + l.inflowSide, 0);
                  const outSum = j.lines.reduce((s, l) => s + l.outflowSide, 0);
                  const vchDisplay =
                    lang === 'hi' && j.voucherNo === 'OPENING' ? 'प्रारंभिक' : j.voucherNo;
                  const descDisplay =
                    lang !== 'hi'
                      ? j.description
                      : j.description === 'Opening Balances Brought Forward'
                        ? 'प्रारंभिक शेष आगे लाया गया'
                        : j.description
                            .replace(/^Rokad Jama\b/i, 'रोकड़ जमा')
                            .replace(/^Rokad Naam\b/i, 'रोकड़ नाम')
                            .replace(/^Sale Invoice\b/i, 'बिक्री बिल')
                            .replace(/^Purchase Bill\b/i, 'खरीद बिल')
                            .replace(/^Byaj Debit\b/i, 'ब्याज नामे')
                            .replace(/^Salary Slip\b/i, 'वेतन पर्ची');
                  return (
                    <tr key={j.id} className="h-[36px] border-b border-[#CBD5E1] hover:bg-slate-50">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(j.date)}</td>
                      <td className="px-3 font-mono font-semibold border-r border-[#CBD5E1]">{vchDisplay}</td>
                      <td className="px-3 border-r border-[#CBD5E1]">{descDisplay}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(inSum)}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(outSum)}</td>
                    </tr>
                  );
                })}
                {journals.length === 0 && (
                  <tr className="h-[40px]">
                    <td colSpan={5} className="px-3 text-center text-slate-500">
                      {tr(lang, 'No journal vouchers posted yet.', 'अभी तक कोई रोजनामचा प्रविष्टि दर्ज नहीं है।')}
                    </td>
                  </tr>
                )}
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
                  {tr(lang, 'Trial Balance', 'तलपट')} (
                  {isWestern
                    ? tr(lang, 'Debit / Credit', 'डेबिट / क्रेडिट')
                    : tr(lang, 'Naam / Jama', 'नाम / जमा')}
                  )
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    trialBalance.isBalanced ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'
                  }`}
                >
                  {trialBalance.isBalanced
                    ? tr(lang, 'Balanced to Exact Paisa', 'पैसे-पैसे तक पूर्ण संतुलित')
                    : tr(lang, 'Out of Balance', 'असंतुलित')}
                </span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Account Head', 'खाता शीर्ष')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Group', 'वर्ग')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">
                      {isWestern ? tr(lang, 'Debit (Dr)', 'डेबिट') : tr(lang, 'Naam (Left)', 'नाम (बायाँ)')}
                    </th>
                    <th className="text-right px-3">
                      {isWestern ? tr(lang, 'Credit (Cr)', 'क्रेडिट') : tr(lang, 'Jama (Right)', 'जमा (दायाँ)')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {trialBalance.rows.map((r) => (
                    <tr key={r.accountId} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-medium border-r border-[#CBD5E1]">
                        {lang === 'hi'
                          ? translateSystemAccount(lang, r.accountId || r.accountNameHi || r.accountName)
                          : r.accountName}
                      </td>
                      <td className="px-3 uppercase text-[10px] text-slate-500 border-r border-[#CBD5E1]">
                        {translateCategory(r.category)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                        {formatINR(r.naamTotal)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(r.jamaTotal)}</td>
                    </tr>
                  ))}
                  <tr className="h-[38px] bg-slate-100 font-bold">
                    <td colSpan={2} className="px-3 border-r border-[#CBD5E1]">
                      {tr(lang, 'GRAND TOTAL', 'महायोग')}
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
                  {tr(lang, 'Liabilities & Capital', 'दायित्व व पूंजी')} (
                  {isWestern ? tr(lang, 'Credit', 'क्रेडिट') : tr(lang, 'Dena / Jama', 'देना / जमा')})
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
                      <td className="px-3">{tr(lang, 'Total Liabilities & Capital', 'कुल दायित्व व पूंजी')}</td>
                      <td className="px-3 text-right font-mono tabular-nums">{formatINR(balanceSheet.totalLiabilities)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
                <div className="px-3 py-2 bg-[#ECFDF5] text-[#047857] border-b border-[#CBD5E1] text-xs font-bold uppercase">
                  {tr(lang, 'Assets & Receivables', 'संपत्ति व प्राप्य राशि')} (
                  {isWestern ? tr(lang, 'Debit', 'डेबिट') : tr(lang, 'Lena / Sampatti', 'लेना / संपत्ति')})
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
                      <td className="px-3">{tr(lang, 'Total Assets', 'कुल संपत्ति')}</td>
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
