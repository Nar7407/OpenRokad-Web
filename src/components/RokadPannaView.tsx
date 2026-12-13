import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AccountingNotation,
  CompanySettings,
  HolaytiEntry,
  Invoice,
  Language,
  Party,
  RokadEntry,
  ShopRole,
  UchantiEntry,
  UchantiSettlementMode,
  UserRoleProfile,
} from '../types/models';
import {
  computeMonthWiseDayBook,
  computeRokadCashForDate,
} from '../engine/accounting';
import { buildPrefixedVoucherNo } from '../engine/rbac';
import {
  deleteRokadEntry,
  generateId,
  saveHolaytiEntry,
  saveRokadEntry,
  saveUchantiEntry,
  settleUchantiEntry,
  swapRokadEntrySide,
  transferRokadDayEntries,
} from '../db/database';
import {
  formatDisplayDate,
  formatINR,
  shiftDateISO,
  t,
  todayISO,
  tr,
  translateLocalUserName,
  translatePaymentMode,
  translateSystemAccount,
} from '../i18n/translations';
import { ScanAttachModal } from './ScanAttachModal';
import { QuickPartyModal } from './InlineMasterModals';
import type { BahiPrintFormat } from './BahiPrintModal';

interface RokadPannaViewProps {
  lang: Language;
  notation: AccountingNotation;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  shopRole?: ShopRole;
  actorEmail?: string;
  deviceVoucherPrefix?: string;
  parties: Party[];
  rokadEntries: RokadEntry[];
  holaytiEntries: HolaytiEntry[];
  uchantiEntries: UchantiEntry[];
  invoices: Invoice[];
  partyBalances: Record<string, number>;
  initialSubTab?: 'rokad' | 'holayti' | 'uchanti' | 'month_daybook';
  onOpenBahiPrint?: (format?: BahiPrintFormat, date?: string) => void;
}

