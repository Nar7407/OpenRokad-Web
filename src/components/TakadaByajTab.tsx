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
import {
  formatDisplayDate,
  formatINR,
  todayISO,
  tr,
  translateFirmName,
} from '../i18n/translations';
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

  function billKindLabel(kind: string): string {
    if (lang !== 'hi') return kind;
    if (kind === 'BYAJ_DEBIT') return 'ब्याज नामे';
    if (kind === 'OPENING') return 'प्रारंभिक';
    if (kind === 'SALE') return 'बिक्री';
    return kind;
  }

  async function handlePostByaj(row: TakadaByajPartyReport) {
    setErrorMsg('');
    setFeedback('');
    const displayParty = lang === 'hi' ? row.party.nameHi || row.party.name : row.party.name;
    if (!canPostByaj) {
      setErrorMsg(
        tr(
          lang,
          'Only Shop Owner or Accountant can post Byaj (Interest) debit vouchers.',
          'केवल दुकान मालिक या मुनीम ही ब्याज नामे वाउचर दर्ज कर सकते हैं।'
        )
      );
      return;
    }
    if (row.calculatedByaj <= 0) {
      setErrorMsg(
        tr(
          lang,
          `Calculated Byaj for ${row.party.name} is ₹0.00.`,
          `${displayParty} के लिए गणना किया गया ब्याज ₹0.00 है।`
        )
      );
      return;
    }
    setPostingPartyId(row.party.id);
    try {
      const entry = await postByajDebitVoucher({
        party: row.party,
        byajAmount: row.calculatedByaj,
        date: asOfDate,
        monthlyRate: row.effectiveMonthlyRate,
        narration:
          lang === 'hi'
            ? `${formatDisplayDate(asOfDate)} तक का ब्याज नामे @ ${row.effectiveMonthlyRate}%/माह (${applyCreditGrace ? `${row.creditDays} दिन अवधि के बाद` : 'बिल तिथि से'})`
            : `Byaj Debit posted up to ${formatDisplayDate(asOfDate)} @ ${row.effectiveMonthlyRate}%/mo (${applyCreditGrace ? `after ${row.creditDays}d grace` : 'from bill date'})`,
        actorRole: shopRole,
        actorEmail,
        devicePrefix: deviceVoucherPrefix,
      });
      setFeedback(
        tr(
          lang,
          `Posted BYAJ_DEBIT ${entry.voucherNo} for ${row.party.name} (${formatINR(row.calculatedByaj)} added to Party Lena; Cash Box unchanged).`,
          `${displayParty} के लिए ब्याज नामे वाउचर ${entry.voucherNo} दर्ज हुआ (${formatINR(row.calculatedByaj)} पार्टी के लेने में जोड़ा गया; रोकड़ बक्सा अपरिवर्तित)।`
        )
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr(lang, 'Unable to post Byaj voucher.', 'ब्याज वाउचर दर्ज करने में समस्या आई।')
      );
    } finally {
      setPostingPartyId(null);
    }
  }

  function buildWhatsAppLink(row: TakadaByajPartyReport): string {
    const payable = includeByajInWhatsApp ? row.totalWithByaj : row.totalReceivable;
    const firmLabel = translateFirmName(lang, settings.firmName, settings.firmNameHi);
    const upiUri = settings.upiId
      ? buildUpiPaymentUri({
          upiId: settings.upiId,
          payeeName: settings.upiPayeeName || firmLabel,
          amount: payable,
          note: `${tr(lang, 'Takada', 'तकादा')} ${lang === 'hi' ? row.party.nameHi || row.party.name : row.party.name}`,
        })
      : '';
    const msg = buildTakadaByajWhatsAppMessage(
      firmLabel,
      row,
      includeByajInWhatsApp,
      upiUri,
      lang
    );
    return buildWhatsAppShareUrl(row.party.whatsapp || row.party.phone || '', msg);
  }

  const firmDisplay = translateFirmName(lang, settings.firmName, settings.firmNameHi);

  return (
    <div className="space-y-2.5" data-testid="takada-byaj-tab">
      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, 'Total Receivable (Lena)', 'कुल लेना (बाकी आवक)')}
          </div>
          <div
            data-testid="fardi-kpi-receivable"
            className="text-base font-bold font-mono tabular-nums text-[#047857]"
          >
            {formatINR(filteredKpis.totalReceivable)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, 'Overdue Amount', 'अतिदेय राशि')}
          </div>
          <div
            data-testid="fardi-kpi-overdue"
            className="text-base font-bold font-mono tabular-nums text-[#B91C1C]"
          >
            {formatINR(filteredKpis.overdueAmount)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, 'Calculated Byaj (Interest)', 'गणित ब्याज')}
          </div>
          <div
            data-testid="fardi-kpi-byaj"
            className="text-base font-bold font-mono tabular-nums text-amber-700"
          >
            {formatINR(filteredKpis.calculatedByaj)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, 'Active Fardi Parties', 'सक्रिय फर्दी पार्टियाँ')}
          </div>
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
                aria-label={tr(lang, 'Search Fardi party or route', 'फर्दी पार्टी या मार्ग खोजें')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr(lang, 'Party, alias, route...', 'पार्टी, उपनाम, मार्ग...')}
                className="w-full h-[30px] pl-8 pr-2 text-xs bg-white border border-[#CBD5E1] rounded"
              />
            </div>

            <select
              aria-label={tr(lang, 'Filter by Route or Area', 'मार्ग या क्षेत्र के अनुसार छानें')}
              value={routeFilter}
              onChange={(e) => setRouteFilter(e.target.value)}
              className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              <option value="ALL">{tr(lang, 'All Routes / Areas', 'सभी मार्ग / क्षेत्र')}</option>
              {routes.map((rt) => (
                <option key={rt} value={rt}>
                  {rt}
                </option>
              ))}
            </select>

            <div
              className="inline-flex border border-[#CBD5E1] rounded overflow-hidden bg-slate-100"
              role="group"
              aria-label={tr(lang, 'Overdue Aging Filter', 'अतिदेय अवधि फ़िल्टर')}
            >
              {(
                [
                  ['all', tr(lang, 'All', 'सभी')],
                  ['gt0', tr(lang, '>0d', '>0 दिन')],
                  ['15plus', tr(lang, '15+d', '15+ दिन')],
                  ['30plus', tr(lang, '30+d', '30+ दिन')],
                  ['60plus', tr(lang, '60+d', '60+ दिन')],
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
              {tr(lang, 'Include Byaj in WhatsApp', 'व्हाट्सएप में ब्याज शामिल करें')}
            </label>

            <button
              type="button"
              onClick={() => setShowPrintSheet(true)}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              {tr(lang, 'Print Takada Fardi', 'तकादा फर्दी प्रिंट करें')}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
              <span>{tr(lang, 'As Of:', 'तिथि तक:')}</span>
              <input
                type="date"
                aria-label={tr(lang, 'Byaj calculation date', 'ब्याज गणना तिथि')}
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
              {tr(lang, 'Global Byaj Override:', 'समान ब्याज दर लागू करें:')}
            </label>

            <div className="inline-flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min="0"
                aria-label={tr(lang, 'Global monthly Byaj rate percent', 'समान मासिक ब्याज दर प्रतिशत')}
                value={globalRateInput}
                disabled={!useGlobalRateOverride}
                onChange={(e) => setGlobalRateInput(e.target.value)}
                className="w-16 h-[28px] px-1.5 font-mono text-right text-xs border border-[#CBD5E1] rounded disabled:bg-slate-100 disabled:text-slate-400"
              />
              <span className="text-[11px] text-slate-600 font-mono">
                {tr(lang, '%/mo', '%/माह')}
              </span>
            </div>

            <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden bg-slate-100">
              <button
                type="button"
                onClick={() => setApplyCreditGrace(true)}
                className={`h-[28px] px-2 text-[11px] font-semibold border-r border-[#CBD5E1] ${
                  applyCreditGrace ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tr(lang, 'With Grace Days', 'छूट अवधि सहित')}
              </button>
              <button
                type="button"
                onClick={() => setApplyCreditGrace(false)}
                className={`h-[28px] px-2 text-[11px] font-semibold ${
                  !applyCreditGrace ? 'bg-amber-600 text-white' : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tr(lang, 'No Grace (Bill Date)', 'बिना छूट (बिल तिथि से)')}
              </button>
            </div>
          </div>

          <div className="text-[11px] text-slate-500">
            {tr(
              lang,
              'FIFO Engine: Oldest Opening / Sale / Byaj bills settled first · Simple Byaj = Pending × Rate × Days / 3000',
              'क्रमबद्ध समायोजन: सबसे पुराने प्रारंभिक / बिक्री / ब्याज बिल पहले चुकता होते हैं · साधारण ब्याज = बाकी × दर × दिन / 3000'
            )}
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
                <th className="px-3 border-r border-slate-700">
                  {tr(lang, 'Party · Route / Area', 'पार्टी · मार्ग / क्षेत्र')}
                </th>
                <th className="px-2 text-right border-r border-slate-700">
                  {tr(lang, 'Credit / Rate', 'उधार अवधि / दर')}
                </th>
                <th className="px-2 text-right border-r border-slate-700">
                  {tr(lang, 'Receivable (Lena)', 'लेना (बाकी)')}
                </th>
                <th className="px-2 text-right border-r border-slate-700">
                  {tr(lang, 'Overdue Amt', 'अतिदेय राशि')}
                </th>
                <th className="px-2 text-right border-r border-slate-700">
                  {tr(lang, 'Max Overdue', 'अधिकतम देरी')}
                </th>
                <th className="px-2 text-right border-r border-slate-700">
                  {tr(lang, 'Calculated Byaj', 'गणित ब्याज')}
                </th>
                <th className="px-2 text-right border-r border-slate-700">
                  {tr(lang, 'Total w/ Byaj', 'ब्याज सहित कुल')}
                </th>
                <th className="px-3 text-right">{tr(lang, 'Actions', 'कार्य')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredParties.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    {tr(
                      lang,
                      'No active receivable (Lena) parties match the current Takada Fardi filter.',
                      'वर्तमान तकादा फर्दी फ़िल्टर में कोई सक्रिय बकाया (लेना) पार्टी नहीं मिली।'
                    )}
                  </td>
                </tr>
              ) : (
                filteredParties.map((row) => {
                  const isExpanded = Boolean(expandedPartyIds[row.party.id]);
                  const partyDisplay = lang === 'hi' ? row.party.nameHi || row.party.name : row.party.name;
                  return (
                    <React.Fragment key={row.party.id}>
                      <tr className="h-[38px] hover:bg-amber-50/30">
                        <td className="px-1 text-center border-r border-slate-200">
                          <button
                            type="button"
                            onClick={() => toggleExpand(row.party.id)}
                            aria-expanded={isExpanded}
                            aria-label={tr(
                              lang,
                              `Expand FIFO bills for ${row.party.name}`,
                              `${partyDisplay} के बिल विवरण खोलें`
                            )}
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
                          <div className="font-semibold text-slate-900">{partyDisplay}</div>
                          <div className="text-[10.5px] text-slate-500">
                            <span className="font-medium text-slate-700">{row.areaOrRoute}</span>
                            {row.party.phone ? ` · ${row.party.phone}` : ''} ·{' '}
                            {lang === 'hi'
                              ? `${row.bills.length} बाकी बिल`
                              : `${row.bills.length} pending bill${row.bills.length === 1 ? '' : 's'}`}
                          </div>
                        </td>
                        <td className="px-2 text-right font-mono tabular-nums text-slate-600 border-r border-slate-200">
                          {row.creditDays}
                          {tr(lang, 'd', ' दिन')} · {row.effectiveMonthlyRate}
                          {tr(lang, '%/mo', '%/माह')}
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
                              {row.maxOverdueDays}
                              {tr(lang, 'd', ' दिन')}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">
                              {lang === 'hi'
                                ? `${row.creditDays} दिन के भीतर`
                                : `Within ${row.creditDays}d`}
                            </span>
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
                            aria-label={tr(
                              lang,
                              `WhatsApp Takada reminder for ${row.party.name}`,
                              `${partyDisplay} को व्हाट्सएप तकादा भेजें`
                            )}
                            className="h-[26px] inline-flex items-center gap-1 px-2 bg-[#047857] text-white rounded font-semibold hover:bg-emerald-800"
                          >
                            <MessageCircle className="w-3 h-3" />
                            {tr(lang, 'WhatsApp', 'व्हाट्सएप')}
                          </a>

                          {canPostByaj ? (
                            <button
                              type="button"
                              disabled={row.calculatedByaj <= 0 || postingPartyId === row.party.id}
                              onClick={() => void handlePostByaj(row)}
                              className="h-[26px] inline-flex items-center gap-1 px-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white rounded font-semibold"
                            >
                              <PlusCircle className="w-3 h-3" />
                              {tr(lang, '+ Post Byaj', '+ ब्याज दर्ज करें')}
                            </button>
                          ) : (
                            <span
                              title={tr(
                                lang,
                                'Only Shop Owner or Accountant can post Byaj debit vouchers',
                                'केवल दुकान मालिक या मुनीम ही ब्याज नामे वाउचर दर्ज कर सकते हैं'
                              )}
                              className="h-[26px] inline-flex items-center gap-1 px-2 bg-slate-100 border border-slate-200 text-slate-500 rounded text-[10.5px] font-medium"
                            >
                              <Lock className="w-3 h-3" />
                              {tr(lang, 'Owner/Accountant', 'मालिक/मुनीम')}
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
                                  {tr(
                                    lang,
                                    `Bill-by-Bill FIFO Aging Breakdown — ${row.party.name} (${row.areaOrRoute})`,
                                    `बिल-वार क्रमबद्ध अवधि विवरण — ${partyDisplay} (${row.areaOrRoute})`
                                  )}
                                </span>
                                <span className="font-mono text-slate-500">
                                  {tr(lang, 'Last Jama Receipt:', 'अंतिम जमा प्राप्ति:')}{' '}
                                  {row.lastReceiptDate
                                    ? formatDisplayDate(row.lastReceiptDate)
                                    : tr(lang, 'None', 'कोई नहीं')}
                                </span>
                              </div>
                              <table className="w-full text-left border-collapse text-[11px] font-mono">
                                <thead>
                                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 h-[28px]">
                                    <th className="px-2.5 font-sans">{tr(lang, 'Type', 'प्रकार')}</th>
                                    <th className="px-2">{tr(lang, 'Voucher #', 'वाउचर क्र.')}</th>
                                    <th className="px-2">{tr(lang, 'Bill Date', 'बिल तिथि')}</th>
                                    <th className="px-2">{tr(lang, 'Due Date', 'देय तिथि')}</th>
                                    <th className="px-2 text-right">{tr(lang, 'Original ₹', 'मूल राशि ₹')}</th>
                                    <th className="px-2 text-right">{tr(lang, 'Settled', 'चुकता')}</th>
                                    <th className="px-2 text-right">{tr(lang, 'Pending ₹', 'बाकी ₹')}</th>
                                    <th className="px-2 text-right">{tr(lang, 'Overdue', 'अतिदेय')}</th>
                                    <th className="px-2 text-right">{tr(lang, 'Byaj Days', 'ब्याज दिन')}</th>
                                    <th className="px-2.5 text-right">{tr(lang, 'Bill Byaj ₹', 'बिल ब्याज ₹')}</th>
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
                                          {billKindLabel(bill.kind)}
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
                                          <span className="text-[#B91C1C] font-bold">
                                            {bill.overdueDays}
                                            {tr(lang, 'd', ' दिन')}
                                          </span>
                                        ) : (
                                          <span className="text-slate-400">
                                            0{tr(lang, 'd', ' दिन')}
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-2 text-right tabular-nums text-slate-600">
                                        {bill.chargeableDays}
                                        {tr(lang, 'd', ' दिन')}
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
          aria-label={tr(lang, 'Print Takada Fardi Collection Sheet', 'तकादा फर्दी वसूली पत्रक प्रिंट करें')}
        >
          <div className="bg-white border border-[#CBD5E1] rounded max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="no-print bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs">
              <span className="font-bold">
                {tr(lang, 'Takada Fardi Collection Sheet', 'तकादा फर्दी वसूली पत्रक')} (
                {filteredParties.length} {tr(lang, 'Parties', 'पार्टियाँ')} ·{' '}
                {tr(lang, 'Route:', 'मार्ग:')}{' '}
                {routeFilter === 'ALL' ? tr(lang, 'All Routes', 'सभी मार्ग') : routeFilter})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-[28px] inline-flex items-center gap-1 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {tr(lang, 'Print Sheet', 'पत्रक प्रिंट करें')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintSheet(false)}
                  aria-label={tr(lang, 'Close Takada Fardi print preview', 'तकादा फर्दी प्रिंट पूर्वावलोकन बंद करें')}
                  className="p-1 text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto bg-white text-slate-900 text-xs space-y-3">
              <div className="flex items-start justify-between border-b-2 border-slate-900 pb-2">
                <div>
                  <h2 className="text-base font-bold uppercase tracking-tight">{firmDisplay}</h2>
                  <p className="text-[11px] text-slate-600">
                    {tr(
                      lang,
                      'TAKADA FARDI — FIELD COLLECTION & BYAJ SHEET',
                      'तकादा फर्दी — वसूली एवं ब्याज सूची'
                    )}
                  </p>
                </div>
                <div className="text-right font-mono text-[11px]">
                  <div>
                    {tr(lang, 'Date:', 'तिथि:')} {formatDisplayDate(asOfDate)}
                  </div>
                  <div>
                    {tr(lang, 'Route:', 'मार्ग:')}{' '}
                    {routeFilter === 'ALL' ? tr(lang, 'All Routes', 'सभी मार्ग') : routeFilter}
                  </div>
                </div>
              </div>

              <table className="w-full text-left border-collapse border border-slate-400 text-[11px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-400 h-[30px] font-bold">
                    <th className="px-2 border-r border-slate-300 w-[30px]">#</th>
                    <th className="px-2 border-r border-slate-300">
                      {tr(lang, 'Party Name & Phone', 'पार्टी का नाम व फ़ोन')}
                    </th>
                    <th className="px-2 border-r border-slate-300">
                      {tr(lang, 'Route / Area', 'मार्ग / क्षेत्र')}
                    </th>
                    <th className="px-2 text-right border-r border-slate-300">
                      {tr(lang, 'Due (Lena)', 'बाकी (लेना)')}
                    </th>
                    <th className="px-2 text-right border-r border-slate-300">
                      {tr(lang, 'Overdue', 'अतिदेय')}
                    </th>
                    <th className="px-2 text-right border-r border-slate-300">
                      {tr(lang, 'Byaj ₹', 'ब्याज ₹')}
                    </th>
                    <th className="px-2 text-right border-r border-slate-300 w-[115px]">
                      {tr(lang, 'Collected ₹', 'वसूली ₹')}
                    </th>
                    <th className="px-2 w-[110px]">
                      {tr(lang, 'Mode / Sign', 'माध्यम / हस्ताक्षर')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {filteredParties.map((row, idx) => (
                    <tr key={row.party.id} className="h-[34px]">
                      <td className="px-2 font-mono border-r border-slate-300">{idx + 1}</td>
                      <td className="px-2 border-r border-slate-300">
                        <div className="font-semibold">
                          {lang === 'hi' ? row.party.nameHi || row.party.name : row.party.name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">{row.party.phone || '—'}</div>
                      </td>
                      <td className="px-2 border-r border-slate-300">{row.areaOrRoute}</td>
                      <td className="px-2 text-right font-mono font-bold tabular-nums border-r border-slate-300">
                        {formatINR(row.totalReceivable, false)}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-300">
                        {row.maxOverdueDays > 0
                          ? `${row.maxOverdueDays}${tr(lang, 'd', ' दिन')}`
                          : `0${tr(lang, 'd', ' दिन')}`}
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
                      {tr(lang, 'TOTAL', 'कुल योग')} ({filteredParties.length}{' '}
                      {tr(lang, 'Parties', 'पार्टियाँ')})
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
