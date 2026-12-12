import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Lock,
  MessageCircle,
  PlusCircle,
  Printer,
  Search,
  X,
} from 'lucide-react';
import type {
  CompanySettings,
  Invoice,
  Language,
  Party,
  RokadEntry,
  ShopRole,
} from '../types/models';
import {
  buildTakadaByajWhatsAppMessage,
  computeTakadaByajReport,
  type TakadaByajPartyReport,
} from '../utils/takadaByajEngine';
import { postByajDebitVoucher } from '../db/database';
import { formatDisplayDate, formatINR, todayISO } from '../i18n/translations';
import { buildUpiPaymentUri, buildWhatsAppShareUrl } from '../utils/keyboardNav';
import { round2 } from '../engine/talpati';

type OverdueBucketFilter = 'all' | 'gt0' | '15plus' | '30plus' | '60plus';

interface TakadaByajTabProps {
  lang: Language;
  settings: CompanySettings;
  shopRole?: ShopRole;
  actorEmail?: string;
  deviceVoucherPrefix?: string;
  parties: Party[];
  invoices: Invoice[];
  rokadEntries: RokadEntry[];
}

export const TakadaByajTab: React.FC<TakadaByajTabProps> = ({
  lang,
  settings,
  shopRole = 'OWNER',
  actorEmail,
  deviceVoucherPrefix = 'OWN-',
  parties,
  invoices,
  rokadEntries,
}) => {
  const canPostByaj = shopRole === 'OWNER' || shopRole === 'ACCOUNTANT';

  const [asOfDate, setAsOfDate] = useState<string>(todayISO());
  const [routeFilter, setRouteFilter] = useState<string>('ALL');
  const [overdueFilter, setOverdueFilter] = useState<OverdueBucketFilter>('all');
  const [search, setSearch] = useState<string>('');
  const [useGlobalRateOverride, setUseGlobalRateOverride] = useState<boolean>(false);
  const [globalRateInput, setGlobalRateInput] = useState<string>('1.5');
  const [applyCreditGrace, setApplyCreditGrace] = useState<boolean>(true);
  const [includeByajInWhatsApp, setIncludeByajInWhatsApp] = useState<boolean>(true);
  const [expandedPartyIds, setExpandedPartyIds] = useState<Record<string, boolean>>({});
  const [postingPartyId, setPostingPartyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [showPrintSheet, setShowPrintSheet] = useState<boolean>(false);

  const report = useMemo(
    () =>
      computeTakadaByajReport(parties, invoices, rokadEntries, {
        asOfDate,
        useGlobalRateOverride,
        globalMonthlyRate: Math.max(0, Number(globalRateInput) || 0),
        applyCreditGrace,
      }),
    [parties, invoices, rokadEntries, asOfDate, useGlobalRateOverride, globalRateInput, applyCreditGrace]
  );

  const routes = useMemo(() => {
    const set = new Set<string>();
    for (const r of report.parties) {
      if (r.areaOrRoute) set.add(r.areaOrRoute);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [report.parties]);

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.parties.filter((row) => {
      if (routeFilter !== 'ALL' && row.areaOrRoute !== routeFilter) return false;
      if (overdueFilter === 'gt0' && row.maxOverdueDays <= 0) return false;
      if (overdueFilter === '15plus' && row.maxOverdueDays < 15) return false;
      if (overdueFilter === '30plus' && row.maxOverdueDays < 30) return false;
      if (overdueFilter === '60plus' && row.maxOverdueDays < 60) return false;
      if (!q) return true;
      return (
        row.party.name.toLowerCase().includes(q) ||
        row.party.nameHi.toLowerCase().includes(q) ||
        (row.party.alias ?? '').toLowerCase().includes(q) ||
        row.areaOrRoute.toLowerCase().includes(q) ||
        (row.party.phone ?? '').includes(q)
      );
    });
  }, [report.parties, routeFilter, overdueFilter, search]);

  const filteredKpis = useMemo(
    () => ({
      totalReceivable: round2(filteredParties.reduce((s, p) => s + p.totalReceivable, 0)),
      overdueAmount: round2(filteredParties.reduce((s, p) => s + p.overdueAmount, 0)),
      calculatedByaj: round2(filteredParties.reduce((s, p) => s + p.calculatedByaj, 0)),
      activeFardiParties: filteredParties.length,
    }),
    [filteredParties]
  );

  function toggleExpand(partyId: string) {
    setExpandedPartyIds((prev) => ({ ...prev, [partyId]: !prev[partyId] }));
  }

  async function handlePostByaj(row: TakadaByajPartyReport) {
    setErrorMsg('');
    setFeedback('');
    if (!canPostByaj) {
      setErrorMsg('Only Shop Owner or Accountant can post Byaj (Interest) debit vouchers.');
      return;
    }
    if (row.calculatedByaj <= 0) {
      setErrorMsg(`Calculated Byaj for ${row.party.name} is ₹0.00.`);
      return;
    }
    setPostingPartyId(row.party.id);
    try {
      const entry = await postByajDebitVoucher({
        party: row.party,
        byajAmount: row.calculatedByaj,
        date: asOfDate,
        monthlyRate: row.effectiveMonthlyRate,
        narration: `Byaj Debit posted up to ${formatDisplayDate(asOfDate)} @ ${row.effectiveMonthlyRate}%/mo (${applyCreditGrace ? `after ${row.creditDays}d grace` : 'from bill date'})`,
        actorRole: shopRole,
        actorEmail,
        devicePrefix: deviceVoucherPrefix,
      });
      setFeedback(
        `Posted BYAJ_DEBIT ${entry.voucherNo} for ${row.party.name} (${formatINR(row.calculatedByaj)} added to Party Lena; Cash Box unchanged).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post Byaj voucher.');
    } finally {
      setPostingPartyId(null);
    }
  }

  function buildWhatsAppLink(row: TakadaByajPartyReport): string {
    const payable = includeByajInWhatsApp ? row.totalWithByaj : row.totalReceivable;
    const upiUri = settings.upiId
      ? buildUpiPaymentUri({
          upiId: settings.upiId,
          payeeName: settings.upiPayeeName || settings.firmName,
          amount: payable,
          note: `Takada ${row.party.name}`,
        })
      : '';
    const msg = buildTakadaByajWhatsAppMessage(
      settings.firmName,
      row,
      includeByajInWhatsApp,
      upiUri,
      lang
    );
    return buildWhatsAppShareUrl(row.party.whatsapp || row.party.phone || '', msg);
  }

  return (
    <div className="space-y-2.5" data-testid="takada-byaj-tab">
      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Total Receivable (Lena)</div>
          <div
            data-testid="fardi-kpi-receivable"
            className="text-base font-bold font-mono tabular-nums text-[#047857]"
          >
            {formatINR(filteredKpis.totalReceivable)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Overdue Amount</div>
          <div
            data-testid="fardi-kpi-overdue"
            className="text-base font-bold font-mono tabular-nums text-[#B91C1C]"
          >
            {formatINR(filteredKpis.overdueAmount)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Calculated Byaj (Interest)</div>
          <div
            data-testid="fardi-kpi-byaj"
            className="text-base font-bold font-mono tabular-nums text-amber-700"
          >
            {formatINR(filteredKpis.calculatedByaj)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Active Fardi Parties</div>
          <div
            data-testid="fardi-kpi-parties"
            className="text-base font-bold font-mono tabular-nums text-slate-900"
          >
            {filteredKpis.activeFardiParties}
          </div>
        </div>
      </div>

      {/* Filters & Byaj Engine Controls Bar */}
      <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-44">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                aria-label="Search Fardi party or route"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Party, alias, route..."
                className="w-full h-[30px] pl-8 pr-2 text-xs bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            <select
              aria-label="Filter by Route or Area"
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              <option value="ALL">All Routes / Areas</option>
              {routes.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>

            <div
              className="inline-flex border border-[#CBD5E1] rounded overflow-hidden bg-slate-100"
              role="group"
              aria-label="Overdue Aging Filter"
            >
              {(
                [
                  ['all', 'All'],
                  ['gt0', '>0d'],
                  ['15plus', '15+d'],
                  ['30plus', '30+d'],
                  ['60plus', '60+d'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setOverdueFilter(k)}
                  className={`h-[30px] px-2 text-[11px] font-semibold border-r last:border-r-0 border-[#CBD5E1] whitespace-nowrap ${
                    overdueFilter === k
                      ? 'bg-[#0F172A] text-white'
                      : 'text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeByajInWhatsApp}
                onChange={(e) => setIncludeByajInWhatsApp(e.target.checked)}
              />
              Include Byaj in WhatsApp
            </label>

            <button
              type="button"
              onClick={() => setShowPrintSheet(true)}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Takada Fardi
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
              <span>As Of:</span>
              <input
                type="date"
                aria-label="Byaj calculation date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className="h-[28px] px-1.5 font-mono text-xs border border-[#CBD5E1] rounded bg-white"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={useGlobalRateOverride}
                onChange={(e) => setUseGlobalRateOverride(e.target.checked)}
              />
              Global Byaj Override:
            </label>

            <div className="inline-flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min="0"
                aria-label="Global monthly Byaj rate percent"
                value={globalRateInput}
                disabled={!useGlobalRateOverride}
                onChange={(e) => setGlobalRateInput(e.target.value)}
                className="w-16 h-[28px] px-1.5 font-mono text-right text-xs border border-[#CBD5E1] rounded disabled:bg-slate-100 disabled:text-slate-400"
              />
              <span className="text-[11px] text-slate-600 font-mono">%/mo</span>
            </div>

            <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden bg-slate-100">
              <button
                type="button"
                onClick={() => setApplyCreditGrace(true)}
                className={`h-[28px] px-2 text-[11px] font-semibold border-r border-[#CBD5E1] ${
                  applyCreditGrace ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                With Grace Days
              </button>
              <button
                type="button"
                onClick={() => setApplyCreditGrace(false)}
                className={`h-[28px] px-2 text-[11px] font-semibold ${
                  !applyCreditGrace ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                No Grace (Bill Date)
              </button>
            </div>
          </div>

          <div className="text-[11px] text-slate-500">
            FIFO Engine: Oldest Opening / Sale / Byaj bills settled first · Simple Byaj = Pending × Rate × Days / 3000
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className="bg-[#ECFDF5] border border-emerald-200 text-[#047857] px-3 py-1.5 rounded text-xs font-medium"
        >
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="bg-[#FEF2F2] border border-red-200 text-[#B91C1C] px-3 py-1.5 rounded text-xs font-medium"
        >
          {errorMsg}
        </div>
      )}

      {/* FIFO Takada Fardi & Byaj Table */}
      <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[960px]">
            <thead>
              <tr className="bg-[#0F172A] text-slate-100 h-[34px] text-[11px] font-semibold">
                <th className="px-2 w-[34px] text-center border-r border-slate-700">+</th>
                <th className="px-3 border-r border-slate-700">Party · Route / Area</th>
                <th className="px-2 text-right border-r border-slate-700">Credit / Rate</th>
                <th className="px-2 text-right border-r border-slate-700">Receivable (Lena)</th>
                <th className="px-2 text-right border-r border-slate-700">Overdue Amt</th>
                <th className="px-2 text-right border-r border-slate-700">Max Overdue</th>
                <th className="px-2 text-right border-r border-slate-700">Calculated Byaj</th>
                <th className="px-2 text-right border-r border-slate-700">Total w/ Byaj</th>
                <th className="px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredParties.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    No active receivable (Lena) parties match the current Takada Fardi filter.
                  </td>
                </tr>
              ) : (
                filteredParties.map((row) => {
                  const isExpanded = Boolean(expandedPartyIds[row.party.id]);
                  return (
                    <React.Fragment key={row.party.id}>
                      <tr className="h-[38px] hover:bg-amber-50/30">
                        <td className="px-1 text-center border-r border-slate-200">
                          <button
                            type="button"
                            onClick={() => toggleExpand(row.party.id)}
                            aria-expanded={isExpanded}
                            aria-label={`Expand FIFO bills for ${row.party.name}`}
                            className="p-1 text-slate-600 hover:text-slate-900 rounded"
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </td>
                        <td className="px-3 border-r border-slate-200">
                          <div className="font-semibold text-slate-900">
                            {lang === 'hi' ? row.party.nameHi : row.party.name}
                          </div>
                          <div className="text-[10.5px] text-slate-500">
                            <span className="font-medium text-slate-700">{row.areaOrRoute}</span>
                            {row.party.phone ? ` · ${row.party.phone}` : ''} · {row.bills.length} pending bill
                            {row.bills.length === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="px-2 text-right font-mono tabular-nums text-slate-600 border-r border-slate-200">
                          {row.creditDays}d · {row.effectiveMonthlyRate}%/mo
                        </td>
                        <td className="px-2 text-right font-mono font-bold tabular-nums text-[#047857] border-r border-slate-200">
                          {formatINR(row.totalReceivable)}
                        </td>
                        <td className="px-2 text-right font-mono font-semibold tabular-nums text-[#B91C1C] border-r border-slate-200">
                          {row.overdueAmount > 0 ? formatINR(row.overdueAmount) : '—'}
                        </td>
                        <td className="px-2 text-right font-mono tabular-nums border-r border-slate-200">
                          {row.maxOverdueDays > 0 ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-red-200 font-bold text-[11px]">
                              {row.maxOverdueDays}d
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">Within {row.creditDays}d</span>
                          )}
                        </td>
                        <td className="px-2 text-right font-mono font-bold tabular-nums text-amber-700 border-r border-slate-200">
                          {formatINR(row.calculatedByaj)}
                        </td>
                        <td className="px-2 text-right font-mono font-bold tabular-nums text-slate-900 border-r border-slate-200">
                          {formatINR(row.totalWithByaj)}
                        </td>
                        <td className="px-3 text-right whitespace-nowrap space-x-1.5">
                          <a
                            href={buildWhatsAppLink(row)}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`WhatsApp Takada reminder for ${row.party.name}`}
                            className="h-[26px] inline-flex items-center gap-1 px-2 bg-[#047857] text-white rounded font-semibold hover:bg-emerald-800"
                          >
                            <MessageCircle className="w-3 h-3" />
                            WhatsApp
                          </a>

                          {canPostByaj ? (
                            <button
                              type="button"
                              disabled={row.calculatedByaj <= 0 || postingPartyId === row.party.id}
                              onClick={() => void handlePostByaj(row)}
                              className="h-[26px] inline-flex items-center gap-1 px-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white rounded font-semibold"
                            >
                              <PlusCircle className="w-3 h-3" />
                              + Post Byaj
                            </button>
                          ) : (
                            <span
                              title="Only Shop Owner or Accountant can post Byaj debit vouchers"
                              className="h-[26px] inline-flex items-center gap-1 px-2 bg-slate-100 border border-slate-200 text-slate-500 rounded text-[10.5px] font-medium"
                            >
                              <Lock className="w-3 h-3" />
                              Owner/CA
                            </span>
                          )}
                        </td>
                      </tr>

                      {/* Expanded Bill-by-Bill FIFO Aging Breakdown */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={9} className="p-2.5 border-t border-slate-200">
                            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
                              <div className="px-2.5 py-1.5 bg-slate-100 border-b border-[#CBD5E1] flex items-center justify-between text-[11px] font-semibold text-slate-700">
                                <span>
                                  Bill-by-Bill FIFO Aging Breakdown — {row.party.name} ({row.areaOrRoute})
                                </span>
                                <span className="font-mono text-slate-500">
                                  Last Jama Receipt: {row.lastReceiptDate ? formatDisplayDate(row.lastReceiptDate) : 'None'}
                                </span>
                              </div>
                              <table className="w-full text-left border-collapse text-[11px] font-mono">
                                <thead>
                                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 h-[28px]">
                                    <th className="px-2.5 font-sans">Type</th>
                                    <th className="px-2">Voucher #</th>
                                    <th className="px-2">Bill Date</th>
                                    <th className="px-2">Due Date</th>
                                    <th className="px-2 text-right">Original ₹</th>
                                    <th className="px-2 text-right">FIFO Settled</th>
                                    <th className="px-2 text-right">Pending ₹</th>
                                    <th className="px-2 text-right">Overdue</th>
                                    <th className="px-2 text-right">Byaj Days</th>
                                    <th className="px-2.5 text-right">Bill Byaj ₹</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {row.bills.map((bill) => (
                                    <tr key={bill.id} className="h-[30px]">
                                      <td className="px-2.5 font-sans">
                                        <span
                                          className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                            bill.kind === 'BYAJ_DEBIT'
                                              ? 'bg-amber-100 text-amber-900'
                                              : bill.kind === 'OPENING'
                                                ? 'bg-slate-200 text-slate-800'
                                                : 'bg-emerald-50 text-[#047857]'
                                          }`}
                                        >
                                          {bill.kind}
                                        </span>
                                      </td>
                                      <td className="px-2 font-semibold text-slate-800">{bill.voucherNo}</td>
                                      <td className="px-2 text-slate-600">{formatDisplayDate(bill.billDate)}</td>
                                      <td className="px-2 text-slate-600">{formatDisplayDate(bill.dueDate)}</td>
                                      <td className="px-2 text-right tabular-nums">{formatINR(bill.originalAmount, false)}</td>
                                      <td className="px-2 text-right tabular-nums text-[#047857]">
                                        {bill.settledAmount > 0 ? formatINR(bill.settledAmount, false) : '—'}
                                      </td>
                                      <td className="px-2 text-right font-bold tabular-nums text-slate-900">
                                        {formatINR(bill.pendingAmount, false)}
                                      </td>
                                      <td className="px-2 text-right tabular-nums">
                                        {bill.overdueDays > 0 ? (
                                          <span className="text-[#B91C1C] font-bold">{bill.overdueDays}d</span>
                                        ) : (
                                          <span className="text-slate-400">0d</span>
                                        )}
                                      </td>
                                      <td className="px-2 text-right tabular-nums text-slate-600">
                                        {bill.chargeableDays}d
                                      </td>
                                      <td className="px-2.5 text-right font-bold tabular-nums text-amber-700">
                                        {formatINR(bill.byajAmount, false)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Takada Fardi Collection Sheet Modal with blank "Collected ₹" column */}
      {showPrintSheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Print Takada Fardi Collection Sheet"
        >
          <div className="bg-white border border-[#CBD5E1] rounded max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="no-print bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs">
              <span className="font-bold">
                Takada Fardi Collection Sheet ({filteredParties.length} Parties · Route:{' '}
                {routeFilter === 'ALL' ? 'All Routes' : routeFilter})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-[28px] inline-flex items-center gap-1 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintSheet(false)}
                  aria-label="Close Takada Fardi print preview"
                  className="p-1 text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto bg-white text-slate-900 text-xs space-y-3">
              <div className="flex items-start justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-bold uppercase tracking-tight">{settings.firmName}</h2>
                  <p className="text-[11px] text-slate-600">
                    TAKADA FARDI — FIELD COLLECTION &amp; BYAJ SHEET (तकादा फर्दी सूची)
                  </p>
                </div>
                <div className="text-right font-mono text-[11px]">
                  <div>Date: {formatDisplayDate(asOfDate)}</div>
                  <div>Route: {routeFilter === 'ALL' ? 'All Routes' : routeFilter}</div>
                </div>
              </div>

              <table className="w-full text-left border-collapse border border-slate-400 text-[11px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-400 h-[30px] font-bold">
                    <th className="px-2 border-r border-slate-300 w-[30px]">#</th>
                    <th className="px-2 border-r border-slate-300">Party Name &amp; Phone</th>
                    <th className="px-2 border-r border-slate-300">Route / Area</th>
                    <th className="px-2 text-right border-r border-slate-300">Due (Lena)</th>
                    <th className="px-2 text-right border-r border-slate-300">Overdue</th>
                    <th className="px-2 text-right border-r border-slate-300">Byaj ₹</th>
                    <th className="px-2 text-right border-r border-slate-300 w-[115px]">Collected ₹</th>
                    <th className="px-2 w-[110px]">Mode / Sign</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {filteredParties.map((row, idx) => (
                    <tr key={row.party.id} className="h-[34px]">
                      <td className="px-2 font-mono border-r border-slate-300">{idx + 1}</td>
                      <td className="px-2 border-r border-slate-300">
                        <div className="font-semibold">{row.party.name}</div>
                        <div className="font-mono text-[10px] text-slate-500">{row.party.phone || '—'}</div>
                      </td>
                      <td className="px-2 border-r border-slate-300">{row.areaOrRoute}</td>
                      <td className="px-2 text-right font-mono font-bold tabular-nums border-r border-slate-300">
                        {formatINR(row.totalReceivable, false)}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-300">
                        {row.maxOverdueDays > 0 ? `${row.maxOverdueDays}d` : '0d'}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-300">
                        {formatINR(row.calculatedByaj, false)}
                      </td>
                      <td className="px-2 border-r border-slate-300 bg-slate-50/40" />
                      <td className="px-2" />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-500 h-[32px] font-bold font-mono">
                    <td colSpan={3} className="px-2 font-sans text-right border-r border-slate-300">
                      TOTAL ({filteredParties.length} Parties)
                    </td>
                    <td className="px-2 text-right tabular-nums border-r border-slate-300">
                      {formatINR(filteredKpis.totalReceivable, false)}
                    </td>
                    <td className="px-2 text-right border-r border-slate-300">—</td>
                    <td className="px-2 text-right tabular-nums border-r border-slate-300">
                      {formatINR(filteredKpis.calculatedByaj, false)}
                    </td>
                    <td className="px-2 border-r border-slate-300" />
                    <td className="px-2" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
