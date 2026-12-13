import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  CheckCircle2,
  GitMerge,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AccountingNotation,
  CompanySettings,
  DealerType,
  InventoryItem,
  Invoice,
  JournalEntry,
  Language,
  Party,
  PartyRole,
  PartySpecialRate,
  RokadEntry,
  ShopRole,
  UserRoleProfile,
} from '../types/models';
import {
  computeFardiAging,
  computePartyLedger,
  type FardiPartySummary,
} from '../engine/accounting';
import {
  simulatePartyInterest,
  validateAndLookupGstin,
  type SandboxLedgerLine,
} from '../engine/erpEngines';
import {
  generateId,
  mergeDuplicateParties,
  saveParty,
  saveRokadEntry,
} from '../db/database';
import {
  formatDisplayDate,
  formatINR,
  INDIAN_STATES,
  todayISO,
  tr,
  translateFirmName,
} from '../i18n/translations';
import { PurjaPrintModal } from './PurjaPrintModal';
import { TakadaByajTab } from './TakadaByajTab';
import { buildTakadaFardiWhatsAppSummary } from '../engine/ezyParity';
import { buildUpiPaymentUri, buildWhatsAppShareUrl } from '../utils/keyboardNav';

interface PartiesFardiViewProps {
  lang: Language;
  notation: AccountingNotation;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  shopRole?: ShopRole;
  actorEmail?: string;
  deviceVoucherPrefix?: string;
  parties: Party[];
  items?: InventoryItem[];
  invoices: Invoice[];
  rokadEntries: RokadEntry[];
  journals: JournalEntry[];
}

