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
  todayISO,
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
  const [hHead, setHHead] = useState<string>('Shop Misc Expense');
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

  const jamaRows = useMemo(
    () => cashSummary.dayEntries.filter((e) => e.side === 'jama'),
    [cashSummary.dayEntries]
  );
  const naamRows = useMemo(
    () => cashSummary.dayEntries.filter((e) => e.side === 'naam'),
    [cashSummary.dayEntries]
  );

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
      ? lang === 'hi'
        ? 'जमा — JAMA (रोकड़ आवक / Receipts)'
        : 'JAMA (जमा · Cash Receipts)'
      : 'RECEIPTS (Debit Cash / Inflow)';

  const naamHeading =
    notation === 'mahajani'
      ? lang === 'hi'
        ? 'नाम — NAAM (रोकड़ जावक / Payments)'
        : 'NAAM (नाम · Cash Payments)'
      : 'PAYMENTS (Credit Cash / Outflow)';

  async function submitInlineJama(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setActionError('');
    if (!activeUser.canCreate) {
      setActionError(`Role "${activeUser.role}" does not have permission to add entries.`);
      return;
    }
    const party =
      activeParties.find((p) => p.id === jPartyId) ??
      (jPartyId === '__sys_cash_sales__'
        ? { id: 'sys_sales', name: 'Cash Sales / Direct Receipt', nameHi: 'नकद बिक्री / सीधी आवक' }
        : null);
    const amt = Number(jAmount) || 0;
    const disc = Number(jDiscount) || 0;
    const intr = Number(jInterest) || 0;
    if (!party || (amt <= 0 && disc <= 0 && intr <= 0)) {
      setActionError('Select an account and enter Cash Amount or Discount on Jama side.');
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
      setActionError(err instanceof Error ? err.message : 'Unable to save Jama entry.');
    }
  }

  async function submitInlineNaam(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setActionError('');
    if (!activeUser.canCreate) {
      setActionError(`Role "${activeUser.role}" does not have permission to add entries.`);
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
      setActionError('Select an account and enter Payment Amount or Expense on Naam side.');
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
      setActionError(err instanceof Error ? err.message : 'Unable to save Naam entry.');
    }
  }

  function startEditRow(row: RokadEntry) {
    if (!activeUser.canEdit) {
      setActionError(`Role "${activeUser.role}" cannot edit existing vouchers.`);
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
      setActionError(`Role "${activeUser.role}" cannot swap Jama/Naam side.`);
      return;
    }
    try {
      const swapped = await swapRokadEntrySide(row.id);
      if (swapped) {
        setTransferFeedback(
          `Swapped "${swapped.partyName}" (${formatINR(swapped.cashAmount)}) to ${swapped.side === 'jama' ? 'JAMA (Cash In)' : 'NAAM (Cash Out)'} & queued sync.`
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to swap Jama/Naam side.');
    }
  }

  async function handleDeleteRow(row: RokadEntry) {
    setActionError('');
    if (!activeUser.canDelete) {
      setActionError(`Role "${activeUser.role}" cannot delete entries.`);
      return;
    }
    try {
      await deleteRokadEntry(row);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Cannot delete entry.');
    }
  }

  async function handleSaveHolayti(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(hAmount) || 0;
    if (amt <= 0 || !hHead.trim()) return;
    try {
      await saveHolaytiEntry({
        id: generateId('hol'),
        date: selectedDate,
        side: hSide,
        head: hHead.trim(),
        amount: amt,
        narration: hNarration.trim(),
        updated_at: Date.now(),
      });
      setHAmount('');
      setHNarration('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save Holayti entry.');
    }
  }

  async function handleIssueUchanti(e: React.FormEvent) {
    e.preventDefault();
    setActionError('');
    if (!activeUser.canCreate) {
      setActionError(`Role "${activeUser.role}" cannot issue Uchanti advances.`);
      return;
    }
    const amt = Number(uAmount) || 0;
    if (!uHolder.trim() || amt <= 0) {
      setActionError('Enter Staff / Driver / Agent name and a valid Uchanti amount.');
      return;
    }
    try {
      await saveUchantiEntry(
        {
          id: generateId('uch'),
          date: selectedDate,
          holderName: uHolder.trim(),
          purpose: uPurpose.trim() || 'Temporary shop advance',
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
      setActionError(err instanceof Error ? err.message : 'Unable to issue Uchanti.');
    }
  }

  async function handleConfirmSettleUchanti(entry: UchantiEntry) {
    setActionError('');
    const targetParty =
      settleMode === 'party_ledger'
        ? activeParties.find((p) => p.id === settlePartyId)
        : undefined;
    if (settleMode === 'party_ledger' && !targetParty) {
      setActionError('Select a target party ledger to transfer this Uchanti advance.');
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
      setActionError(err instanceof Error ? err.message : 'Unable to settle Uchanti.');
    }
  }

  async function handleTransferDay(e: React.FormEvent) {
    e.preventDefault();
    try {
      const moved = await transferRokadDayEntries(selectedDate, transferTargetDate);
      setTransferFeedback(
        moved > 0
          ? `Moved ${moved} entries to ${formatDisplayDate(transferTargetDate)}.`
          : 'No entries found on this date.'
      );
      if (moved > 0) {
        setSelectedDate(transferTargetDate);
        setTimeout(() => {
          setShowTransferModal(false);
          setTransferFeedback('');
        }, 700);
      }
    } catch (err) {
      setTransferFeedback(err instanceof Error ? err.message : 'Transfer blocked.');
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
              {notation === 'mahajani' ? (lang === 'hi' ? 'रोकड़ पन्ना' : 'Rokad Panna') : 'Cash Book'}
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
              {notation === 'mahajani' ? 'Holayti (Petty)' : 'Petty Cash'}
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
              <span>{lang === 'hi' ? 'उचंती (Uchanti)' : 'Uchanti (Advances)'}</span>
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
              Month-Wise Day Book
            </button>
          </div>

          {subView !== 'month_daybook' ? (
            <div className="inline-flex items-center border border-[#CBD5E1] rounded overflow-hidden bg-white">
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDateISO(selectedDate, -1))}
                aria-label="Previous Day"
                className="h-[30px] px-2 text-slate-600 hover:bg-slate-100"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="date"
                aria-label="Rokad Date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-[30px] px-2 text-xs font-mono tabular-nums border-x border-[#CBD5E1] bg-white"
              />
              <button
                type="button"
                onClick={() => setSelectedDate(shiftDateISO(selectedDate, 1))}
                aria-label="Next Day"
                className="h-[30px] px-2 text-slate-600 hover:bg-slate-100"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <input
              type="month"
              aria-label="Select Day Book Month"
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
                Today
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
                Transfer Date
              </button>
              {onOpenBahiPrint && (
                <button
                  type="button"
                  onClick={() => onOpenBahiPrint('rokad_panna', selectedDate)}
                  className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Bahi
                </button>
              )}
            </>
          )}
        </div>

        {/* Live Opening / Closing Cash Strip */}
        <div className="flex items-center gap-4 text-xs">
          {isDateFrozen && (
            <span className="font-mono font-semibold text-[#B91C1C]">
              FROZEN (Locked ≤ {settings.freezeDate})
            </span>
          )}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Opening:</span>
            <span
              data-testid="rokad-opening-cash"
              className="font-mono font-semibold tabular-nums text-slate-900"
            >
              {formatINR(cashSummary.openingForDay)}
            </span>
          </div>
          <span className="text-slate-300">|</span>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Closing Cash:</span>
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
            {/* LEFT HALF — JAMA (जमा / Cash Receipts) */}
            <div className="flex flex-col min-w-0">
              <div className="px-3 py-2 bg-[#ECFDF5] border-b border-[#CBD5E1] flex items-center justify-between">
                <span className="text-xs font-bold text-[#047857] tracking-tight">
                  {jamaHeading}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-[#047857]">
                  Day Cash In: {formatINR(cashSummary.dayJamaCash)}
                </span>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full table-fixed text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-[#CBD5E1] text-[11px] font-semibold text-slate-600 h-[32px]">
                      <th className="px-1.5 w-[64px] border-r border-slate-200">Vch #</th>
                      <th className="px-2 border-r border-slate-200">Party / Account</th>
                      <th className="px-1 w-[56px] border-r border-slate-200">Mode</th>
                      <th className="px-1.5 w-[64px] text-right border-r border-slate-200">Disc</th>
                      <th className="px-1.5 w-[86px] text-right border-r border-slate-200">Amount (₹)</th>
                      <th className="px-1 w-[84px] text-center" aria-label="Row actions" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {/* Mandatory Opening Cash Balance Row at Top of Left Column */}
                    <tr className="h-[36px] bg-emerald-50/35 font-semibold">
                      <td className="px-2 font-mono text-[11px] text-slate-500 border-r border-slate-200">
                        OPEN
                      </td>
                      <td colSpan={3} className="px-2 text-slate-800 border-r border-slate-200">
                        {lang === 'hi' ? 'प्रारंभिक रोकड़ शेष (Opening Cash Balance)' : 'Opening Cash Balance (Brought Forward)'}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums text-slate-900 border-r border-slate-200">
                        {formatINR(cashSummary.openingForDay, false)}
                      </td>
                      <td className="px-1" />
                    </tr>

                    {/* Populated JAMA Entries */}
                    {jamaRows.map((row, idx) => (
                      <tr key={row.id} className="h-[36px] hover:bg-amber-50/30">
                        <td className="px-2 font-mono text-[11px] text-slate-600 border-r border-slate-200 whitespace-nowrap">
                          {row.voucherNo || `JV-${idx + 1}`}
                        </td>
                        <td className="px-2 border-r border-slate-200 max-w-[200px]">
                          <div className="font-medium text-slate-900 truncate">
                            {lang === 'hi' ? row.partyNameHi || row.partyName : row.partyName}
                          </div>
                          {(row.narration || row.interestOrExpenseAmount > 0) && (
                            <div className="text-[10px] text-slate-500 truncate">
                              {row.interestOrExpenseAmount > 0 ? `Int: ₹${row.interestOrExpenseAmount} · ` : ''}
                              {row.narration}
                            </div>
                          )}
                        </td>
                        <td className="px-1.5 font-mono text-[11px] uppercase text-slate-600 border-r border-slate-200">
                          {row.paymentChannel}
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
                            title="Swap Jama ↔ Naam"
                            aria-label={`Swap Jama/Naam for ${row.partyName}`}
                            className="p-1 text-amber-700 hover:text-amber-900 hover:bg-amber-50 rounded"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setAttachTarget(row)}
                            aria-label={`Attach scan to ${row.partyName}`}
                            className="p-1 text-slate-400 hover:text-slate-800"
                          >
                            <Paperclip className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditRow(row)}
                            aria-label={`Edit Jama ${row.partyName}`}
                            className="p-1 text-slate-400 hover:text-amber-600"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row)}
                            aria-label={`Delete Jama ${row.partyName}`}
                            className="p-1 text-slate-400 hover:text-[#B91C1C]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))}

                    {/* Inline Rapid-Entry Row Directly Inside JAMA Table */}
                    <tr className="bg-emerald-50/20">
                      <td className="p-1 border-r border-slate-200 font-mono text-[10px] text-[#047857] font-semibold text-center">
                        {editingJamaId ? 'EDIT' : '+NEW'}
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <div className="flex items-center gap-1">
                          <select
                            ref={jPartyRef}
                            id="rokad-party"
                            aria-label="Jama Party Account"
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
                              {lang === 'hi' ? 'नकद बिक्री / सीधी आवक (System)' : 'Cash Sales / Direct Receipt (System)'}
                            </option>
                            {activeParties.map((p) => (
                              <option key={p.id} value={p.id}>
                                {lang === 'hi' ? p.nameHi : p.name} ({formatINR(Math.abs(partyBalances[p.id] ?? 0), false)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title="Create Naya Khata inline (Alt+C)"
                            onClick={() => setQuickPartyTarget('jama')}
                            aria-label="New Jama Party (Alt+C)"
                            className="h-[34px] px-1.5 shrink-0 rounded border border-[#CBD5E1] bg-white hover:bg-amber-50 text-slate-700"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          aria-label="Jama Mode"
                          value={jMode}
                          onChange={(e) => setJMode(e.target.value as 'cash' | 'upi' | 'bank')}
                          className="w-full h-[34px] px-1 text-[11px] bg-white border border-[#CBD5E1] rounded"
                        >
                          <option value="cash">Cash</option>
                          <option value="upi">UPI</option>
                          <option value="bank">Bank</option>
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          ref={jDiscRef}
                          type="number"
                          step="0.01"
                          aria-label="Discount / Kasar ₹"
                          placeholder="Disc"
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
                          aria-label="Cash ₹"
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
                          aria-label="Add Entry"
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
                            aria-label="Jama Narration"
                            placeholder="Jama Remark / Narration (press Enter to save)"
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
                            aria-label="Jama Interest Charges"
                            placeholder="Interest ₹"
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
                <span>Total (Opening + Cash Jama)</span>
                <span className="font-mono tabular-nums text-sm">
                  {formatINR(balancingCashGrandTotal)}
                </span>
              </div>
            </div>

            {/* RIGHT HALF — NAAM (नाम / Cash Payments) */}
            <div className="flex flex-col min-w-0">
              <div className="px-3 py-2 bg-[#FEF2F2] border-b border-[#CBD5E1] flex items-center justify-between">
                <span className="text-xs font-bold text-[#B91C1C] tracking-tight">
                  {naamHeading}
                </span>
                <span className="text-xs font-mono font-bold tabular-nums text-[#B91C1C]">
                  Day Cash Out: {formatINR(cashSummary.dayNaamCash)}
                </span>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="w-full table-fixed text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-[#CBD5E1] text-[11px] font-semibold text-slate-600 h-[32px]">
                      <th className="px-1.5 w-[64px] border-r border-slate-200">Vch #</th>
                      <th className="px-2 border-r border-slate-200">Party / Account</th>
                      <th className="px-1 w-[56px] border-r border-slate-200">Mode</th>
                      <th className="px-1.5 w-[64px] text-right border-r border-slate-200">Exp/Diff</th>
                      <th className="px-1.5 w-[86px] text-right border-r border-slate-200">Amount (₹)</th>
                      <th className="px-1 w-[84px] text-center" aria-label="Row actions" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {/* Populated NAAM Entries */}
                    {naamRows.map((row, idx) => (
                      <tr key={row.id} className="h-[36px] hover:bg-amber-50/30">
                        <td className="px-2 font-mono text-[11px] text-slate-600 border-r border-slate-200 whitespace-nowrap">
                          {row.voucherNo || `NV-${idx + 1}`}
                        </td>
                        <td className="px-2 border-r border-slate-200 max-w-[200px]">
                          <div className="font-medium text-slate-900 truncate">
                            {lang === 'hi' ? row.partyNameHi || row.partyName : row.partyName}
                          </div>
                          {(row.narration || row.discountAmount > 0) && (
                            <div className="text-[10px] text-slate-500 truncate">
                              {row.discountAmount > 0 ? `Kasar: ₹${row.discountAmount} · ` : ''}
                              {row.narration}
                            </div>
                          )}
                        </td>
                        <td className="px-1.5 font-mono text-[11px] uppercase text-slate-600 border-r border-slate-200">
                          {row.paymentChannel}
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
                            title="Swap Naam ↔ Jama"
                            aria-label={`Swap Jama/Naam for ${row.partyName}`}
                            className="p-1 text-amber-700 hover:text-amber-900 hover:bg-amber-50 rounded"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setAttachTarget(row)}
                            aria-label={`Attach scan to ${row.partyName}`}
                            className="p-1 text-slate-400 hover:text-slate-800"
                          >
                            <Paperclip className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditRow(row)}
                            aria-label={`Edit Naam ${row.partyName}`}
                            className="p-1 text-slate-400 hover:text-amber-600"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row)}
                            aria-label={`Delete Naam ${row.partyName}`}
                            className="p-1 text-slate-400 hover:text-[#B91C1C]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))}

                    {/* Inline Rapid-Entry Row Directly Inside NAAM Table */}
                    <tr className="bg-red-50/20">
                      <td className="p-1 border-r border-slate-200 font-mono text-[10px] text-[#B91C1C] font-semibold text-center">
                        {editingNaamId ? 'EDIT' : '+NEW'}
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <div className="flex items-center gap-1">
                          <select
                            ref={nPartyRef}
                            aria-label="Naam Party Account"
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
                              {lang === 'hi' ? 'दुकान खर्च / सीधा भुगतान (System)' : 'Shop Expense / Direct Payment (System)'}
                            </option>
                            {activeParties.map((p) => (
                              <option key={p.id} value={p.id}>
                                {lang === 'hi' ? p.nameHi : p.name} ({formatINR(Math.abs(partyBalances[p.id] ?? 0), false)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title="Create Naya Khata inline (Alt+C)"
                            onClick={() => setQuickPartyTarget('naam')}
                            aria-label="New Naam Party (Alt+C)"
                            className="h-[34px] px-1.5 shrink-0 rounded border border-[#CBD5E1] bg-white hover:bg-amber-50 text-slate-700"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <select
                          aria-label="Naam Mode"
                          value={nMode}
                          onChange={(e) => setNMode(e.target.value as 'cash' | 'upi' | 'bank')}
                          className="w-full h-[34px] px-1 text-[11px] bg-white border border-[#CBD5E1] rounded"
                        >
                          <option value="cash">Cash</option>
                          <option value="upi">UPI</option>
                          <option value="bank">Bank</option>
                        </select>
                      </td>
                      <td className="p-1 border-r border-slate-200">
                        <input
                          ref={nExpRef}
                          type="number"
                          step="0.01"
                          aria-label="Expense or Difference ₹"
                          placeholder="Exp"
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
                          aria-label="Naam Cash Payment ₹"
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
                          aria-label="Add Naam Payment"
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
                            aria-label="Naam Narration"
                            placeholder="Naam Remark / Expense Head (press Enter to save)"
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
                            aria-label="Naam Kasar Received"
                            placeholder="Kasar ₹"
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
                        CLOSE
                      </td>
                      <td colSpan={3} className="px-2 text-slate-900 border-r border-slate-200">
                        {lang === 'hi' ? 'अंतिम रोकड़ शेष (Closing Cash Balance)' : 'Closing Cash Balance (Carried Forward)'}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums text-[#0F172A] border-r border-slate-200">
                        {formatINR(cashSummary.closingForDay, false)}
                      </td>
                      <td className="px-1" />
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Exact Balancing Footer — Right Column (Matches Left to Exact Paisa) */}
              <div className="px-3 py-2 bg-[#FEF2F2] border-t border-[#CBD5E1] flex items-center justify-between text-xs font-bold text-[#B91C1C]">
                <span>Total (Cash Naam + Closing Cash)</span>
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
                Holayti / Petty Cash Book (होलायती) — {formatDisplayDate(selectedDate)}
              </span>
              <span className="text-xs text-slate-500 ml-2">
                Small daily tea, auto, coolie & miscellaneous shop expenses
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-[#047857]">Imprest In: {formatINR(holaytiSummary.totalIn)}</span>
              <span className="text-[#B91C1C]">Spent: {formatINR(holaytiSummary.totalOut)}</span>
              <span className="font-bold text-slate-900">
                Petty Cash Left: {formatINR(holaytiSummary.balance)}
              </span>
            </div>
          </div>

          <form onSubmit={handleSaveHolayti} className="p-2.5 border-b border-[#CBD5E1] bg-slate-50/50 grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
            <select
              value={hSide}
              onChange={(e) => setHSide(e.target.value as 'in' | 'out')}
              className="md:col-span-2 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              <option value="out">Expense Out (Kharch)</option>
              <option value="in">Cash Float In (Imprest)</option>
            </select>
            <input
              value={hHead}
              onChange={(e) => setHHead(e.target.value)}
              placeholder="Expense Head (Tea, Coolie, Auto, Courier)"
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <input
              type="number"
              step="0.01"
              value={hAmount}
              onChange={(e) => setHAmount(e.target.value)}
              placeholder="Amount ₹"
              className="md:col-span-2 h-[34px] px-2 text-xs font-mono text-right bg-white border border-[#CBD5E1] rounded"
            />
            <input
              value={hNarration}
              onChange={(e) => setHNarration(e.target.value)}
              placeholder="Remark / Receipt detail"
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <button
              type="submit"
              className="md:col-span-2 h-[34px] px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800"
            >
              + Add Holayti
            </button>
          </form>

          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] text-slate-600 font-semibold">
                <th className="px-3">Date</th>
                <th className="px-3">Type</th>
                <th className="px-3">Expense / Imprest Head</th>
                <th className="px-3">Narration</th>
                <th className="px-3 text-right">Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {holaytiSummary.dayRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    No Holayti petty cash entries for {formatDisplayDate(selectedDate)}.
                  </td>
                </tr>
              ) : (
                holaytiSummary.dayRows.map((h) => (
                  <tr key={h.id} className="h-[36px] hover:bg-slate-50">
                    <td className="px-3 font-mono">{formatDisplayDate(h.date)}</td>
                    <td className="px-3 font-semibold">
                      <span className={h.side === 'in' ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                        {h.side === 'in' ? 'Float In' : 'Expense Out'}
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

      {/* VIEW 2B: UCHANTI (TEMPORARY CASH ADVANCES TO STAFF / DRIVERS / AGENTS) */}
      {subView === 'uchanti' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HandCoins className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-bold text-slate-900">
                {lang === 'hi'
                  ? 'उचंती रजिस्टर — अस्थायी नकद अग्रिम (Uchanti Advances)'
                  : 'Uchanti Register (उचंती) — Temporary Cash Advances to Staff, Drivers & Agents'}
              </span>
            </div>
            <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-amber-700 font-bold">
                Open Advances ({uchantiSummary.openCount}): {formatINR(uchantiSummary.openTotal)}
              </span>
              <span className="text-[#047857]">
                Settled: {formatINR(uchantiSummary.settledTotal)}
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
              placeholder="Staff / Driver / Agent Name *"
              aria-label="Uchanti Holder Name"
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <input
              value={uPurpose}
              onChange={(e) => setUPurpose(e.target.value)}
              placeholder="Purpose (Diesel, Mandi Freight, Market Purchase…)"
              aria-label="Uchanti Purpose"
              className="md:col-span-3 h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            />
            <input
              type="number"
              step="0.01"
              value={uAmount}
              onChange={(e) => setUAmount(e.target.value)}
              placeholder="Amount ₹"
              aria-label="Uchanti Amount"
              className="md:col-span-2 h-[34px] px-2 text-xs font-mono text-right bg-white border border-[#CBD5E1] rounded"
            />
            <label className="md:col-span-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={uPostToRokad}
                onChange={(e) => setUPostToRokad(e.target.checked)}
              />
              Post Naam to Rokad
            </label>
            <button
              type="submit"
              className="md:col-span-2 h-[34px] px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800"
            >
              + Issue Uchanti
            </button>
          </form>

          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] text-slate-600 font-semibold">
                <th className="px-3">Date</th>
                <th className="px-3">Staff / Driver / Agent</th>
                <th className="px-3">Purpose / Settlement Detail</th>
                <th className="px-3 text-right">Amount (₹)</th>
                <th className="px-3">Status</th>
                <th className="px-3 text-right">One-Click Settle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {uchantiSummary.active.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No temporary Uchanti advances recorded yet. Issue an advance above to track unbilled cash given to drivers or staff.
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
                            Settled on {u.settledDate ? formatDisplayDate(u.settledDate) : '—'} via{' '}
                            <strong>
                              {u.settlementMode === 'cash_return'
                                ? 'Cash Return'
                                : u.settlementMode === 'expense'
                                  ? 'Shop Expense'
                                  : `Party Ledger (${u.settlementTargetPartyName || 'Party'})`}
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
                            OPEN
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-200 text-[#047857] text-[10.5px] font-bold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            SETTLED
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
                            Settle Uchanti
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Closed</span>
                        )}
                      </td>
                    </tr>
                    {settlingUchantiId === u.id && (
                      <tr className="bg-emerald-50/40">
                        <td colSpan={6} className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-bold text-slate-800">
                              Settle {formatINR(u.amountGiven)} ({u.holderName}) into:
                            </span>
                            <select
                              aria-label="Uchanti Settlement Mode"
                              value={settleMode}
                              onChange={(e) => setSettleMode(e.target.value as UchantiSettlementMode)}
                              className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
                            >
                              <option value="cash_return">Cash Return to Rokad (Jama)</option>
                              <option value="expense">Book as Shop Expense (0 Cash Impact)</option>
                              <option value="party_ledger">Transfer to Party Ledger</option>
                            </select>
                            {settleMode === 'party_ledger' && (
                              <select
                                aria-label="Target Party for Uchanti"
                                value={settlePartyId}
                                onChange={(e) => setSettlePartyId(e.target.value)}
                                className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
                              >
                                {activeParties.length === 0 ? (
                                  <option value="">-- Create a party first --</option>
                                ) : (
                                  activeParties.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))
                                )}
                              </select>
                            )}
                            <input
                              value={settleNotes}
                              onChange={(e) => setSettleNotes(e.target.value)}
                              placeholder="Settlement remark / bill ref"
                              className="flex-1 min-w-[160px] h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
                            />
                            <button
                              type="button"
                              onClick={() => void handleConfirmSettleUchanti(u)}
                              className="h-[30px] px-3 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold"
                            >
                              Confirm Settle
                            </button>
                            <button
                              type="button"
                              onClick={() => setSettlingUchantiId(null)}
                              className="h-[30px] px-2.5 rounded border border-[#CBD5E1] bg-white text-xs text-slate-600"
                            >
                              Cancel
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
              Month-Wise Day Book Register ({selectedMonth})
            </span>
            <span className="text-slate-500">Click any date to open its Rokad Panna</span>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] text-slate-600 font-semibold">
                <th className="px-3">Date</th>
                <th className="px-3 text-right">Bills</th>
                <th className="px-3 text-right">Sales Total</th>
                <th className="px-3 text-right">Purchase Total</th>
                <th className="px-3 text-right text-[#047857]">Jama (Cash In)</th>
                <th className="px-3 text-right text-[#B91C1C]">Naam (Cash Out)</th>
                <th className="px-3 text-right">Net Cash Flow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono">
              {monthDays.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center font-sans text-slate-500">
                    No vouchers recorded in {selectedMonth}.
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
              <span id="transfer-date-title">Transfer Day&apos;s Rokad Entries</span>
              <button type="button" onClick={() => setShowTransferModal(false)} aria-label="Close transfer modal">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleTransferDay} className="p-4 space-y-3 text-xs">
              <p className="text-slate-600">
                Move all {cashSummary.dayEntries.length} entries from{' '}
                <strong className="font-mono">{formatDisplayDate(selectedDate)}</strong> to:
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
                  Cancel
                </button>
                <button type="submit" className="h-[32px] px-3 bg-[#0F172A] text-white font-semibold rounded">
                  Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document Scan / Attachment Modal */}
      {attachTarget && (
        <ScanAttachModal
          title={`${attachTarget.voucherNo || 'Rokad'} — ${attachTarget.partyName}`}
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