export const RokadPannaView: React.FC<RokadPannaViewProps> = ({
  lang,
  notation,
  settings,
  activeUser,
  shopRole = 'OWNER',
  actorEmail,
  deviceVoucherPrefix = 'OWN-',
  parties,
  rokadEntries,
  holaytiEntries,
  uchantiEntries,
  invoices,
  partyBalances,
  initialSubTab,
  onOpenBahiPrint,
}) => {
  const [subView, setSubView] = useState<'rokad' | 'holayti' | 'uchanti' | 'month_daybook'>(
    initialSubTab ?? 'rokad'
  );
  const [selectedDate, setSelectedDate] = useState<string>(todayISO());
  const [selectedMonth, setSelectedMonth] = useState<string>(todayISO().slice(0, 7));
  const [actionError, setActionError] = useState<string>('');
  const [quickPartyTarget, setQuickPartyTarget] = useState<'jama' | 'naam' | null>(null);

  useEffect(() => {
    if (initialSubTab) setSubView(initialSubTab);
  }, [initialSubTab]);

  const activeParties = useMemo(() => parties.filter((p) => !p.is_deleted), [parties]);
  const defaultJamaId = activeParties[0]?.id ?? '__sys_cash_sales__';
  const defaultNaamId = activeParties[0]?.id ?? '__sys_shop_exp__';

  // Inline JAMA row draft (Left column)
  const [jPartyId, setJPartyId] = useState<string>(defaultJamaId);
  const [jMode, setJMode] = useState<'cash' | 'upi' | 'bank'>('cash');
  const [jDiscount, setJDiscount] = useState<string>('');
  const [jInterest, setJInterest] = useState<string>('');
  const [jAmount, setJAmount] = useState<string>('');
  const [jNarration, setJNarration] = useState<string>('');
  const [editingJamaId, setEditingJamaId] = useState<string | null>(null);

  // Inline NAAM row draft (Right column)
  const [nPartyId, setNPartyId] = useState<string>(defaultNaamId);
  const [nMode, setNMode] = useState<'cash' | 'upi' | 'bank'>('cash');
  const [nExpDiff, setNExpDiff] = useState<string>('');
  const [nDiscount, setNDiscount] = useState<string>('');
  const [nAmount, setNAmount] = useState<string>('');
  const [nNarration, setNNarration] = useState<string>('');
  const [editingNaamId, setEditingNaamId] = useState<string | null>(null);

  // Holayti (Petty Cash) inline draft
  const [hSide, setHSide] = useState<'out' | 'in'>('out');
  const [hHead, setHHead] = useState<string>('');
  const [hAmount, setHAmount] = useState<string>('');
  const [hNarration, setHNarration] = useState<string>('');

  // Uchanti (Temporary Cash Advances) inline draft & settle state
  const [uHolder, setUHolder] = useState<string>('');
  const [uPurpose, setUPurpose] = useState<string>('');
  const [uAmount, setUAmount] = useState<string>('');
  const [uPostToRokad, setUPostToRokad] = useState<boolean>(true);
  const [settlingUchantiId, setSettlingUchantiId] = useState<string | null>(null);
  const [settleMode, setSettleMode] = useState<UchantiSettlementMode>('cash_return');
  const [settlePartyId, setSettlePartyId] = useState<string>(activeParties[0]?.id ?? '');
  const [settleNotes, setSettleNotes] = useState<string>('');

  // Transfer Day modal & Scan Attachment modal
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferTargetDate, setTransferTargetDate] = useState(shiftDateISO(todayISO(), 1));
  const [transferFeedback, setTransferFeedback] = useState('');
  const [attachTarget, setAttachTarget] = useState<RokadEntry | null>(null);

  const jPartyRef = useRef<HTMLSelectElement>(null);
  const jAmtRef = useRef<HTMLInputElement>(null);
  const jDiscRef = useRef<HTMLInputElement>(null);
  const nPartyRef = useRef<HTMLSelectElement>(null);
  const nAmtRef = useRef<HTMLInputElement>(null);
  const nExpRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!jPartyId) {
      setJPartyId(activeParties[0]?.id ?? '__sys_cash_sales__');
    }
    if (!nPartyId) {
      setNPartyId(activeParties[0]?.id ?? '__sys_shop_exp__');
    }
  }, [jPartyId, nPartyId, activeParties]);

  const cashSummary = useMemo(
    () =>
      computeRokadCashForDate(
        selectedDate,
        settings.openingCashBalance,
        rokadEntries,
        invoices
      ),
    [selectedDate, settings.openingCashBalance, rokadEntries, invoices]
  );

  const [partyAliasQuery, setPartyAliasQuery] = useState('');

  const filteredPartyOptions = useMemo(() => {
    const q = partyAliasQuery.trim().toLowerCase();
    if (!q) return activeParties;
    return activeParties.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.nameHi || '').toLowerCase().includes(q) ||
        (p.alias || '').toLowerCase().includes(q) ||
        (p.phone || '').includes(q)
    );
  }, [activeParties, partyAliasQuery]);

  const partyByIdMap = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of activeParties) map.set(p.id, p);
    return map;
  }, [activeParties]);

  const jamaRows = useMemo(() => {
    const base = cashSummary.dayEntries.filter((e) => e.side === 'jama');
    const q = partyAliasQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((e) => {
      const p = partyByIdMap.get(e.partyId);
      return (
        e.partyName.toLowerCase().includes(q) ||
        (e.partyNameHi || '').toLowerCase().includes(q) ||
        (p?.alias || '').toLowerCase().includes(q) ||
        (e.narration || '').toLowerCase().includes(q)
      );
    });
  }, [cashSummary.dayEntries, partyAliasQuery, partyByIdMap]);

  const naamRows = useMemo(() => {
    const base = cashSummary.dayEntries.filter((e) => e.side === 'naam');
    const q = partyAliasQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((e) => {
      const p = partyByIdMap.get(e.partyId);
      return (
        e.partyName.toLowerCase().includes(q) ||
        (e.partyNameHi || '').toLowerCase().includes(q) ||
        (p?.alias || '').toLowerCase().includes(q) ||
        (e.narration || '').toLowerCase().includes(q)
      );
    });
  }, [cashSummary.dayEntries, partyAliasQuery, partyByIdMap]);

  // Physical Rokad Book Balancing Totals (Exact Paisa Match on Both Sides!)
  // Left Side Grand Total = Opening Cash + Cash Jama
  // Right Side Grand Total = Cash Naam + Closing Cash Balance
  const balancingCashGrandTotal = cashSummary.openingForDay + cashSummary.dayJamaCash;
  const isDateFrozen = Boolean(settings.freezeDate && selectedDate <= settings.freezeDate);

  // Month-wise Day Book
  const monthDays = useMemo(
    () => computeMonthWiseDayBook(selectedMonth, invoices, rokadEntries),
    [selectedMonth, invoices, rokadEntries]
  );

  // Holayti (Petty Cash) calculations
  const holaytiSummary = useMemo(() => {
    const active = holaytiEntries.filter((h) => !h.is_deleted);
    const totalIn = active.filter((h) => h.side === 'in').reduce((s, h) => s + h.amount, 0);
    const totalOut = active.filter((h) => h.side === 'out').reduce((s, h) => s + h.amount, 0);
    const dayRows = active.filter((h) => h.date === selectedDate);
    return { totalIn, totalOut, balance: totalIn - totalOut, dayRows };
  }, [holaytiEntries, selectedDate]);

  // Uchanti (Temporary Cash Advances) summary
  const uchantiSummary = useMemo(() => {
    const active = uchantiEntries
      .filter((u) => !u.is_deleted)
      .sort((a, b) => (a.status === b.status ? b.date.localeCompare(a.date) : a.status === 'open' ? -1 : 1));
    const openRows = active.filter((u) => u.status === 'open');
    const openTotal = openRows.reduce((s, u) => s + u.amountGiven, 0);
    const settledTotal = active
      .filter((u) => u.status === 'settled')
      .reduce((s, u) => s + u.amountSettled, 0);
    return { active, openCount: openRows.length, openTotal, settledTotal };
  }, [uchantiEntries]);

  const jamaHeading =
    notation === 'mahajani'
      ? t(lang, 'jama')
      : tr(lang, 'RECEIPTS (Debit Cash / Inflow)', 'प्राप्तियाँ (नकद आवक)');

  const naamHeading =
    notation === 'mahajani'
      ? t(lang, 'naam')
      : tr(lang, 'PAYMENTS (Credit Cash / Outflow)', 'भुगतान (नकद जावक)');

  async function submitInlineJama(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setActionError('');
    if (!activeUser.canCreate) {
      setActionError(
        tr(
          lang,
          `Role "${activeUser.role}" does not have permission to add entries.`,
          `भूमिका "${translateLocalUserName(lang, activeUser.role)}" को एंट्री जोड़ने की अनुमति नहीं है।`
        )
      );
      return;
    }
    const party =
      activeParties.find((p) => p.id === jPartyId) ??
      (jPartyId === '__sys_cash_sales__'
        ? { id: 'sys_sales', name: 'Cash Sale / Direct Receipt', nameHi: 'नकद बिक्री / सीधी आवक' }
        : null);
    const amt = Number(jAmount) || 0;
    const disc = Number(jDiscount) || 0;
    const intr = Number(jInterest) || 0;
    if (!party || (amt <= 0 && disc <= 0 && intr <= 0)) {
      setActionError(
        tr(
          lang,
          'Select an account and enter Cash Amount or Discount on Jama side.',
          'कृपया खाता चुनें और जमा पक्ष में नकद राशि या छूट दर्ज करें।'
        )
      );
      jAmtRef.current?.focus();
      return;
    }
    try {
      const jamaNos = rokadEntries
        .filter((r) => !r.is_deleted && r.side === 'jama' && r.voucherNo)
        .map((r) => r.voucherNo as string);
      const nextVoucherNo = buildPrefixedVoucherNo(deviceVoucherPrefix, 'JV/', jamaNos);
      await saveRokadEntry({
        id: editingJamaId ?? generateId('rkd'),
        voucherNo: editingJamaId
          ? jamaRows.find((r) => r.id === editingJamaId)?.voucherNo ?? nextVoucherNo
          : nextVoucherNo,
        date: selectedDate,
        side: 'jama',
        partyId: party.id,
        partyName: party.name,
        partyNameHi: party.nameHi,
        cashAmount: amt,
        discountAmount: disc,
        interestOrExpenseAmount: intr,
        interestExpenseLabel: intr > 0 ? 'Interest / Charges' : '',
        paymentChannel: jMode,
        narration: jNarration.trim(),
        actor_email: actorEmail || activeUser.email || undefined,
        actor_role: shopRole,
        device_prefix: deviceVoucherPrefix,
        updated_at: Date.now(),
      });
      setEditingJamaId(null);
      setJAmount('');
      setJDiscount('');
      setJInterest('');
      setJNarration('');
      jPartyRef.current?.focus();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Unable to save Jama entry.', 'जमा एंट्री सहेजी नहीं जा सकी।')
      );
    }
  }

  async function submitInlineNaam(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setActionError('');
    if (!activeUser.canCreate) {
      setActionError(
        tr(
          lang,
          `Role "${activeUser.role}" does not have permission to add entries.`,
          `भूमिका "${translateLocalUserName(lang, activeUser.role)}" को एंट्री जोड़ने की अनुमति नहीं है।`
        )
      );
      return;
    }
    const party =
      activeParties.find((p) => p.id === nPartyId) ??
      (nPartyId === '__sys_shop_exp__'
        ? { id: 'sys_expense', name: 'Shop Expense / Direct Payment', nameHi: 'दुकान खर्च / सीधा भुगतान' }
        : null);
    const amt = Number(nAmount) || 0;
    const expDiff = Number(nExpDiff) || 0;
    const disc = Number(nDiscount) || 0;
    if (!party || (amt <= 0 && expDiff <= 0 && disc <= 0)) {
      setActionError(
        tr(
          lang,
          'Select an account and enter Payment Amount or Expense on Naam side.',
          'कृपया खाता चुनें और नाम पक्ष में भुगतान राशि या खर्च दर्ज करें।'
        )
      );
      nAmtRef.current?.focus();
      return;
    }
    try {
      const naamNos = rokadEntries
        .filter((r) => !r.is_deleted && r.side === 'naam' && r.voucherNo)
        .map((r) => r.voucherNo as string);
      const nextVoucherNo = buildPrefixedVoucherNo(deviceVoucherPrefix, 'NV/', naamNos);
      await saveRokadEntry({
        id: editingNaamId ?? generateId('rkd'),
        voucherNo: editingNaamId
          ? naamRows.find((r) => r.id === editingNaamId)?.voucherNo ?? nextVoucherNo
          : nextVoucherNo,
        date: selectedDate,
        side: 'naam',
        partyId: party.id,
        partyName: party.name,
        partyNameHi: party.nameHi,
        cashAmount: amt,
        discountAmount: disc,
        interestOrExpenseAmount: expDiff,
        interestExpenseLabel: expDiff > 0 ? 'Shop Expense / Diff' : '',
        paymentChannel: nMode,
        narration: nNarration.trim(),
        actor_email: actorEmail || activeUser.email || undefined,
        actor_role: shopRole,
        device_prefix: deviceVoucherPrefix,
        updated_at: Date.now(),
      });
      setEditingNaamId(null);
      setNAmount('');
      setNExpDiff('');
      setNDiscount('');
      setNNarration('');
      nPartyRef.current?.focus();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Unable to save Naam entry.', 'नाम एंट्री सहेजी नहीं जा सकी।')
      );
    }
  }

  function startEditRow(row: RokadEntry) {
    if (!activeUser.canEdit) {
      setActionError(
        tr(
          lang,
          `Role "${activeUser.role}" cannot edit existing vouchers.`,
          `भूमिका "${translateLocalUserName(lang, activeUser.role)}" मौजूदा वाउचर संपादित नहीं कर सकती।`
        )
      );
      return;
    }
    if (row.side === 'jama') {
      setEditingJamaId(row.id);
      setJPartyId(row.partyId);
      setJMode(row.paymentChannel);
      setJDiscount(row.discountAmount ? String(row.discountAmount) : '');
      setJInterest(row.interestOrExpenseAmount ? String(row.interestOrExpenseAmount) : '');
      setJAmount(String(row.cashAmount));
      setJNarration(row.narration);
      jAmtRef.current?.focus();
    } else {
      setEditingNaamId(row.id);
      setNPartyId(row.partyId);
      setNMode(row.paymentChannel);
      setNExpDiff(row.interestOrExpenseAmount ? String(row.interestOrExpenseAmount) : '');
      setNDiscount(row.discountAmount ? String(row.discountAmount) : '');
      setNAmount(String(row.cashAmount));
      setNNarration(row.narration);
      nAmtRef.current?.focus();
    }
  }

  async function handleSwapSide(row: RokadEntry) {
    setActionError('');
    if (!activeUser.canEdit) {
      setActionError(
        tr(
          lang,
          `Role "${activeUser.role}" cannot swap Jama/Naam side.`,
          `भूमिका "${translateLocalUserName(lang, activeUser.role)}" जमा/नाम पक्ष नहीं बदल सकती।`
        )
      );
      return;
    }
    try {
      const swapped = await swapRokadEntrySide(row.id);
      if (swapped) {
        const displayName = lang === 'hi'
          ? translateSystemAccount(lang, swapped.partyNameHi || swapped.partyName)
          : translateSystemAccount(lang, swapped.partyName);
        setTransferFeedback(
          tr(
            lang,
            `Swapped "${displayName}" (${formatINR(swapped.cashAmount)}) to ${swapped.side === 'jama' ? 'JAMA (Cash In)' : 'NAAM (Cash Out)'}.`,
            `"${displayName}" (${formatINR(swapped.cashAmount)}) को ${swapped.side === 'jama' ? 'जमा (रोकड़ आवक)' : 'नाम (रोकड़ जावक)'} में बदला गया।`
          )
        );
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Unable to swap Jama/Naam side.', 'जमा/नाम पक्ष बदला नहीं जा सका।')
      );
    }
  }

  async function handleDeleteRow(row: RokadEntry) {
    setActionError('');
    if (!activeUser.canDelete) {
      setActionError(
        tr(
          lang,
          `Role "${activeUser.role}" cannot delete entries.`,
          `भूमिका "${translateLocalUserName(lang, activeUser.role)}" एंट्री नहीं हटा सकती।`
        )
      );
      return;
    }
    try {
      await deleteRokadEntry(row);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Cannot delete entry.', 'एंट्री हटाई नहीं जा सकी।')
      );
    }
  }

  async function handleSaveHolayti(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(hAmount) || 0;
    const headClean = hHead.trim() || tr(lang, 'Shop Misc Expense', 'दुकान छुटकर खर्च');
    if (amt <= 0) return;
    try {
      await saveHolaytiEntry({
        id: generateId('hol'),
        date: selectedDate,
        side: hSide,
        head: headClean,
        amount: amt,
        narration: hNarration.trim(),
        updated_at: Date.now(),
      });
      setHAmount('');
      setHNarration('');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Unable to save Holayti entry.', 'होलायती एंट्री सहेजी नहीं जा सकी।')
      );
    }
  }

  async function handleIssueUchanti(e: React.FormEvent) {
    e.preventDefault();
    setActionError('');
    if (!activeUser.canCreate) {
      setActionError(
        tr(
          lang,
          `Role "${activeUser.role}" cannot issue Uchanti advances.`,
          `भूमिका "${translateLocalUserName(lang, activeUser.role)}" उचंती अग्रिम जारी नहीं कर सकती।`
        )
      );
      return;
    }
    const amt = Number(uAmount) || 0;
    if (!uHolder.trim() || amt <= 0) {
      setActionError(
        tr(
          lang,
          'Enter Staff / Driver / Agent name and a valid Uchanti amount.',
          'कृपया कर्मचारी / ड्राइवर / एजेंट का नाम और सही उचंती राशि दर्ज करें।'
        )
      );
      return;
    }
    try {
      await saveUchantiEntry(
        {
          id: generateId('uch'),
          date: selectedDate,
          holderName: uHolder.trim(),
          purpose: uPurpose.trim() || tr(lang, 'Temporary shop advance', 'अस्थायी दुकान अग्रिम'),
          amountGiven: amt,
          amountSettled: 0,
          status: 'open',
          updated_at: Date.now(),
        },
        uPostToRokad
      );
      setUHolder('');
      setUPurpose('');
      setUAmount('');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Unable to issue Uchanti.', 'उचंती दर्ज नहीं हो सकी।')
      );
    }
  }

  async function handleConfirmSettleUchanti(entry: UchantiEntry) {
    setActionError('');
    const targetParty =
      settleMode === 'party_ledger'
        ? activeParties.find((p) => p.id === settlePartyId)
        : undefined;
    if (settleMode === 'party_ledger' && !targetParty) {
      setActionError(
        tr(
          lang,
          'Select a target party ledger to transfer this Uchanti advance.',
          'इस उचंती अग्रिम को समायोजित करने हेतु पार्टी खाता चुनें।'
        )
      );
      return;
    }
    try {
      await settleUchantiEntry(entry, settleMode, {
        settledDate: selectedDate,
        targetParty,
        notes: settleNotes.trim(),
      });
      setSettlingUchantiId(null);
      setSettleNotes('');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : tr(lang, 'Unable to settle Uchanti.', 'उचंती समायोजित नहीं हो सकी।')
      );
    }
  }

  async function handleTransferDay(e: React.FormEvent) {
    e.preventDefault();
    try {
      const moved = await transferRokadDayEntries(selectedDate, transferTargetDate);
      setTransferFeedback(
        moved > 0
          ? tr(
              lang,
              `Moved ${moved} entries to ${formatDisplayDate(transferTargetDate)}.`,
              `${moved} एंट्रियाँ ${formatDisplayDate(transferTargetDate)} को स्थानांतरित की गईं।`
            )
          : tr(lang, 'No entries found on this date.', 'इस तिथि पर कोई एंट्री नहीं मिली।')
      );
      if (moved > 0) {
        setSelectedDate(transferTargetDate);
        setTimeout(() => {
          setShowTransferModal(false);
          setTransferFeedback('');
        }, 700);
      }
    } catch (err) {
      setTransferFeedback(
        err instanceof Error ? err.message : tr(lang, 'Transfer blocked.', 'स्थानांतरण अवरुद्ध है।')
      );
    }
  }

  return (
    <div className="space-y-2.5">
      {/* Dense Control Strip */}
      <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Sub-view switcher: Rokad Panna | Holayti | Uchanti | Month-Wise Day Book */}
          <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden bg-slate-100" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'rokad'}
              onClick={() => setSubView('rokad')}
              className={`h-[30px] px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                subView === 'rokad' ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-200'
              }`}
            >
              {notation === 'mahajani' ? t(lang, 'navRokad') : tr(lang, 'Cash Book', 'रोकड़ बही')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'holayti'}
              onClick={() => setSubView('holayti')}
              className={`h-[30px] px-2.5 text-xs font-semibold border-l border-[#CBD5E1] transition-colors whitespace-nowrap ${
                subView === 'holayti' ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-200'
              }`}
            >
              {notation === 'mahajani' ? t(lang, 'holaytiTab') : tr(lang, 'Petty Cash', 'छुटकर रोकड़')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'uchanti'}
              onClick={() => setSubView('uchanti')}
              className={`h-[30px] px-2.5 text-xs font-semibold border-x border-[#CBD5E1] transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                subView === 'uchanti' ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>{t(lang, 'uchantiTab')}</span>
              {uchantiSummary.openCount > 0 && (
                <span className="px-1 rounded bg-amber-500 text-[#0F172A] font-mono text-[10px] font-bold">
                  {uchantiSummary.openCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'month_daybook'}
              onClick={() => setSubView('month_daybook')}
              className={`h-[30px] px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                subView === 'month_daybook' ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t(lang, 'monthDayBookTab')}
            </button>
          </div>

          {subView !== 'month_daybook' ? (
            <div className="inline-flex items-center border border-[#CBD5E1] rounded overflow-hidden bg-white">
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDateISO(selectedDate, -1))}
                aria-label={t(lang, 'prevDay')}
                className="h-[30px] px-2 text-slate-600 hover:bg-slate-100"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="date"
                aria-label={tr(lang, 'Rokad Date', 'रोकड़ तिथि')}
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-[30px] px-2 text-xs font-mono tabular-nums border-x border-[#CBD5E1] bg-white"
              />
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDateISO(selectedDate, 1))}
                aria-label={t(lang, 'nextDay')}
                className="h-[30px] px-2 text-slate-600 hover:bg-slate-100"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <input
              type="month"
              aria-label={tr(lang, 'Select Day Book Month', 'रोजनामचा माह चुनें')}
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="h-[30px] px-2 text-xs font-mono border border-[#CBD5E1] rounded bg-white"
            />
          )}

          {subView === 'rokad' && (
            <>
              <button
                type="button"
                onClick={() => setSelectedDate(todayISO())}
                className="h-[30px] px-2.5 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50 whitespace-nowrap"
              >
                {t(lang, 'today')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransferTargetDate(shiftDateISO(selectedDate, 1));
                  setTransferFeedback('');
                  setShowTransferModal(true);
                }}
                className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {t(lang, 'transferDay')}
              </button>
              {onOpenBahiPrint && (
                <button
                  type="button"
                  onClick={() => onOpenBahiPrint('rokad_panna', selectedDate)}
                  className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {t(lang, 'printBahi')}
                </button>
              )}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={partyAliasQuery}
                  onChange={(e) => setPartyAliasQuery(e.target.value)}
                  aria-label={tr(lang, 'Search party or nickname', 'पार्टी या उपनाम खोजें')}
                  placeholder={tr(lang, 'Party / Alias...', 'पार्टी / उपनाम...')}
                  className="h-[30px] w-[148px] pl-7 pr-6 text-xs bg-white border border-[#CBD5E1] rounded"
                />
                {partyAliasQuery && (
                  <button
                    type="button"
                    onClick={() => setPartyAliasQuery('')}
                    aria-label={tr(lang, 'Clear party filter', 'पार्टी खोज हटाएँ')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Live Opening / Closing Cash Strip */}
        <div className="flex items-center gap-4 text-xs">
          {isDateFrozen && (
            <span className="font-mono font-semibold text-[#B91C1C]">
              {tr(lang, `FROZEN (Locked ≤ ${settings.freezeDate})`, `लॉक (तिथि ≤ ${settings.freezeDate})`)}
            </span>
          )}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">{t(lang, 'openingLabel')}</span>
            <span
              data-testid="rokad-opening-cash"
              className="font-mono font-semibold tabular-nums text-slate-900"
            >
              {formatINR(cashSummary.openingForDay)}
            </span>
          </div>
          <span className="text-slate-300">|</span>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">{t(lang, 'closingCashLabel')}</span>
            <span
              data-testid="rokad-closing-cash"
              className="font-mono font-bold text-sm tabular-nums text-[#047857]"
            >
              {formatINR(cashSummary.closingForDay)}
            </span>
          </div>
        </div>
      </div>

      {actionError && (
        <div role="alert" className="bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] px-3 py-1.5 rounded text-xs font-medium">
          {actionError}
        </div>
      )}

      {transferFeedback && !showTransferModal && (
        <div role="status" className="bg-[#ECFDF5] border border-emerald-200 text-[#047857] px-3 py-1.5 rounded text-xs font-medium flex items-center justify-between gap-2">
          <span>{transferFeedback}</span>
          <button
            type="button"
            onClick={() => setTransferFeedback('')}
            aria-label="Dismiss notice"
            className="text-emerald-700 hover:text-emerald-950"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* VIEW 1: AUTHENTIC SIDE-BY-SIDE TWO-COLUMN ROKAD PANNA */}
      {subView === 'rokad' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#CBD5E1]">
            {/* LEFT HALF — JAMA */}
            <div className="flex flex-col min-w-0">
              <div className="px-3 py-2 bg-[#ECFDF5] border-b border-[#CBD5E1] flex items-center justify-between">
                <span className="text-xs font-bold text-[#047857] tracking-tight">
                  {jamaHeading}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-[#047857]">
                  {t(lang, 'dayCashIn')} {formatINR(cashSummary.dayJamaCash)}
                </span>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full table-fixed text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-[#CBD5E1] text-[11px] font-semibold text-slate-600 h-[32px]">
                      <th className="px-1.5 w-[68px] border-r border-slate-200">{t(lang, 'vchNo')}</th>
                      <th className="px-2 border-r border-slate-200">{t(lang, 'party')}</th>
                      <th className="px-1 w-[62px] border-r border-slate-200">{t(lang, 'mode')}</th>
                      <th className="px-1.5 w-[64px] text-right border-r border-slate-200">{t(lang, 'disc')}</th>
                      <th className="px-1.5 w-[86px] text-right border-r border-slate-200">{t(lang, 'amountRupee')}</th>
                      <th className="px-1 w-[84px] text-center" aria-label={tr(lang, 'Row actions', 'पंक्ति क्रियाएँ')} />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {/* Mandatory Opening Cash Balance Row at Top of Left Column */}
                    <tr className="h-[36px] bg-emerald-50/35 font-semibold">
                      <td className="px-2 font-mono text-[11px] text-slate-500 border-r border-slate-200">
                        {t(lang, 'badgeOpen')}
                      </td>
                      <td colSpan={3} className="px-2 text-slate-800 border-r border-slate-200">
                        {t(lang, 'openingCash')}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums text-slate-900 border-r border-slate-200">
                        {formatINR(cashSummary.openingForDay, false)}
                      </td>
                      <td className="px-1" />
                    </tr>

                    {/* Populated JAMA Entries */}
                    {jamaRows.map((row, idx) => {
                      const rowPartyLabel = lang === 'hi'
                        ? translateSystemAccount(lang, row.partyNameHi || row.partyName)
                        : translateSystemAccount(lang, row.partyName);
                      return (
                        <tr key={row.id} className="h-[36px] hover:bg-amber-50/30">
                          <td className="px-2 font-mono text-[11px] text-slate-600 border-r border-slate-200 whitespace-nowrap">
                            {row.voucherNo || `JV-${idx + 1}`}
                          </td>
                          <td className="px-2 border-r border-slate-200 max-w-[200px]">
                            <div className="font-medium text-slate-900 truncate">
                              {rowPartyLabel}
                            </div>
                            {(row.narration || row.interestOrExpenseAmount > 0) && (
                              <div className="text-[10px] text-slate-500 truncate">
                                {row.interestOrExpenseAmount > 0
                                  ? `${tr(lang, 'Int:', 'ब्याज:')} ₹${row.interestOrExpenseAmount} · `
                                  : ''}
                                {row.narration}
                              </div>
                            )}
                          </td>
                          <td className="px-1.5 text-[11px] text-slate-600 border-r border-slate-200">
                            {translatePaymentMode(lang, row.paymentChannel)}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-600 border-r border-slate-200">
                            {row.discountAmount > 0 ? formatINR(row.discountAmount, false) : '—'}
                          </td>
                          <td className="px-2 text-right font-mono font-semibold tabular-nums text-[#047857] border-r border-slate-200">
                            {formatINR(row.cashAmount, false)}
                          </td>
                          <td className="px-1 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleSwapSide(row)}
                              title={tr(lang, 'Swap Jama ↔ Naam', 'जमा ↔ नाम बदलें')}
                              aria-label={tr(lang, `Swap Jama/Naam for ${rowPartyLabel}`, `${rowPartyLabel} का जमा/नाम बदलें`)}
                              className="p-1 text-amber-700 hover:text-amber-900 hover:bg-amber-50 rounded"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setAttachTarget(row)}
                              aria-label={tr(lang, `Attach scan to ${rowPartyLabel}`, `${rowPartyLabel} में पर्ची जोड़ें`)}
                              className="p-1 text-slate-400 hover:text-slate-800"
                            >
                              <Paperclip className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditRow(row)}
                              aria-label={tr(lang, `Edit Jama ${rowPartyLabel}`, `${rowPartyLabel} संपादित करें`)}
                              className="p-1 text-slate-400 hover:text-amber-600"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(row)}
                              aria-label={tr(lang, `Delete Jama ${rowPartyLabel}`, `${rowPartyLabel} हटाएँ`)}
                              className="p-1 text-slate-400 hover:text-[#B91C1C]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                    {/* Inline Rapid-Entry Row Directly Inside JAMA Table */}
                    <tr className="bg-emerald-50/20">
                      <td className="p-1 border-r border-slate-200 font-mono text-[10px] text-[#047857] font-semibold text-center">
                        {editingJamaId ? t(lang, 'badgeEdit') : t(lang, 'badgeNew')}
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <div className="flex items-center gap-1">
                          <select
                            ref={jPartyRef}
                            id="rokad-party"
                            aria-label={tr(lang, 'Jama Party Account', 'जमा पार्टी खाता')}
                            value={jPartyId}
                            onChange={(e) => setJPartyId(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                jDiscRef.current?.focus();
                              } else if (e.altKey && e.key.toLowerCase() === 'c') {
                                e.preventDefault();
                                setQuickPartyTarget('jama');
                              }
                            }}
                            className="flex-1 min-w-0 h-[34px] px-1.5 text-xs bg-white border border-[#CBD5E1] rounded"
                          >
                            <option value="__sys_cash_sales__">
                              {t(lang, 'sysCashSale')}
                            </option>
                            {filteredPartyOptions.map((p) => (
                              <option key={p.id} value={p.id}>
                                {lang === 'hi' ? p.nameHi || p.name : p.name}
                                {p.alias ? ` [${p.alias}]` : ''} ({formatINR(Math.abs(partyBalances[p.id] ?? 0), false)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title={tr(lang, 'Create New Party inline (Alt+C)', 'नया खाता यहीं बनाएँ')}
                            onClick={() => setQuickPartyTarget('jama')}
                            aria-label={tr(lang, 'New Jama Party', 'नया जमा खाता')}
                            className="h-[34px] px-1.5 shrink-0 rounded border border-[#CBD5E1] bg-white hover:bg-amber-50 text-slate-700"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          aria-label={tr(lang, 'Jama Mode', 'जमा माध्यम')}
                          value={jMode}
                          onChange={(e) => setJMode(e.target.value as 'cash' | 'upi' | 'bank')}
                          className="w-full h-[34px] px-1 text-[11px] bg-white border border-[#CBD5E1] rounded"
                        >
                          <option value="cash">{translatePaymentMode(lang, 'cash')}</option>
                          <option value="upi">{translatePaymentMode(lang, 'upi')}</option>
                          <option value="bank">{translatePaymentMode(lang, 'bank')}</option>
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          ref={jDiscRef}
                          type="number"
                          step="0.01"
                          aria-label={t(lang, 'discount')}
                          placeholder={t(lang, 'disc')}
                          value={jDiscount}
                          onChange={(e) => setJDiscount(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (e.shiftKey) jPartyRef.current?.focus();
                              else jAmtRef.current?.focus();
                            }
                          }}
                          className="w-full h-[34px] px-1.5 text-xs font-mono tabular-nums text-right bg-white border border-[#CBD5E1] rounded"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          ref={jAmtRef}
                          type="number"
                          step="0.01"
                          aria-label={t(lang, 'cashAmount')}
                          placeholder="0.00"
                          value={jAmount}
                          onChange={(e) => setJAmount(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (e.shiftKey) jDiscRef.current?.focus();
                              else void submitInlineJama();
                            }
                          }}
                          className="w-full h-[34px] px-1.5 text-xs font-mono font-semibold tabular-nums text-right bg-white border border-[#CBD5E1] rounded"
                        />
                      </td>
                      <td className="p-1 text-center">
                        <button
                          type="button"
                          onClick={() => void submitInlineJama()}
                          aria-label={t(lang, 'addEntry')}
                          className="h-[34px] w-full inline-flex items-center justify-center bg-[#047857] hover:bg-emerald-800 text-white rounded text-xs font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                    <tr className="bg-slate-50/60">
                      <td colSpan={6} className="px-2 py-1">
                        <div className="grid grid-cols-12 gap-1.5">
                          <input
                            type="text"
                            aria-label={tr(lang, 'Jama Narration', 'जमा विवरण')}
                            placeholder={t(lang, 'jamaRemarkPlaceholder')}
                            value={jNarration}
                            onChange={(e) => setJNarration(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void submitInlineJama();
                              }
                            }}
                            className="col-span-8 h-[28px] px-2 text-[11px] bg-white border border-[#CBD5E1] rounded"
                          />
                          <input
                            type="number"
                            aria-label={tr(lang, 'Jama Interest Charges', 'जमा ब्याज राशि')}
                            placeholder={t(lang, 'interestPlaceholder')}
                            value={jInterest}
                            onChange={(e) => setJInterest(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void submitInlineJama();
                              }
                            }}
                            className="col-span-4 h-[28px] px-2 text-[11px] font-mono text-right bg-white border border-[#CBD5E1] rounded"
                          />
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Exact Balancing Footer — Left Column */}
              <div className="px-3 py-2 bg-[#ECFDF5] border-t border-[#CBD5E1] flex items-center justify-between text-xs font-bold text-[#047857]">
                <span>{t(lang, 'totalJama')}</span>
                <span className="font-mono tabular-nums text-sm">
                  {formatINR(balancingCashGrandTotal)}
                </span>
              </div>
            </div>

            {/* RIGHT HALF — NAAM */}
            <div className="flex flex-col min-w-0">
              <div className="px-3 py-2 bg-[#FEF2F2] border-b border-[#CBD5E1] flex items-center justify-between">
                <span className="text-xs font-bold text-[#B91C1C] tracking-tight">
                  {naamHeading}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-[#B91C1C]">
                  {t(lang, 'dayCashOut')} {formatINR(cashSummary.dayNaamCash)}
                </span>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full table-fixed text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-[#CBD5E1] text-[11px] font-semibold text-slate-600 h-[32px]">
                      <th className="px-1.5 w-[68px] border-r border-slate-200">{t(lang, 'vchNo')}</th>
                      <th className="px-2 border-r border-slate-200">{t(lang, 'party')}</th>
                      <th className="px-1 w-[62px] border-r border-slate-200">{t(lang, 'mode')}</th>
                      <th className="px-1.5 w-[64px] text-right border-r border-slate-200">{t(lang, 'expDiff')}</th>
                      <th className="px-1.5 w-[86px] text-right border-r border-slate-200">{t(lang, 'amountRupee')}</th>
                      <th className="px-1 w-[84px] text-center" aria-label={tr(lang, 'Row actions', 'पंक्ति क्रियाएँ')} />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {/* Populated NAAM Entries */}
                    {naamRows.map((row, idx) => {
                      const rowPartyLabel = lang === 'hi'
                        ? translateSystemAccount(lang, row.partyNameHi || row.partyName)
                        : translateSystemAccount(lang, row.partyName);
                      return (
                        <tr key={row.id} className="h-[36px] hover:bg-amber-50/30">
                          <td className="px-2 font-mono text-[11px] text-slate-600 border-r border-slate-200 whitespace-nowrap">
                            {row.voucherNo || `NV-${idx + 1}`}
                          </td>
                          <td className="px-2 border-r border-slate-200 max-w-[200px]">
                            <div className="font-medium text-slate-900 truncate">
                              {rowPartyLabel}
                            </div>
                            {(row.narration || row.discountAmount > 0) && (
                              <div className="text-[10px] text-slate-500 truncate">
                                {row.discountAmount > 0
                                  ? `${tr(lang, 'Kasar:', 'कसर:')} ₹${row.discountAmount} · `
                                  : ''}
                                {row.narration}
                              </div>
                            )}
                          </td>
                          <td className="px-1.5 text-[11px] text-slate-600 border-r border-slate-200">
                            {translatePaymentMode(lang, row.paymentChannel)}
                          </td>
                          <td className="px-2 text-right font-mono tabular-nums text-slate-600 border-r border-slate-200">
                            {row.interestOrExpenseAmount > 0
                              ? formatINR(row.interestOrExpenseAmount, false)
                              : '—'}
                          </td>
                          <td className="px-2 text-right font-mono font-semibold tabular-nums text-[#B91C1C] border-r border-slate-200">
                            {formatINR(row.cashAmount, false)}
                          </td>
                          <td className="px-1 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleSwapSide(row)}
                              title={tr(lang, 'Swap Naam ↔ Jama', 'नाम ↔ जमा बदलें')}
                              aria-label={tr(lang, `Swap Jama/Naam for ${rowPartyLabel}`, `${rowPartyLabel} का नाम/जमा बदलें`)}
                              className="p-1 text-amber-700 hover:text-amber-900 hover:bg-amber-50 rounded"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setAttachTarget(row)}
                              aria-label={tr(lang, `Attach scan to ${rowPartyLabel}`, `${rowPartyLabel} में पर्ची जोड़ें`)}
                              className="p-1 text-slate-400 hover:text-slate-800"
                            >
                              <Paperclip className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditRow(row)}
                              aria-label={tr(lang, `Edit Naam ${rowPartyLabel}`, `${rowPartyLabel} संपादित करें`)}
                              className="p-1 text-slate-400 hover:text-amber-600"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRow(row)}
                              aria-label={tr(lang, `Delete Naam ${rowPartyLabel}`, `${rowPartyLabel} हटाएँ`)}
                              className="p-1 text-slate-400 hover:text-[#B91C1C]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                    {/* Inline Rapid-Entry Row Directly Inside NAAM Table */}
                    <tr className="bg-red-50/20">
                      <td className="p-1 border-r border-slate-200 font-mono text-[10px] text-[#B91C1C] font-semibold text-center">
                        {editingNaamId ? t(lang, 'badgeEdit') : t(lang, 'badgeNew')}
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <div className="flex items-center gap-1">
                          <select
                            ref={nPartyRef}
                            aria-label={tr(lang, 'Naam Party Account', 'नाम पार्टी खाता')}
                            value={nPartyId}
                            onChange={(e) => setNPartyId(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                nExpRef.current?.focus();
                              } else if (e.altKey && e.key.toLowerCase() === 'c') {
                                e.preventDefault();
                                setQuickPartyTarget('naam');
                              }
                            }}
                            className="flex-1 min-w-0 h-[34px] px-1.5 text-xs bg-white border border-[#CBD5E1] rounded"
                          >
                            <option value="__sys_shop_exp__">
                              {t(lang, 'sysShopExpense')}
                            </option>
                            {filteredPartyOptions.map((p) => (
                              <option key={p.id} value={p.id}>
                                {lang === 'hi' ? p.nameHi || p.name : p.name}
                                {p.alias ? ` [${p.alias}]` : ''} ({formatINR(Math.abs(partyBalances[p.id] ?? 0), false)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title={tr(lang, 'Create New Party inline (Alt+C)', 'नया खाता यहीं बनाएँ')}
                            onClick={() => setQuickPartyTarget('naam')}
                            aria-label={tr(lang, 'New Naam Party', 'नया नाम खाता')}
                            className="h-[34px] px-1.5 shrink-0 rounded border border-[#CBD5E1] bg-white hover:bg-amber-50 text-slate-700"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          aria-label={tr(lang, 'Naam Mode', 'नाम माध्यम')}
                          value={nMode}
                          onChange={(e) => setNMode(e.target.value as 'cash' | 'upi' | 'bank')}
                          className="w-full h-[34px] px-1 text-[11px] bg-white border border-[#CBD5E1] rounded"
                        >
                          <option value="cash">{translatePaymentMode(lang, 'cash')}</option>
                          <option value="upi">{translatePaymentMode(lang, 'upi')}</option>
                          <option value="bank">{translatePaymentMode(lang, 'bank')}</option>
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          ref={nExpRef}
                          type="number"
                          step="0.01"
                          aria-label={tr(lang, 'Expense or Difference ₹', 'खर्च या अंतर ₹')}
                          placeholder={tr(lang, 'Exp', 'खर्च')}
                          value={nExpDiff}
                          onChange={(e) => setNExpDiff(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (e.shiftKey) nPartyRef.current?.focus();
                              else nAmtRef.current?.focus();
                            }
                          }}
                          className="w-full h-[34px] px-1.5 text-xs font-mono tabular-nums text-right bg-white border border-[#CBD5E1] rounded"
                        />
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          ref={nAmtRef}
                          type="number"
                          step="0.01"
                          aria-label={tr(lang, 'Naam Cash Payment ₹', 'नाम नकद भुगतान ₹')}
                          placeholder="0.00"
                          value={nAmount}
                          onChange={(e) => setNAmount(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (e.shiftKey) nExpRef.current?.focus();
                              else void submitInlineNaam();
                            }
                          }}
                          className="w-full h-[34px] px-1.5 text-xs font-mono font-semibold tabular-nums text-right bg-white border border-[#CBD5E1] rounded"
                        />
                      </td>
                      <td className="p-1 text-center">
                        <button
                          type="button"
                          onClick={() => void submitInlineNaam()}
                          aria-label={tr(lang, 'Add Naam Payment', 'नाम भुगतान जोड़ें')}
                          className="h-[34px] w-full inline-flex items-center justify-center bg-[#B91C1C] hover:bg-red-800 text-white rounded text-xs font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                    <tr className="bg-slate-50/60">
                      <td colSpan={6} className="px-2 py-1">
                        <div className="grid grid-cols-12 gap-1.5">
                          <input
                            type="text"
                            aria-label={tr(lang, 'Naam Narration', 'नाम विवरण')}
                            placeholder={t(lang, 'naamRemarkPlaceholder')}
                            value={nNarration}
                            onChange={(e) => setNNarration(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void submitInlineNaam();
                              }
                            }}
                            className="col-span-8 h-[28px] px-2 text-[11px] bg-white border border-[#CBD5E1] rounded"
                          />
                          <input
                            type="number"
                            aria-label={tr(lang, 'Naam Kasar Received', 'नाम कसर राशि')}
                            placeholder={t(lang, 'kasarPlaceholder')}
                            value={nDiscount}
                            onChange={(e) => setNDiscount(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void submitInlineNaam();
                              }
                            }}
                            className="col-span-4 h-[28px] px-2 text-[11px] font-mono text-right bg-white border border-[#CBD5E1] rounded"
                          />
                        </div>
                      </td>
                    </tr>

                    {/* Mandatory Closing Cash Balance Row at Bottom of Right Column */}
                    <tr className="h-[36px] bg-slate-100/90 font-bold">
                      <td className="px-2 font-mono text-[11px] text-slate-600 border-r border-slate-200">
                        {t(lang, 'badgeClose')}
                      </td>
                      <td colSpan={3} className="px-2 text-slate-900 border-r border-slate-200">
                        {t(lang, 'closingCash')}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums text-[#0F172A] border-r border-slate-200">
                        {formatINR(cashSummary.closingForDay, false)}
                      </td>
                      <td className="px-1" />
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Exact Balancing Footer — Right Column */}
              <div className="px-3 py-2 bg-[#FEF2F2] border-t border-[#CBD5E1] flex items-center justify-between text-xs font-bold text-[#B91C1C]">
                <span>{t(lang, 'totalNaam')}</span>
                <span className="font-mono tabular-nums text-sm">
                  {formatINR(cashSummary.dayNaamCash + cashSummary.closingForDay)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: HOLAYTI (PETTY CASH SUB-BOOK) */}
      {subView === 'holayti' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-bold text-slate-900">
                {tr(lang, 'Holayti / Petty Cash Book', 'होलायती (छुटकर रोकड़ बही)')} — {formatDisplayDate(selectedDate)}
              </span>
              <span className="text-xs text-slate-500 ml-2">
                {tr(
                  lang,
                  'Small daily tea, auto, coolie & miscellaneous shop expenses',
                  'दैनिक चाय, रिक्शा, हमाली व दुकान के छुटकर खर्च'
                )}
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-[#047857]">
                {tr(lang, 'Imprest In:', 'आवक रोकड़:')} {formatINR(holaytiSummary.totalIn)}
              </span>
              <span className="text-[#B91C1C]">
                {tr(lang, 'Spent:', 'खर्च:')} {formatINR(holaytiSummary.totalOut)}
              </span>
              <span className="font-bold text-slate-900">
                {tr(lang, 'Petty Cash Left:', 'शेष छुटकर रोकड़:')} {formatINR(holaytiSummary.balance)}
              </span>
            </div>
          </div>

          <form onSubmit={handleSaveHolayti} className="p-2.5 border-b border-[#CBD5E1] bg-slate-50/50 grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
            <select
              value={hSide}
              onChange={(e) => setHSide(e.target.value as 'in' | 'out')}
              className="md:col-span-2 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              <option value="out">{tr(lang, 'Expense Out', 'खर्च जावक')}</option>
              <option value="in">{tr(lang, 'Cash Float In', 'छुटकर आवक')}</option>
            </select>
            <input
              value={hHead}
              onChange={(e) => setHHead(e.target.value)}
              placeholder={tr(lang, 'Expense Head (Tea, Coolie, Auto, Courier)', 'खर्च मद (चाय, हमाली, भाड़ा, कूरियर)')}
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <input
              type="number"
              step="0.01"
              value={hAmount}
              onChange={(e) => setHAmount(e.target.value)}
              placeholder={tr(lang, 'Amount ₹', 'राशि ₹')}
              className="md:col-span-2 h-[34px] px-2 text-xs font-mono text-right bg-white border border-[#CBD5E1] rounded"
            />
            <input
              value={hNarration}
              onChange={(e) => setHNarration(e.target.value)}
              placeholder={tr(lang, 'Remark / Receipt detail', 'विवरण / रसीद जानकारी')}
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <button
              type="submit"
              className="md:col-span-2 h-[34px] px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800"
            >
              {tr(lang, '+ Add Holayti', '+ होलायती जोड़ें')}
            </button>
          </form>

          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] text-slate-600 font-semibold">
                <th className="px-3">{tr(lang, 'Date', 'तिथि')}</th>
                <th className="px-3">{tr(lang, 'Type', 'प्रकार')}</th>
                <th className="px-3">{tr(lang, 'Expense / Imprest Head', 'खर्च / आवक मद')}</th>
                <th className="px-3">{tr(lang, 'Narration', 'विवरण')}</th>
                <th className="px-3 text-right">{t(lang, 'amountRupee')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {holaytiSummary.dayRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    {tr(
                      lang,
                      `No Holayti petty cash entries for ${formatDisplayDate(selectedDate)}.`,
                      `${formatDisplayDate(selectedDate)} के लिए कोई होलायती एंट्री दर्ज नहीं है।`
                    )}
                  </td>
                </tr>
              ) : (
                holaytiSummary.dayRows.map((h) => (
                  <tr key={h.id} className="h-[36px] hover:bg-slate-50">
                    <td className="px-3 font-mono">{formatDisplayDate(h.date)}</td>
                    <td className="px-3 font-semibold">
                      <span className={h.side === 'in' ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                        {h.side === 'in' ? tr(lang, 'Float In', 'आवक') : tr(lang, 'Expense Out', 'खर्च')}
                      </span>
                    </td>
                    <td className="px-3 font-medium text-slate-900">{h.head}</td>
                    <td className="px-3 text-slate-600">{h.narration}</td>
                    <td className={`px-3 text-right font-mono font-semibold tabular-nums ${h.side === 'in' ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>
                      {formatINR(h.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 2B: UCHANTI */}
      {subView === 'uchanti' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HandCoins className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-bold text-slate-900">
                {tr(
                  lang,
                  'Uchanti Register — Temporary Cash Advances to Staff, Drivers & Agents',
                  'उचंती रजिस्टर — कर्मचारियों, ड्राइवरों व एजेंटों को अस्थायी नकद अग्रिम'
                )}
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-amber-700 font-bold">
                {tr(lang, `Open Advances (${uchantiSummary.openCount}):`, `बकाया उचंती (${uchantiSummary.openCount}):`)} {formatINR(uchantiSummary.openTotal)}
              </span>
              <span className="text-[#047857]">
                {tr(lang, 'Settled:', 'समायोजित:')} {formatINR(uchantiSummary.settledTotal)}
              </span>
            </div>
          </div>

          <form
            onSubmit={handleIssueUchanti}
            className="p-2.5 border-b border-[#CBD5E1] bg-amber-50/35 grid grid-cols-1 md:grid-cols-12 gap-2 items-center"
          >
            <input
              value={uHolder}
              onChange={(e) => setUHolder(e.target.value)}
              placeholder={tr(lang, 'Staff / Driver / Agent Name *', 'कर्मचारी / ड्राइवर / एजेंट का नाम *')}
              aria-label={tr(lang, 'Uchanti Holder Name', 'उचंती प्राप्तकर्ता का नाम')}
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <input
              value={uPurpose}
              onChange={(e) => setUPurpose(e.target.value)}
              placeholder={tr(lang, 'Purpose (Diesel, Mandi Freight, Market Purchase…)', 'उद्देश्य (डीज़ल, मंडी भाड़ा, बाज़ार खरीद…)')}
              aria-label={tr(lang, 'Uchanti Purpose', 'उचंती उद्देश्य')}
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <input
              type="number"
              step="0.01"
              value={uAmount}
              onChange={(e) => setUAmount(e.target.value)}
              placeholder={tr(lang, 'Amount ₹', 'राशि ₹')}
              aria-label={tr(lang, 'Uchanti Amount', 'उचंती राशि')}
              className="md:col-span-2 h-[34px] px-2 text-xs font-mono text-right bg-white border border-[#CBD5E1] rounded"
            />
            <label className="md:col-span-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={uPostToRokad}
                onChange={(e) => setUPostToRokad(e.target.checked)}
              />
              {tr(lang, 'Post Naam to Rokad', 'रोकड़ में नाम दर्ज करें')}
            </label>
            <button
              type="submit"
              className="md:col-span-2 h-[34px] px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800"
            >
              {tr(lang, '+ Issue Uchanti', '+ उचंती जारी करें')}
            </button>
          </form>

          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] text-slate-600 font-semibold">
                <th className="px-3">{tr(lang, 'Date', 'तिथि')}</th>
                <th className="px-3">{tr(lang, 'Staff / Driver / Agent', 'कर्मचारी / ड्राइवर / एजेंट')}</th>
                <th className="px-3">{tr(lang, 'Purpose / Settlement Detail', 'उद्देश्य / समायोजन विवरण')}</th>
                <th className="px-3 text-right">{t(lang, 'amountRupee')}</th>
                <th className="px-3">{tr(lang, 'Status', 'स्थिति')}</th>
                <th className="px-3 text-right">{tr(lang, 'One-Click Settle', 'त्वरित समायोजन')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {uchantiSummary.active.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    {tr(
                      lang,
                      'No temporary Uchanti advances recorded yet. Issue an advance above to track unbilled cash given to drivers or staff.',
                      'अभी तक कोई उचंती अग्रिम दर्ज नहीं है। कर्मचारी या ड्राइवर को दिए अस्थायी नकद हेतु ऊपर दर्ज करें।'
                    )}
                  </td>
                </tr>
              ) : (
                uchantiSummary.active.map((u) => (
                  <React.Fragment key={u.id}>
                    <tr className="h-[36px] hover:bg-slate-50">
                      <td className="px-3 font-mono">{formatDisplayDate(u.date)}</td>
                      <td className="px-3 font-semibold text-slate-900">{u.holderName}</td>
                      <td className="px-3 text-slate-600">
                        <div>{u.purpose}</div>
                        {u.status === 'settled' && (
                          <div className="text-[10.5px] text-[#047857]">
                            {tr(lang, 'Settled on', 'समायोजन तिथि')}{' '}
                            {u.settledDate ? formatDisplayDate(u.settledDate) : '—'}{' '}
                            {tr(lang, 'via', 'माध्यम:')}{' '}
                            <strong>
                              {u.settlementMode === 'cash_return'
                                ? tr(lang, 'Cash Return', 'नकद वापसी')
                                : u.settlementMode === 'expense'
                                  ? tr(lang, 'Shop Expense', 'दुकान खर्च')
                                  : tr(
                                      lang,
                                      `Party Ledger (${u.settlementTargetPartyName || 'Party'})`,
                                      `पार्टी खाता (${u.settlementTargetPartyName || 'पार्टी'})`
                                    )}
                            </strong>
                            {u.settlementNotes ? ` · ${u.settlementNotes}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                        {formatINR(u.amountGiven)}
                      </td>
                      <td className="px-3">
                        {u.status === 'open' ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-[10.5px] font-bold">
                            {tr(lang, 'OPEN', 'बकाया')}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-200 text-[#047857] text-[10.5px] font-bold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            {tr(lang, 'SETTLED', 'चुकता')}
                          </span>
                        )}
                      </td>
                      <td className="px-3 text-right">
                        {u.status === 'open' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSettlingUchantiId(settlingUchantiId === u.id ? null : u.id);
                              setSettleMode('cash_return');
                              setSettlePartyId(activeParties[0]?.id ?? '');
                              setSettleNotes('');
                            }}
                            className="h-[26px] px-2.5 rounded bg-[#047857] hover:bg-emerald-800 text-white text-[11px] font-semibold"
                          >
                            {tr(lang, 'Settle Uchanti', 'उचंती चुकता करें')}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">{tr(lang, 'Closed', 'बंद')}</span>
                        )}
                      </td>
                    </tr>
                    {settlingUchantiId === u.id && (
                      <tr className="bg-emerald-50/40">
                        <td colSpan={6} className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-bold text-slate-800">
                              {tr(
                                lang,
                                `Settle ${formatINR(u.amountGiven)} (${u.holderName}) into:`,
                                `${formatINR(u.amountGiven)} (${u.holderName}) का समायोजन करें:`
                              )}
                            </span>
                            <select
                              aria-label={tr(lang, 'Uchanti Settlement Mode', 'उचंती समायोजन माध्यम')}
                              value={settleMode}
                              onChange={(e) => setSettleMode(e.target.value as UchantiSettlementMode)}
                              className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
                            >
                              <option value="cash_return">{tr(lang, 'Cash Return to Rokad (Jama)', 'रोकड़ में नकद वापसी (जमा)')}</option>
                              <option value="expense">{tr(lang, 'Book as Shop Expense (0 Cash Impact)', 'दुकान खर्च में लिखें')}</option>
                              <option value="party_ledger">{tr(lang, 'Transfer to Party Ledger', 'पार्टी खाते में स्थानांतरित करें')}</option>
                            </select>
                            {settleMode === 'party_ledger' && (
                              <select
                                aria-label={tr(lang, 'Target Party for Uchanti', 'उचंती हेतु पार्टी खाता')}
                                value={settlePartyId}
                                onChange={(e) => setSettlePartyId(e.target.value)}
                                className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
                              >
                                {activeParties.length === 0 ? (
                                  <option value="">{tr(lang, '-- Create a party first --', '-- पहले पार्टी खाता बनाएँ --')}</option>
                                ) : (
                                  activeParties.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {lang === 'hi' ? p.nameHi || p.name : p.name}
                                    </option>
                                  ))
                                )}
                              </select>
                            )}
                            <input
                              value={settleNotes}
                              onChange={(e) => setSettleNotes(e.target.value)}
                              placeholder={tr(lang, 'Settlement remark / bill ref', 'समायोजन विवरण / बिल संदर्भ')}
                              className="flex-1 min-w-[160px] h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
                            />
                            <button
                              type="button"
                              onClick={() => void handleConfirmSettleUchanti(u)}
                              className="h-[30px] px-3 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold"
                            >
                              {tr(lang, 'Confirm Settle', 'समायोजन सहेजें')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSettlingUchantiId(null)}
                              className="h-[30px] px-2.5 rounded border border-[#CBD5E1] bg-white text-xs text-slate-600"
                            >
                              {t(lang, 'cancel')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW 3: SINGLE-PAGE MONTH-WISE DAY BOOK */}
      {subView === 'month_daybook' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900">
              {tr(lang, `Month-Wise Day Book Register (${selectedMonth})`, `मासिक रोजनामचा रजिस्टर (${selectedMonth})`)}
            </span>
            <span className="text-slate-500">
              {tr(lang, 'Click any date to open its Rokad Panna', 'रोकड़ पन्ना खोलने हेतु किसी भी तिथि पर क्लिक करें')}
            </span>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] text-slate-600 font-semibold">
                <th className="px-3">{tr(lang, 'Date', 'तिथि')}</th>
                <th className="px-3 text-right">{tr(lang, 'Bills', 'बिल')}</th>
                <th className="px-3 text-right">{tr(lang, 'Sales Total', 'कुल बिक्री')}</th>
                <th className="px-3 text-right">{tr(lang, 'Purchase Total', 'कुल खरीद')}</th>
                <th className="px-3 text-right text-[#047857]">{tr(lang, 'Jama (Cash In)', 'जमा (रोकड़ आवक)')}</th>
                <th className="px-3 text-right text-[#B91C1C]">{tr(lang, 'Naam (Cash Out)', 'नाम (रोकड़ जावक)')}</th>
                <th className="px-3 text-right">{tr(lang, 'Net Cash Flow', 'शुद्ध नकद प्रवाह')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono">
              {monthDays.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center font-sans text-slate-500">
                    {tr(lang, `No vouchers recorded in ${selectedMonth}.`, `${selectedMonth} में कोई वाउचर दर्ज नहीं है।`)}
                  </td>
                </tr>
              ) : (
                monthDays.map((d) => (
                  <tr
                    key={d.date}
                    className="h-[36px] hover:bg-amber-50/40 cursor-pointer"
                    onClick={() => {
                      setSelectedDate(d.date);
                      setSubView('rokad');
                    }}
                  >
                    <td className="px-3 font-semibold text-slate-900 underline decoration-slate-300">
                      {formatDisplayDate(d.date)}
                    </td>
                    <td className="px-3 text-right tabular-nums">{d.saleCount}</td>
                    <td className="px-3 text-right tabular-nums">{formatINR(d.saleTotal)}</td>
                    <td className="px-3 text-right tabular-nums">{formatINR(d.purchaseTotal)}</td>
                    <td className="px-3 text-right tabular-nums text-[#047857]">{formatINR(d.jamaCash)}</td>
                    <td className="px-3 text-right tabular-nums text-[#B91C1C]">{formatINR(d.naamCash)}</td>
                    <td className={`px-3 text-right font-bold tabular-nums ${d.netCashFlow >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>
                      {formatINR(d.netCashFlow)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Transfer Day Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="transfer-date-title">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-sm w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span id="transfer-date-title">{tr(lang, "Transfer Day's Rokad Entries", 'रोकड़ एंट्रियों की तिथि स्थानांतरण')}</span>
              <button type="button" onClick={() => setShowTransferModal(false)} aria-label={t(lang, 'close')}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTransferDay} className="p-4 space-y-3 text-xs">
              <p className="text-slate-600">
                {lang === 'hi' ? (
                  <>
                    <strong className="font-mono">{formatDisplayDate(selectedDate)}</strong> की सभी {cashSummary.dayEntries.length} एंट्रियाँ इस तिथि पर भेजें:
                  </>
                ) : (
                  <>
                    Move all {cashSummary.dayEntries.length} entries from{' '}
                    <strong className="font-mono">{formatDisplayDate(selectedDate)}</strong> to:
                  </>
                )}
              </p>
              <input
                type="date"
                value={transferTargetDate}
                onChange={(e) => setTransferTargetDate(e.target.value)}
                className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
              />
              {transferFeedback && <p className="text-[#047857] font-medium">{transferFeedback}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowTransferModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">
                  {t(lang, 'cancel')}
                </button>
                <button type="submit" className="h-[32px] px-3 bg-[#0F172A] text-white font-semibold rounded">
                  {tr(lang, 'Transfer', 'स्थानांतरित करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document Scan / Attachment Modal */}
      {attachTarget && (
        <ScanAttachModal
          lang={lang}
          title={`${attachTarget.voucherNo || tr(lang, 'Rokad', 'रोकड़')} — ${lang === 'hi' ? translateSystemAccount(lang, attachTarget.partyNameHi || attachTarget.partyName) : translateSystemAccount(lang, attachTarget.partyName)}`}
          attachments={attachTarget.attachments ?? []}
          onAdd={async (att) => {
            const updated: RokadEntry = {
              ...attachTarget,
              attachments: [...(attachTarget.attachments ?? []), att],
            };
            await saveRokadEntry(updated);
            setAttachTarget(updated);
          }}
          onRemove={async (id) => {
            const updated: RokadEntry = {
              ...attachTarget,
              attachments: (attachTarget.attachments ?? []).filter((a) => a.id !== id),
            };
            await saveRokadEntry(updated);
            setAttachTarget(updated);
          }}
          onClose={() => setAttachTarget(null)}
        />
      )}

      {/* Zero-Navigation Inline Naya Khata Modal (Alt+C) */}
      {quickPartyTarget && (
        <QuickPartyModal
          lang={lang}
          defaultRole={quickPartyTarget === 'jama' ? 'customer' : 'supplier'}
          defaultStateCode={settings.stateCode}
          onClose={() => setQuickPartyTarget(null)}
          onCreated={(party) => {
            if (quickPartyTarget === 'jama') {
              setJPartyId(party.id);
              setTimeout(() => jAmtRef.current?.focus(), 40);
            } else {
              setNPartyId(party.id);
              setTimeout(() => nAmtRef.current?.focus(), 40);
            }
          }}
        />
      )}
    </div>
  );
};