export const PartiesFardiView: React.FC<PartiesFardiViewProps> = ({
  lang,
  notation,
  settings,
  activeUser,
  shopRole = 'OWNER',
  actorEmail,
  deviceVoucherPrefix = 'OWN-',
  parties,
  items = [],
  invoices,
  rokadEntries,
  journals,
}) => {
  const [tab, setTab] = useState<'takada_byaj' | 'takada' | 'directory' | 'interest_sandbox' | 'alerts'>('takada_byaj');
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [areaFilter, setAreaFilter] = useState('ALL');
  const [selectedLedgerParty, setSelectedLedgerParty] = useState<Party | null>(null);
  const [purjaRows, setPurjaRows] = useState<FardiPartySummary[] | null>(null);
  const [showAddParty, setShowAddParty] = useState(false);
  const [editingPartyId, setEditingPartyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');

  // Merge duplicate parties state
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');

  // Add/Edit Party form state
  const [name, setName] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [alias, setAlias] = useState('');
  const [role, setRole] = useState<PartyRole>('customer');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [dealerType, setDealerType] = useState<DealerType>('Regular');
  const [stateCode, setStateCode] = useState(settings.stateCode || '08');
  const [city, setCity] = useState('Jaipur');
  const [area, setArea] = useState('');
  const [areaOrRoute, setAreaOrRoute] = useState('');
  const [accountHead, setAccountHead] = useState('Sundry Debtors');
  const [creditLimitAmount, setCreditLimitAmount] = useState('50000');
  const [creditLimitDays, setCreditLimitDays] = useState('15');
  const [monthlyInterestRate, setMonthlyInterestRate] = useState('1.5');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [defaultDiscountExpr, setDefaultDiscountExpr] = useState('');
  const [specialRates, setSpecialRates] = useState<PartySpecialRate[]>([]);
  const [srItemId, setSrItemId] = useState('');
  const [srRate, setSrRate] = useState('');
  const [srDisc, setSrDisc] = useState('');
  const [gstinLookupMsg, setGstinLookupMsg] = useState('');

  // Interest Calculator & Non-Destructive Sandbox Simulator state
  const [simPartyId, setSimPartyId] = useState<string>(parties[1]?.id ?? parties[0]?.id ?? '');
  const [simMethod, setSimMethod] = useState<'mahajani' | 'simple'>('mahajani');
  const [simRate, setSimRate] = useState<string>('1.5');
  const [simGraceDays, setSimGraceDays] = useState<string>('15');
  const [simAsOfDate, setSimAsOfDate] = useState<string>(todayISO());
  const [sandboxLines, setSandboxLines] = useState<SandboxLedgerLine[] | null>(null);
  const [newSimDate, setNewSimDate] = useState(todayISO());
  const [newSimDesc, setNewSimDesc] = useState('');
  const [newSimNaam, setNewSimNaam] = useState('0');
  const [newSimJama, setNewSimJama] = useState('15000');

  const firmDisplay = translateFirmName(lang, settings.firmName, settings.firmNameHi);

  // SMS / Email / Festival Alerts template state
  const [alertTemplateType, setAlertTemplateType] = useState<
    'takada' | 'receipt' | 'offer' | 'festival'
  >('takada');
  const [customAlertText, setCustomAlertText] = useState(
    lang === 'hi'
      ? `${firmDisplay} की ओर से नमस्कार! यदि आपको किसी माल या खाता विवरण की आवश्यकता हो तो कृपया बताएं।`
      : `Greetings from ${settings.firmName}! Please let us know if you need any stock or account statement.`
  );

  const fardiRows = useMemo(
    () => computeFardiAging(todayISO(), parties, invoices, rokadEntries, journals),
    [parties, invoices, rokadEntries, journals]
  );

  const cities = useMemo(
    () => Array.from(new Set(fardiRows.map((r) => r.party.city || 'Jaipur'))).sort(),
    [fardiRows]
  );
  const areas = useMemo(
    () => Array.from(new Set(fardiRows.map((r) => r.party.area || 'Main Market'))).sort(),
    [fardiRows]
  );

  const filteredFardi = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fardiRows.filter((row) => {
      if (tab === 'takada' && row.netPending <= 0) return false;
      if (cityFilter !== 'ALL' && (row.party.city || 'Jaipur') !== cityFilter) return false;
      if (areaFilter !== 'ALL' && (row.party.area || 'Main Market') !== areaFilter) return false;
      if (!q) return true;
      return (
        row.party.name.toLowerCase().includes(q) ||
        row.party.nameHi.toLowerCase().includes(q) ||
        row.party.alias.toLowerCase().includes(q) ||
        row.party.phone.includes(q) ||
        (row.party.city ?? '').toLowerCase().includes(q) ||
        (row.party.area ?? '').toLowerCase().includes(q)
      );
    });
  }, [fardiRows, search, tab, cityFilter, areaFilter]);

  const totals = useMemo(() => {
    let lena = 0, dena = 0, b0 = 0, b31 = 0, b60 = 0;
    for (const r of fardiRows) {
      if (r.netPending > 0) {
        lena += r.netPending;
        b0 += r.bucket0to30;
        b31 += r.bucket31to60;
        b60 += r.bucket60Plus;
      } else if (r.netPending < 0) {
        dena += Math.abs(r.netPending);
      }
    }
    return { lena, dena, b0, b31, b60 };
  }, [fardiRows]);

  const ledgerData = useMemo(
    () => (selectedLedgerParty ? computePartyLedger(selectedLedgerParty, journals) : null),
    [selectedLedgerParty, journals]
  );

  const activeSimParty = parties.find((p) => p.id === simPartyId) ?? parties[1] ?? parties[0];
  const realLedgerForSim: SandboxLedgerLine[] = useMemo(() => {
    if (!activeSimParty) return [];
    const ldg = computePartyLedger(activeSimParty, journals);
    return ldg.rows.map((r, idx) => ({
      id: `real_${idx}`,
      date: r.date,
      description: r.description,
      naamAmount: r.naamAmount,
      jamaAmount: r.jamaAmount,
    }));
  }, [activeSimParty, journals]);

  const workingSandboxLines = sandboxLines ?? realLedgerForSim;

  const interestResult = useMemo(
    () =>
      simulatePartyInterest(
        workingSandboxLines,
        simAsOfDate,
        simMethod,
        Number(simRate) || 0,
        Number(simGraceDays) || 0
      ),
    [workingSandboxLines, simAsOfDate, simMethod, simRate, simGraceDays]
  );

  function translateDealerType(dt?: DealerType): string {
    const val = dt || 'Regular';
    if (lang !== 'hi') return val;
    if (val === 'Regular') return 'नियमित';
    if (val === 'Composition') return 'कम्पोज़िशन';
    if (val === 'Unregistered') return 'अपंजीकृत';
    return val;
  }

  /** One-Click "Clear Party Account after Receiving Payment" Settlement */
  async function handleClearPartyAccount(party: Party, pendingAmount: number) {
    if (pendingAmount <= 0) return;
    const pName = lang === 'hi' ? party.nameHi || party.name : party.name;
    try {
      await saveRokadEntry({
        id: generateId('rkd'),
        voucherNo: `SET-${Date.now().toString().slice(-3)}`,
        date: todayISO(),
        side: 'jama',
        partyId: party.id,
        partyName: party.name,
        partyNameHi: party.nameHi,
        cashAmount: pendingAmount,
        discountAmount: 0,
        interestOrExpenseAmount: 0,
        interestExpenseLabel: '',
        paymentChannel: 'cash',
        narration: tr(
          lang,
          'Full & Final Takada Account Settlement (Cleared)',
          'पूर्ण एवं अंतिम तकादा खाता चुकता'
        ),
        updated_at: Date.now(),
      });
      setFeedback(
        tr(
          lang,
          `Settled ${party.name} account (${formatINR(pendingAmount)} posted to Rokad Jama).`,
          `${pName} का खाता चुकता किया गया (${formatINR(pendingAmount)} रोकड़ जमा में दर्ज)।`
        )
      );
    } catch (err) {
      setFeedback(
        err instanceof Error
          ? err.message
          : tr(lang, 'Unable to clear account.', 'खाता चुकता करने में समस्या आई।')
      );
    }
  }

  function handleGstinAutoFetch() {
    const res = validateAndLookupGstin(gstin);
    if (!res.valid) {
      setGstinLookupMsg(
        res.error
          ? tr(lang, res.error, 'अमान्य जीएसटी नंबर प्रारूप')
          : tr(lang, 'Invalid GSTIN', 'अमान्य जीएसटी नंबर')
      );
      return;
    }
    setStateCode(res.stateCode);
    setDealerType(res.dealerType);
    if (res.suggestedLegalName && !name.trim()) setName(res.suggestedLegalName);
    if (res.suggestedCity) setCity(res.suggestedCity);
    const stObj = INDIAN_STATES.find((s) => s.code === res.stateCode);
    const stLabel = lang === 'hi' ? stObj?.nameHi || res.stateName : res.stateName;
    setGstinLookupMsg(
      res.checksumOk
        ? tr(
            lang,
            `Verified GSTIN · ${res.stateName} (${res.stateCode}) · PAN ${res.pan} · ${res.dealerType}`,
            `सत्यापित जीएसटी नंबर · ${stLabel} (${res.stateCode}) · पैन ${res.pan} · ${translateDealerType(res.dealerType)}`
          )
        : tr(
            lang,
            `Format OK (${res.stateName}) · ${res.error}`,
            `प्रारूप सही है (${stLabel}) · जांच अंक चेतावनी`
          )
    );
  }

  function openEditParty(p: Party) {
    setEditingPartyId(p.id);
    setName(p.name);
    setNameHi(p.nameHi);
    setAlias(p.alias);
    setRole(p.role);
    setPhone(p.phone);
    setEmail(p.email ?? '');
    setGstin(p.gstin);
    setDealerType(p.dealerType ?? 'Regular');
    setStateCode(p.stateCode);
    setCity(p.city ?? 'Jaipur');
    setArea(p.area ?? '');
    setAreaOrRoute(p.areaOrRoute ?? p.area ?? '');
    setAccountHead(p.accountHead ?? 'Sundry Debtors');
    setCreditLimitAmount(String(p.creditLimitAmount));
    setCreditLimitDays(String(p.creditDays ?? p.creditLimitDays ?? 15));
    setMonthlyInterestRate(String(p.monthlyInterestRate ?? 1.5));
    setOpeningBalance(String(p.openingBalance));
    setDefaultDiscountExpr(p.defaultDiscountExpr ?? '');
    setSpecialRates(p.specialRates ? [...p.specialRates] : []);
    setSrItemId(items.find((i) => !i.is_deleted)?.id ?? '');
    setSrRate('');
    setSrDisc('');
    setGstinLookupMsg('');
    setShowAddParty(true);
  }

  async function handleSaveParty(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const st = INDIAN_STATES.find((s) => s.code === stateCode);
    const resolvedRoute = areaOrRoute.trim() || area.trim() || 'Main Market';
    const resolvedCreditDays = Math.max(0, Number(creditLimitDays) || 15);
    const resolvedRate = Math.max(0, Number(monthlyInterestRate) || 1.5);
    await saveParty({
      id: editingPartyId ?? generateId('pty'),
      name: name.trim(),
      nameHi: nameHi.trim() || name.trim(),
      alias: alias.trim(),
      role,
      phone: phone.trim(),
      whatsapp: phone.trim().length === 10 ? `91${phone.trim()}` : phone.trim(),
      email: email.trim(),
      gstin: gstin.trim().toUpperCase(),
      dealerType,
      stateCode,
      stateName: st?.name ?? 'Rajasthan',
      city: city.trim() || 'Jaipur',
      area: resolvedRoute,
      areaOrRoute: resolvedRoute,
      accountHead: accountHead.trim() || 'Sundry Debtors',
      address: `${resolvedRoute ? resolvedRoute + ', ' : ''}${city.trim()}`,
      creditLimitAmount: Number(creditLimitAmount) || 0,
      creditLimitDays: resolvedCreditDays,
      creditDays: resolvedCreditDays,
      monthlyInterestRate: resolvedRate,
      openingBalance: Number(openingBalance) || 0,
      defaultDiscountExpr: defaultDiscountExpr.trim(),
      specialRates: specialRates.length > 0 ? specialRates : undefined,
      updated_at: Date.now(),
    });
    setShowAddParty(false);
    setEditingPartyId(null);
    setFeedback(
      tr(
        lang,
        `Party "${name.trim()}" saved.`,
        `पार्टी "${nameHi.trim() || name.trim()}" सहेजी गई।`
      )
    );
  }

  function buildReminderMessage(party: Party, pendingAmt: number): string {
    const pName = lang === 'hi' ? party.nameHi || party.name : party.name;
    if (alertTemplateType === 'festival' || alertTemplateType === 'offer') {
      return lang === 'hi'
        ? `नमस्ते ${pName} जी, ${customAlertText}`
        : `Namaste ${party.name} ji, ${customAlertText}`;
    }
    if (alertTemplateType === 'receipt') {
      return lang === 'hi'
        ? `नमस्ते ${pName} जी, ${firmDisplay} में आपके हाल के भुगतान के लिए धन्यवाद। वर्तमान शेष राशि: ${formatINR(pendingAmt)}।`
        : `Namaste ${party.name}, thank you for your recent payment to ${settings.firmName}. Current balance: ${formatINR(pendingAmt)}.`;
    }
    const upi = settings.upiId
      ? buildUpiPaymentUri({
          upiId: settings.upiId,
          payeeName: settings.upiPayeeName || firmDisplay,
          amount: pendingAmt,
          note: `${tr(lang, 'Takada', 'तकादा')} ${pName}`,
        })
      : '';
    return lang === 'hi'
      ? `नमस्ते ${pName} जी, ${firmDisplay} में आपका बकाया तकादा ${formatINR(pendingAmt)} है।${upi ? ` यूपीआई से भुगतान करें: ${upi}` : ' कृपया यूपीआई या नकद द्वारा भुगतान करें।'}`
      : `Namaste ${party.name}, your Takada pending balance with ${settings.firmName} is ${formatINR(pendingAmt)}.${upi ? ` Pay via UPI: ${upi}` : ' Please pay via UPI or cash.'}`;
  }

  return (
    <div className="space-y-2.5">
      {/* Compact KPI Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {notation === 'mahajani'
              ? tr(lang, 'Total Lena (Receivable)', 'कुल लेना (बाकी आवक)')
              : tr(lang, 'Total Receivables (Dr)', 'कुल प्राप्य राशि (नामे)')}
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-[#047857]">
            {formatINR(totals.lena)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {notation === 'mahajani'
              ? tr(lang, 'Total Dena (Payable)', 'कुल देना (बाकी जावक)')
              : tr(lang, 'Total Payables (Cr)', 'कुल देय राशि (जमा)')}
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-[#B91C1C]">
            {formatINR(totals.dena)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, '0–30 Days Pending', '0–30 दिन बाकी')}
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {formatINR(totals.b0)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, '31–60 Days Pending', '31–60 दिन बाकी')}
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-amber-700">
            {formatINR(totals.b31)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {tr(lang, '60+ Days Overdue', '60+ दिन अतिदेय')}
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-[#B91C1C]">
            {formatINR(totals.b60)}
          </div>
        </div>
      </div>

      {/* Navigation & Filter Bar */}
      <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap border border-[#CBD5E1] rounded overflow-hidden bg-slate-100" role="tablist">
            {(
              [
                ['takada_byaj', tr(lang, 'Takada Fardi & Byaj', 'तकादा फर्दी व ब्याज')],
                [
                  'takada',
                  notation === 'mahajani'
                    ? tr(lang, 'Aging Summary', 'अवधि सारांश')
                    : tr(lang, 'Outstanding', 'बकाया सूची'),
                ],
                ['directory', tr(lang, 'Party Master', 'पार्टी सूची')],
                ['interest_sandbox', tr(lang, 'Interest Sandbox', 'ब्याज गणना परीक्षण')],
                ['alerts', tr(lang, 'SMS / Email Alerts', 'संदेश व सूचनाएँ')],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`h-[30px] px-2.5 text-xs font-semibold border-r last:border-r-0 border-[#CBD5E1] whitespace-nowrap ${
                  tab === k ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {(tab === 'takada' || tab === 'directory') && (
            <>
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr(lang, 'Name, alias, city...', 'नाम, उपनाम, शहर...')}
                  className="w-full h-[30px] pl-8 pr-2 text-xs bg-white border border-[#CBD5E1] rounded"
                />
              </div>
              <select
                aria-label={tr(lang, 'Filter by City', 'शहर के अनुसार छानें')}
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              >
                <option value="ALL">{tr(lang, 'All Cities', 'सभी शहर')}</option>
                {cities.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                aria-label={tr(lang, 'Filter by Area', 'क्षेत्र के अनुसार छानें')}
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              >
                <option value="ALL">{tr(lang, 'All Areas', 'सभी क्षेत्र')}</option>
                {areas.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={buildWhatsAppShareUrl(
              '',
              buildTakadaFardiWhatsAppSummary(firmDisplay, filteredFardi, todayISO(), lang)
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-white bg-[#047857] rounded hover:bg-emerald-800 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            {tr(lang, 'Share Fardi / WhatsApp', 'व्हाट्सएप फर्दी भेजें')}
          </a>
          <button
            type="button"
            onClick={() => {
              const list = filteredFardi.filter((r) => r.netPending > 0);
              setPurjaRows(list);
            }}
            className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            {tr(lang, 'Purja-by-Purja Slips', 'पुर्जा पर्चियाँ')}
          </button>
          <button
            type="button"
            onClick={() => {
              setMergeSourceId(parties[1]?.id ?? '');
              setMergeTargetId(parties[2]?.id ?? '');
              setShowMergeModal(true);
            }}
            className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50"
          >
            <GitMerge className="w-3.5 h-3.5" />
            {tr(lang, 'Merge Parties', 'खाते मिलाएँ')}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingPartyId(null);
              setName('');
              setNameHi('');
              setAlias('');
              setPhone('');
              setGstin('');
              setArea('');
              setAreaOrRoute('');
              setCreditLimitDays('15');
              setMonthlyInterestRate('1.5');
              setOpeningBalance('0');
              setSpecialRates([]);
              setSrItemId(items.find((i) => !i.is_deleted)?.id ?? '');
              setSrRate('');
              setSrDisc('');
              setGstinLookupMsg('');
              setShowAddParty(true);
            }}
            className="h-[30px] inline-flex items-center gap-1 px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {tr(lang, 'New Party', 'नया खाता')}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="bg-[#ECFDF5] border border-emerald-200 text-[#047857] px-3 py-1.5 rounded text-xs font-medium">
          {feedback}
        </div>
      )}

      {/* TAB 0: TAKADA FARDI & BYAJ (FIFO OVERDUE & INTEREST ENGINE) */}
      {tab === 'takada_byaj' && (
        <TakadaByajTab
          lang={lang}
          settings={settings}
          shopRole={shopRole}
          actorEmail={actorEmail}
          deviceVoucherPrefix={deviceVoucherPrefix}
          parties={parties}
          invoices={invoices}
          rokadEntries={rokadEntries}
        />
      )}

      {/* TAB 1 & 2: TAKADA / FARDI & PARTY MASTER */}
      {(tab === 'takada' || tab === 'directory') && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs min-w-[980px]">
              <thead>
                <tr className="bg-[#0F172A] text-slate-100 h-[34px] text-[11px] font-semibold">
                  <th className="px-3 border-r border-slate-700">
                    {tr(lang, 'Party / Alias / GSTIN', 'पार्टी / उपनाम / जीएसटी नंबर')}
                  </th>
                  <th className="px-2 border-r border-slate-700">
                    {tr(lang, 'City · Area · Dealer', 'शहर · क्षेत्र · प्रकार')}
                  </th>
                  <th className="px-2 text-right border-r border-slate-700">
                    {tr(lang, 'Net Pending', 'शुद्ध बाकी')}
                  </th>
                  <th className="px-2 text-right border-r border-slate-700">
                    {tr(lang, '0–30d', '0–30 दिन')}
                  </th>
                  <th className="px-2 text-right border-r border-slate-700">
                    {tr(lang, '31–60d', '31–60 दिन')}
                  </th>
                  <th className="px-2 text-right border-r border-slate-700">
                    {tr(lang, '60+d', '60+ दिन')}
                  </th>
                  <th className="px-2 text-right border-r border-slate-700">
                    {tr(lang, 'Overdue Days', 'अतिदेय दिन')}
                  </th>
                  <th className="px-2 border-r border-slate-700">
                    {tr(lang, 'Last Paid', 'अंतिम भुगतान')}
                  </th>
                  <th className="px-3 text-right">{tr(lang, 'Actions', 'कार्य')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredFardi.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                      {tr(lang, 'No parties match the current filter.', 'वर्तमान फ़िल्टर में कोई पार्टी नहीं मिली।')}
                    </td>
                  </tr>
                ) : (
                  filteredFardi.map((row) => (
                    <tr key={row.party.id} className="h-[38px] hover:bg-amber-50/30">
                      <td className="px-3 border-r border-slate-200">
                        <div className="font-semibold text-slate-900">
                          {lang === 'hi' ? row.party.nameHi || row.party.name : row.party.name}
                        </div>
                        <div className="text-[10.5px] text-slate-500 font-mono">
                          {row.party.alias ? `${row.party.alias} · ` : ''}
                          {row.party.gstin || tr(lang, 'Unregistered', 'अपंजीकृत')}
                        </div>
                        {row.overCreditLimit && (
                          <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#B91C1C]">
                            <AlertTriangle className="w-3 h-3" />
                            {tr(lang, 'Over limit', 'सीमा से अधिक')} ({formatINR(row.party.creditLimitAmount)})
                          </div>
                        )}
                      </td>
                      <td className="px-2 border-r border-slate-200 text-slate-600">
                        {row.party.city || tr(lang, 'Jaipur', 'जयपुर')} ·{' '}
                        {row.party.area || tr(lang, 'Main Market', 'मुख्य बाज़ार')} ·{' '}
                        <span className="text-slate-500">{translateDealerType(row.party.dealerType)}</span>
                      </td>
                      <td className="px-2 text-right font-mono font-bold tabular-nums border-r border-slate-200">
                        <span className={row.netPending > 0 ? 'text-[#047857]' : row.netPending < 0 ? 'text-[#B91C1C]' : 'text-slate-500'}>
                          {formatINR(Math.abs(row.netPending))}{' '}
                          {row.netPending > 0
                            ? notation === 'mahajani'
                              ? tr(lang, 'Lena', 'लेना')
                              : tr(lang, 'Dr', 'नामे')
                            : row.netPending < 0
                              ? notation === 'mahajani'
                                ? tr(lang, 'Dena', 'देना')
                                : tr(lang, 'Cr', 'जमा')
                              : ''}
                        </span>
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-200">
                        {row.bucket0to30 > 0 ? formatINR(row.bucket0to30, false) : '—'}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums text-amber-700 border-r border-slate-200">
                        {row.bucket31to60 > 0 ? formatINR(row.bucket31to60, false) : '—'}
                      </td>
                      <td className="px-2 text-right font-mono font-semibold tabular-nums text-[#B91C1C] border-r border-slate-200">
                        {row.bucket60Plus > 0 ? formatINR(row.bucket60Plus, false) : '—'}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-200">
                        {row.netPending > 0 ? (
                          row.overdueDays > 0 ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-red-200 font-bold text-[11px]">
                              {row.overdueDays} {tr(lang, 'd overdue', 'दिन अतिदेय')}
                            </span>
                          ) : row.oldestUnpaidDays > 0 ? (
                            <span className="text-slate-600 text-[11px]">
                              {row.oldestUnpaidDays}
                              {tr(lang, 'd', ' दिन')}
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">
                              0{tr(lang, 'd', ' दिन')}
                            </span>
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 font-mono text-[11px] text-slate-600 border-r border-slate-200">
                        {row.lastPaymentDate ? formatDisplayDate(row.lastPaymentDate) : '—'}
                      </td>
                      <td className="px-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedLedgerParty(row.party)}
                          className="h-[26px] inline-flex items-center gap-1 px-2 border border-[#CBD5E1] rounded bg-white hover:bg-slate-50 font-medium"
                        >
                          <BookOpen className="w-3 h-3" />
                          {tr(lang, 'Khata', 'खाता')}
                        </button>
                        {activeUser.canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditParty(row.party)}
                            aria-label={tr(lang, `Edit ${row.party.name}`, `${row.party.nameHi || row.party.name} संपादित करें`)}
                            className="h-[26px] inline-flex items-center px-1.5 border border-[#CBD5E1] rounded bg-white hover:bg-slate-50 text-slate-600"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                        {row.netPending > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => setPurjaRows([row])}
                              className="h-[26px] inline-flex items-center gap-1 px-2 border border-amber-300 bg-amber-50 text-amber-900 rounded font-semibold hover:bg-amber-100"
                            >
                              <Printer className="w-3 h-3" />
                              {tr(lang, 'Purja', 'पुर्जा')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleClearPartyAccount(row.party, row.netPending)}
                              className="h-[26px] inline-flex items-center gap-1 px-2 bg-[#0F172A] text-white rounded font-semibold hover:bg-slate-800"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {tr(lang, 'Clear A/c', 'खाता चुकता')}
                            </button>
                            <a
                              href={buildWhatsAppShareUrl(
                                row.party.whatsapp || row.party.phone || '',
                                buildReminderMessage(row.party, row.netPending)
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={tr(lang, `Send WhatsApp reminder to ${row.party.name}`, `${row.party.nameHi || row.party.name} को व्हाट्सएप भेजें`)}
                              className="h-[26px] inline-flex items-center gap-1 px-2 bg-[#047857] text-white rounded font-semibold hover:bg-emerald-800"
                            >
                              <MessageCircle className="w-3 h-3" />
                              {tr(lang, 'WhatsApp', 'व्हाट्सएप')}
                            </a>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: MAHAJANI & SIMPLE INTEREST + NON-DESTRUCTIVE SANDBOX SIMULATOR */}
      {tab === 'interest_sandbox' && (
        <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-bold text-slate-900">
                {tr(
                  lang,
                  'Mahajani & Simple Interest Calculator + What-If Ledger Sandbox',
                  'महाजनी व साधारण ब्याज कैलकुलेटर + अनुमानित खाता परीक्षण'
                )}
              </span>
              <span className="text-[11px] text-slate-500">
                {tr(
                  lang,
                  '(Edits here NEVER alter real accounting ledgers)',
                  '(यहाँ किए गए बदलाव वास्तविक बही-खातों को नहीं बदलते)'
                )}
              </span>
            </div>
            {sandboxLines && (
              <button
                type="button"
                onClick={() => setSandboxLines(null)}
                className="h-[28px] px-2.5 text-xs font-medium text-[#B91C1C] border border-red-200 rounded bg-[#FEF2F2]"
              >
                {tr(lang, 'Reset Sandbox to Real Ledger', 'वास्तविक खाते पर वापस जाएँ')}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end text-xs">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Select Party', 'पार्टी चुनें')}
              </label>
              <select
                value={simPartyId}
                onChange={(e) => {
                  setSimPartyId(e.target.value);
                  setSandboxLines(null);
                }}
                className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white"
              >
                {parties.filter((p) => !p.is_deleted && p.role !== 'expense_ledger').map((p) => (
                  <option key={p.id} value={p.id}>
                    {lang === 'hi' ? p.nameHi || p.name : p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Interest Method', 'ब्याज पद्धति')}
              </label>
              <select
                value={simMethod}
                onChange={(e) => {
                  const m = e.target.value as 'mahajani' | 'simple';
                  setSimMethod(m);
                  setSimRate(m === 'mahajani' ? '1.5' : '18');
                }}
                className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white"
              >
                <option value="mahajani">{tr(lang, 'Mahajani (% / Month)', 'महाजनी (% / माह)')}</option>
                <option value="simple">{tr(lang, 'Simple (% / Annum)', 'साधारण (% / वर्ष)')}</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Rate', 'दर')} (
                {simMethod === 'mahajani' ? tr(lang, '%/Mo', '%/माह') : tr(lang, '%/Yr', '%/वर्ष')})
              </label>
              <input
                type="number"
                step="0.1"
                value={simRate}
                onChange={(e) => setSimRate(e.target.value)}
                className="w-full h-[34px] px-2 font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Grace Days', 'छूट के दिन')}
              </label>
              <input
                type="number"
                value={simGraceDays}
                onChange={(e) => setSimGraceDays(e.target.value)}
                className="w-full h-[34px] px-2 font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Calculate Up To', 'इस तिथि तक गणना')}
              </label>
              <input
                type="date"
                value={simAsOfDate}
                onChange={(e) => setSimAsOfDate(e.target.value)}
                className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
              />
            </div>
          </div>

          {/* Sandbox Result Summary */}
          <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-[#CBD5E1] rounded p-2.5 text-xs font-mono">
            <div>
              <span className="font-sans text-slate-500">
                {tr(lang, 'Principal Balance:', 'मूलधन शेष:')}{' '}
              </span>
              <strong className="text-slate-900">{formatINR(interestResult.principalBalance)}</strong>
            </div>
            <div>
              <span className="font-sans text-slate-500">
                {tr(lang, 'Computed Interest', 'गणित ब्याज')} ({interestResult.annualRatePercent}%{' '}
                {tr(lang, 'p.a.', 'वार्षिक')}):{' '}
              </span>
              <strong className="text-amber-700">{formatINR(interestResult.totalInterest)}</strong>
            </div>
            <div className="text-right">
              <span className="font-sans text-slate-500">
                {tr(lang, 'Net With Interest:', 'ब्याज सहित कुल:')}{' '}
              </span>
              <strong className="text-[#047857] text-sm">{formatINR(interestResult.netWithInterest)}</strong>
            </div>
          </div>

          {/* Add Temporary What-If Sandbox Entry */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-amber-50/50 border border-amber-200 rounded p-2 text-xs">
            <input type="date" value={newSimDate} onChange={(e) => setNewSimDate(e.target.value)} className="md:col-span-2 h-[32px] px-2 font-mono bg-white border border-[#CBD5E1] rounded" />
            <input
              value={newSimDesc}
              onChange={(e) => setNewSimDesc(e.target.value)}
              placeholder={tr(lang, 'Hypothetical voucher (e.g. Part Payment)...', 'अनुमानित प्रविष्टि (जैसे आंशिक भुगतान)...')}
              className="md:col-span-4 h-[32px] px-2 bg-white border border-[#CBD5E1] rounded"
            />
            <input
              type="number"
              value={newSimNaam}
              onChange={(e) => setNewSimNaam(e.target.value)}
              placeholder={tr(lang, 'Naam ₹', 'नाम ₹')}
              className="md:col-span-2 h-[32px] px-2 font-mono text-right bg-white border border-[#CBD5E1] rounded"
            />
            <input
              type="number"
              value={newSimJama}
              onChange={(e) => setNewSimJama(e.target.value)}
              placeholder={tr(lang, 'Jama ₹', 'जमा ₹')}
              className="md:col-span-2 h-[32px] px-2 font-mono text-right bg-white border border-[#CBD5E1] rounded"
            />
            <button
              type="button"
              onClick={() => {
                const desc = newSimDesc.trim() || tr(lang, 'Hypothetical Part Payment', 'अनुमानित आंशिक भुगतान');
                setSandboxLines([
                  ...workingSandboxLines,
                  {
                    id: `sim_${Date.now()}`,
                    date: newSimDate,
                    description: `${tr(lang, '[WHAT-IF]', '[अनुमानित]')} ${desc}`,
                    naamAmount: Number(newSimNaam) || 0,
                    jamaAmount: Number(newSimJama) || 0,
                  },
                ]);
              }}
              className="md:col-span-2 h-[32px] bg-[#0F172A] text-white font-semibold rounded hover:bg-slate-800"
            >
              {tr(lang, '+ Add What-If', '+ अनुमानित जोड़ें')}
            </button>
          </div>

          <table className="w-full text-left border-collapse text-xs border border-[#CBD5E1]">
            <thead>
              <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[30px] text-slate-700 font-semibold">
                <th className="px-2">{tr(lang, 'Date', 'तिथि')}</th>
                <th className="px-2">{tr(lang, 'Particulars', 'विवरण')}</th>
                <th className="px-2 text-right">{tr(lang, 'Running Bal', 'चलता शेष')}</th>
                <th className="px-2 text-right">{tr(lang, 'Days', 'दिन')}</th>
                <th className="px-2 text-right">{tr(lang, 'Interest (₹)', 'ब्याज (₹)')}</th>
                <th className="px-2 text-center w-[48px]">{tr(lang, 'Sim', 'हटाएँ')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-mono">
              {interestResult.lineBreakdown.map((ln, idx) => (
                <tr key={`${ln.date}-${idx}`} className="h-[34px]">
                  <td className="px-2">{formatDisplayDate(ln.date)}</td>
                  <td className="px-2 font-sans text-slate-800">{ln.description}</td>
                  <td className="px-2 text-right tabular-nums">{formatINR(ln.runningBalance)}</td>
                  <td className="px-2 text-right tabular-nums text-slate-600">
                    {ln.chargeableDays}
                    {tr(lang, 'd', ' दिन')}
                  </td>
                  <td className="px-2 text-right font-semibold tabular-nums text-amber-700">
                    {formatINR(ln.interestAmount)}
                  </td>
                  <td className="px-2 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        const next = workingSandboxLines.filter((_, i) => i !== idx);
                        setSandboxLines(next);
                      }}
                      aria-label={tr(lang, `Remove sandbox line ${idx + 1}`, `परीक्षण पंक्ति ${idx + 1} हटाएँ`)}
                      className="text-slate-400 hover:text-[#B91C1C]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 4: AUTOMATED SMS / EMAIL / WHATSAPP ALERTS & FESTIVAL GREETINGS */}
      {tab === 'alerts' && (
        <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <span className="font-bold text-slate-900">
              {tr(
                lang,
                'Automated SMS, Email & WhatsApp Alert Composer (Bills · Receipts · Takada · Offers · Festivals)',
                'स्वचालित एसएमएस, ईमेल व व्हाट्सएप संदेश केंद्र (बिल · रसीद · तकादा · ऑफर · त्योहार)'
              )}
            </span>
            <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden">
              {(
                [
                  ['takada', tr(lang, 'Takada Reminder', 'तकादा रिमाइंडर')],
                  ['receipt', tr(lang, 'Payment Receipt', 'भुगतान रसीद')],
                  ['offer', tr(lang, 'Trade Offer', 'व्यापार ऑफर')],
                  ['festival', tr(lang, 'Festival Greeting', 'त्योहार शुभकामना')],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAlertTemplateType(k)}
                  className={`h-[28px] px-2.5 font-semibold ${
                    alertTemplateType === k ? 'bg-[#0F172A] text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {(alertTemplateType === 'offer' || alertTemplateType === 'festival') && (
            <textarea
              rows={2}
              value={customAlertText}
              onChange={(e) => setCustomAlertText(e.target.value)}
              className="w-full p-2 border border-[#CBD5E1] rounded text-xs"
            />
          )}

          <div className="divide-y divide-slate-200 border border-[#CBD5E1] rounded">
            {fardiRows.filter((r) => r.party.phone || r.party.email).map((r) => {
              const msg = buildReminderMessage(r.party, Math.max(0, r.netPending));
              return (
                <div key={r.party.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900">
                      {lang === 'hi' ? r.party.nameHi || r.party.name : r.party.name} ·{' '}
                      <span className="font-mono text-slate-500">{r.party.phone}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{msg}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={`sms:${r.party.phone}?body=${encodeURIComponent(msg)}`}
                      className="h-[26px] inline-flex items-center px-2 border border-[#CBD5E1] rounded bg-white hover:bg-slate-50 font-medium"
                    >
                      {tr(lang, 'SMS', 'एसएमएस')}
                    </a>
                    {r.party.email && (
                      <a
                        href={`mailto:${r.party.email}?subject=${encodeURIComponent(firmDisplay)}&body=${encodeURIComponent(msg)}`}
                        className="h-[26px] inline-flex items-center gap-1 px-2 border border-[#CBD5E1] rounded bg-white hover:bg-slate-50 font-medium"
                      >
                        <Mail className="w-3 h-3" />
                        {tr(lang, 'Email', 'ईमेल')}
                      </a>
                    )}
                    <a
                      href={`https://wa.me/${(r.party.whatsapp || r.party.phone).replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-[26px] inline-flex items-center gap-1 px-2 bg-[#047857] text-white rounded font-semibold"
                    >
                      <MessageCircle className="w-3 h-3" />
                      {tr(lang, 'WhatsApp', 'व्हाट्सएप')}
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Party Ledger Statement Drawer Modal */}
      {selectedLedgerParty && ledgerData && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs">
              <div>
                <strong>
                  {lang === 'hi' ? selectedLedgerParty.nameHi || selectedLedgerParty.name : selectedLedgerParty.name}
                </strong>{' '}
                · {tr(lang, 'Closing:', 'अंतिम शेष:')}{' '}
                <span className="font-mono font-bold text-amber-400">
                  {formatINR(Math.abs(ledgerData.closingBalance))}{' '}
                  {ledgerData.closingBalance > 0
                    ? tr(lang, 'Lena', 'लेना')
                    : ledgerData.closingBalance < 0
                      ? tr(lang, 'Dena', 'देना')
                      : tr(lang, 'Settled', 'चुकता')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLedgerParty(null)}
                aria-label={tr(lang, 'Close ledger', 'खाता विवरण बंद करें')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[32px] font-semibold text-slate-600">
                    <th className="px-3">{tr(lang, 'Date', 'तिथि')}</th>
                    <th className="px-2">{tr(lang, 'Voucher', 'वाउचर')}</th>
                    <th className="px-2">{tr(lang, 'Particulars', 'विवरण')}</th>
                    <th className="px-2 text-right">
                      {notation === 'mahajani' ? tr(lang, 'Naam', 'नाम') : tr(lang, 'Debit', 'नामे')}
                    </th>
                    <th className="px-2 text-right">
                      {notation === 'mahajani' ? tr(lang, 'Jama', 'जमा') : tr(lang, 'Credit', 'जमा')}
                    </th>
                    <th className="px-3 text-right">{tr(lang, 'Balance', 'शेष')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono">
                  {ledgerData.rows.map((r, i) => (
                    <tr key={`${r.voucherNo}-${i}`} className="h-[34px]">
                      <td className="px-3">{formatDisplayDate(r.date)}</td>
                      <td className="px-2">{r.voucherNo}</td>
                      <td className="px-2 font-sans text-slate-800">{r.description}</td>
                      <td className="px-2 text-right text-[#B91C1C] tabular-nums">
                        {r.naamAmount > 0 ? formatINR(r.naamAmount, false) : '—'}
                      </td>
                      <td className="px-2 text-right text-[#047857] tabular-nums">
                        {r.jamaAmount > 0 ? formatINR(r.jamaAmount, false) : '—'}
                      </td>
                      <td className="px-3 text-right font-bold tabular-nums">
                        {formatINR(Math.abs(r.runningBalance), false)}{' '}
                        {r.runningBalance > 0
                          ? notation === 'mahajani'
                            ? tr(lang, 'L', 'ले')
                            : tr(lang, 'Dr', 'नामे')
                          : r.runningBalance < 0
                            ? notation === 'mahajani'
                              ? tr(lang, 'D', 'दे')
                              : tr(lang, 'Cr', 'जमा')
                            : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Party Modal with GSTIN Auto-Fetch & Checksum Validation */}
      {showAddParty && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-xl w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>
                {editingPartyId
                  ? tr(lang, 'Edit Party Master', 'पार्टी खाता संपादित करें')
                  : tr(lang, 'New Party Master (GSTIN Auto-Fetch)', 'नया पार्टी खाता (जीएसटी स्वतः सत्यापन)')}
              </span>
              <button
                type="button"
                onClick={() => setShowAddParty(false)}
                aria-label={tr(lang, 'Close party modal', 'पार्टी विंडो बंद करें')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveParty} className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="sm:col-span-2 flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    {tr(lang, 'GSTIN (15-Char Checksum & Auto-Populate)', 'जीएसटी नंबर (15-अक्षर स्वतः सत्यापन)')}
                  </label>
                  <input
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder={tr(lang, 'e.g. 27AAECS8821K1Z9', 'उदा. 27AAECS8821K1Z9')}
                    className="w-full h-[34px] px-2 font-mono uppercase border border-[#CBD5E1] rounded"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleGstinAutoFetch}
                  className="h-[34px] inline-flex items-center gap-1 px-3 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {tr(lang, 'Auto-Fetch GSTIN', 'जीएसटी सत्यापित करें')}
                </button>
              </div>
              {gstinLookupMsg && (
                <div className="sm:col-span-2 text-[11px] font-medium text-[#047857] bg-[#ECFDF5] border border-emerald-200 rounded px-2.5 py-1">
                  {gstinLookupMsg}
                </div>
              )}

              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'Party Name*', 'पार्टी का नाम*')}
                </label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'Party Name (Hindi)', 'पार्टी का नाम (हिन्दी)')}
                </label>
                <input value={nameHi} onChange={(e) => setNameHi(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'Alias / Bazaar Nickname', 'उपनाम / बाज़ार पहचान')}
                </label>
                <input value={alias} onChange={(e) => setAlias(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'Role / Dealer Type', 'खाता प्रकार / डीलर श्रेणी')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select value={role} onChange={(e) => setRole(e.target.value as PartyRole)} className="h-[34px] px-1.5 border border-[#CBD5E1] rounded bg-white">
                    <option value="customer">{tr(lang, 'Customer', 'ग्राहक')}</option>
                    <option value="supplier">{tr(lang, 'Supplier', 'सप्लायर')}</option>
                    <option value="both">{tr(lang, 'Both', 'दोनों')}</option>
                  </select>
                  <select value={dealerType} onChange={(e) => setDealerType(e.target.value as DealerType)} className="h-[34px] px-1.5 border border-[#CBD5E1] rounded bg-white">
                    <option value="Regular">{tr(lang, 'Regular', 'नियमित')}</option>
                    <option value="Composition">{tr(lang, 'Composition', 'कम्पोज़िशन')}</option>
                    <option value="Unregistered">{tr(lang, 'Unregistered', 'अपंजीकृत')}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'City / Route or Area (for Takada Fardi)', 'शहर / मार्ग या क्षेत्र (तकादा फर्दी हेतु)')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input value={city} onChange={(e) => setCity(e.target.value)} placeholder={tr(lang, 'City', 'शहर')} className="h-[34px] px-2 border border-[#CBD5E1] rounded" />
                  <input
                    aria-label={tr(lang, 'Route or Area', 'मार्ग या क्षेत्र')}
                    value={areaOrRoute}
                    onChange={(e) => {
                      setAreaOrRoute(e.target.value);
                      setArea(e.target.value);
                    }}
                    placeholder={tr(lang, 'e.g. Market Yard / Station Rd', 'उदा. मंडी यार्ड / स्टेशन रोड')}
                    className="h-[34px] px-2 border border-[#CBD5E1] rounded"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'State / Account Head', 'राज्य / खाता समूह')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="h-[34px] px-1.5 border border-[#CBD5E1] rounded bg-white">
                    {INDIAN_STATES.map((st) => (
                      <option key={st.code} value={st.code}>
                        {st.code} {lang === 'hi' ? st.nameHi : st.name}
                      </option>
                    ))}
                  </select>
                  <input value={accountHead} onChange={(e) => setAccountHead(e.target.value)} className="h-[34px] px-2 border border-[#CBD5E1] rounded" />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'Phone / Email', 'फ़ोन / ईमेल')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98290..." className="h-[34px] px-2 font-mono border border-[#CBD5E1] rounded" />
                  <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder={tr(lang, 'email@...', 'ईमेल...')} className="h-[34px] px-2 border border-[#CBD5E1] rounded" />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">
                  {tr(lang, 'Opening (+Lena/-Dena) & Credit Limit ₹', 'प्रारंभिक (+लेना/-देना) व उधार सीमा ₹')}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input aria-label={tr(lang, 'Opening Balance', 'प्रारंभिक शेष')} type="number" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} className="h-[34px] px-2 font-mono border border-[#CBD5E1] rounded" />
                  <input aria-label={tr(lang, 'Credit Limit Amount', 'उधार सीमा राशि')} type="number" value={creditLimitAmount} onChange={(e) => setCreditLimitAmount(e.target.value)} className="h-[34px] px-2 font-mono border border-[#CBD5E1] rounded" />
                </div>
              </div>
              <div className="sm:col-span-2 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    {tr(lang, 'Credit Days (Default 15d)', 'उधार अवधि (डिफ़ॉल्ट 15 दिन)')}
                  </label>
                  <input
                    aria-label={tr(lang, 'Credit Days', 'उधार दिन')}
                    type="number"
                    min="0"
                    value={creditLimitDays}
                    onChange={(e) => setCreditLimitDays(e.target.value)}
                    className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    {tr(lang, 'Monthly Byaj Rate (%/month, Default 1.5%)', 'मासिक ब्याज दर (%/माह, डिफ़ॉल्ट 1.5%)')}
                  </label>
                  <input
                    aria-label={tr(lang, 'Monthly Interest Rate', 'मासिक ब्याज दर')}
                    type="number"
                    step="0.1"
                    min="0"
                    value={monthlyInterestRate}
                    onChange={(e) => setMonthlyInterestRate(e.target.value)}
                    className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
              </div>

              {/* Party-Specific Rate List Overrides */}
              {items.filter((i) => !i.is_deleted).length > 0 && (
                <div className="sm:col-span-2 bg-slate-50 border border-slate-200 rounded p-2.5 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-700">
                    {tr(
                      lang,
                      'Party-Specific Special Rate List (Auto-fills in Billing)',
                      'पार्टी-विशेष भाव सूची (बिलिंग में स्वतः भरेगी)'
                    )}
                  </div>
                  <div className="grid grid-cols-12 gap-1.5 items-end">
                    <select
                      aria-label={tr(lang, 'Special Rate Item', 'विशेष भाव आइटम')}
                      value={srItemId}
                      onChange={(e) => setSrItemId(e.target.value)}
                      className="col-span-5 h-[30px] px-1.5 border border-[#CBD5E1] rounded bg-white"
                    >
                      {items.filter((i) => !i.is_deleted).map((it) => (
                        <option key={it.id} value={it.id}>
                          {lang === 'hi' ? it.nameHi || it.name : it.name}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label={tr(lang, 'Special Rate Amount', 'विशेष भाव राशि')}
                      type="number"
                      step="0.01"
                      placeholder={tr(lang, 'Rate ₹', 'दर ₹')}
                      value={srRate}
                      onChange={(e) => setSrRate(e.target.value)}
                      className="col-span-3 h-[30px] px-1.5 font-mono text-right border border-[#CBD5E1] rounded bg-white"
                    />
                    <input
                      aria-label={tr(lang, 'Special Discount Expression', 'विशेष छूट सूत्र')}
                      placeholder={tr(lang, 'Disc 5+2', 'छूट 5+2')}
                      value={srDisc}
                      onChange={(e) => setSrDisc(e.target.value)}
                      className="col-span-2 h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const rateNum = Number(srRate);
                        if (!srItemId || !Number.isFinite(rateNum) || rateNum <= 0) return;
                        setSpecialRates((prev) => [
                          ...prev.filter((r) => r.itemId !== srItemId),
                          { itemId: srItemId, rate: rateNum, discountExpr: srDisc.trim() || undefined },
                        ]);
                        setSrRate('');
                        setSrDisc('');
                      }}
                      className="col-span-2 h-[30px] bg-slate-800 text-white font-semibold rounded"
                    >
                      {tr(lang, '+ Set', '+ जोड़ें')}
                    </button>
                  </div>
                  {specialRates.length > 0 && (
                    <div className="space-y-1">
                      {specialRates.map((sr) => {
                        const it = items.find((x) => x.id === sr.itemId);
                        return (
                          <div key={sr.itemId} className="flex items-center justify-between bg-white border border-slate-200 rounded px-2 py-1 text-[11px]">
                            <span className="font-medium text-slate-800">
                              {lang === 'hi' ? it?.nameHi || it?.name || sr.itemId : it?.name ?? sr.itemId}
                            </span>
                            <div className="flex items-center gap-2 font-mono">
                              <span className="font-bold text-[#047857]">
                                {formatINR(sr.rate)}{sr.discountExpr ? ` (${sr.discountExpr}%)` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => setSpecialRates((prev) => prev.filter((x) => x.itemId !== sr.itemId))}
                                className="text-slate-400 hover:text-[#B91C1C]"
                                aria-label={tr(lang, `Remove special rate for ${it?.name ?? sr.itemId}`, `विशेष भाव हटाएँ`)}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="sm:col-span-2 flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button type="button" onClick={() => setShowAddParty(false)} className="h-[34px] px-3 border border-[#CBD5E1] rounded">
                  {tr(lang, 'Cancel', 'रद्द करें')}
                </button>
                <button type="submit" className="h-[34px] px-4 bg-[#0F172A] text-white font-semibold rounded">
                  {tr(lang, 'Save Party', 'पार्टी सहेजें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Merge Duplicate Parties Modal */}
      {showMergeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-md w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>{tr(lang, 'Merge Duplicate Party Ledgers', 'डुप्लीकेट पार्टी खाते मिलाएँ')}</span>
              <button type="button" onClick={() => setShowMergeModal(false)} aria-label={tr(lang, 'Close merge modal', 'खाता मिलान विंडो बंद करें')}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-600">
                {tr(
                  lang,
                  'Re-links all invoices, Rokad entries, and opening balance from Duplicate Party into Primary Party.',
                  'डुप्लीकेट पार्टी के सभी बिल, रोकड़ प्रविष्टियाँ और प्रारंभिक शेष मुख्य पार्टी में समायोजित हो जाएँगे।'
                )}
              </p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Duplicate Party (Will Be Removed)', 'डुप्लीकेट पार्टी (हटाई जाएगी)')}
                </label>
                <select value={mergeSourceId} onChange={(e) => setMergeSourceId(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                  {parties.filter((p) => !p.is_deleted).map((p) => (
                    <option key={p.id} value={p.id}>
                      {lang === 'hi' ? p.nameHi || p.name : p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Primary Party (Keep & Consolidate)', 'मुख्य पार्टी (रखी जाएगी)')}
                </label>
                <select value={mergeTargetId} onChange={(e) => setMergeTargetId(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                  {parties.filter((p) => !p.is_deleted).map((p) => (
                    <option key={p.id} value={p.id}>
                      {lang === 'hi' ? p.nameHi || p.name : p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowMergeModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">
                  {tr(lang, 'Cancel', 'रद्द करें')}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (mergeSourceId && mergeTargetId && mergeSourceId !== mergeTargetId) {
                      await mergeDuplicateParties(mergeSourceId, mergeTargetId);
                      setShowMergeModal(false);
                      setFeedback(
                        tr(
                          lang,
                          'Duplicate party merged and all vouchers consolidated.',
                          'डुप्लीकेट पार्टी मिला दी गई और सभी वाउचर समेकित हो गए।'
                        )
                      );
                    }
                  }}
                  className="h-[32px] px-3 bg-[#B91C1C] text-white font-semibold rounded"
                >
                  {tr(lang, 'Confirm Merge', 'मिलान की पुष्टि करें')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Purja-by-Purja Pocket Collection Slips Modal */}
      {purjaRows && (
        <PurjaPrintModal
          lang={lang}
          settings={settings}
          rows={purjaRows}
          invoices={invoices}
          rokadEntries={rokadEntries}
          onClose={() => setPurjaRows(null)}
        />
      )}
    </div>
  );
};
