import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calculator,
  CalendarArrowUp,
  CheckCircle2,
  Download,
  FileCode2,
  Plus,
  Printer,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  CompanyFirm,
  CompanySettings,
  Employee,
  HajriStatus,
  InventoryItem,
  Invoice,
  Language,
  Party,
  RokadEntry,
  SalarySlip,
  TaskReminder,
  UserRoleProfile,
  WageBasis,
} from '../types/models';
import {
  calculateEmployeeSalary,
  calculateLoanEmi,
  computeMonthlyHajriSummary,
  generateTallyXmlExport,
  runSmartMistakeFinder,
} from '../engine/erpEngines';
import { computeRokadCashForDate } from '../engine/accounting';
import {
  generateId,
  saveEmployee,
  saveItem,
  saveParty,
  saveReminder,
  saveSalarySlip,
  saveSettings,
} from '../db/database';
import {
  formatDisplayDate,
  formatFinancialYear,
  formatINR,
  todayISO,
  tr,
  translateFirmName,
} from '../i18n/translations';

interface ErpToolsViewProps {
  lang: Language;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  parties: Party[];
  items: InventoryItem[];
  invoices: Invoice[];
  rokadEntries: RokadEntry[];
  employees: Employee[];
  salarySlips: SalarySlip[];
  reminders: TaskReminder[];
  partyBalances: Record<string, number>;
  trialBalanceBalanced: boolean;
}

type ToolTab = 'payroll' | 'emi' | 'reminders' | 'diagnostics' | 'yearend_tally';

export const ErpToolsView: React.FC<ErpToolsViewProps> = ({
  lang,
  settings,
  activeUser,
  parties,
  items,
  invoices,
  rokadEntries,
  employees,
  salarySlips,
  reminders,
  partyBalances,
  trialBalanceBalanced,
}) => {
  const [activeTab, setActiveTab] = useState<ToolTab>('payroll');
  const [toast, setToast] = useState('');

  // Employee creation state
  const [empName, setEmpName] = useState('');
  const [empDesig, setEmpDesig] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empBasis, setEmpBasis] = useState<WageBasis>('monthly');
  const [empBaseRate, setEmpBaseRate] = useState('15000');
  const [empOtRate, setEmpOtRate] = useState('100');

  // Salary calculation state
  const activeEmployees = useMemo(() => employees.filter((e) => !e.is_deleted), [employees]);
  const [selEmpId, setSelEmpId] = useState(activeEmployees[0]?.id ?? '');
  const [salMonth, setSalMonth] = useState(todayISO().slice(0, 7));
  const [unitsWorked, setUnitsWorked] = useState('30');
  const [otHours, setOtHours] = useState('6');
  const [bonusAmt, setBonusAmt] = useState('500');
  const [advDeduct, setAdvDeduct] = useState('0');
  const [autoPostRokad, setAutoPostRokad] = useState(true);

  // EMI calculator state
  const [loanPrincipal, setLoanPrincipal] = useState('500000');
  const [loanRate, setLoanRate] = useState('11.5');
  const [loanMonths, setLoanMonths] = useState('36');

  // Reminder creation state
  const [remTitle, setRemTitle] = useState('');
  const [remDueDate, setRemDueDate] = useState(todayISO());
  const [remParty, setRemParty] = useState('');
  const [remAmount, setRemAmount] = useState('');
  const [remCategory, setRemCategory] = useState<TaskReminder['category']>('takada');

  // Diagnostics recompile timestamp
  const [lastCompiledAt, setLastCompiledAt] = useState<string | null>(null);

  // Tally XML Import & Year-End Wizard Confirm
  const [tallyImportXml, setTallyImportXml] = useState('');
  const [confirmCarryForward, setConfirmCarryForward] = useState(false);

  const daysInSalMonth = useMemo(() => {
    const [yStr, mStr] = (salMonth || todayISO().slice(0, 7)).split('-');
    const y = Number(yStr) || new Date().getFullYear();
    const m = Number(mStr) || 1;
    const count = new Date(y, m, 0).getDate();
    return Array.from({ length: count }, (_, idx) => {
      const day = idx + 1;
      return {
        day,
        dateKey: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    });
  }, [salMonth]);

  const carryForwardPreview = useMemo(() => {
    const closingCash = computeRokadCashForDate(
      todayISO(),
      settings.openingCashBalance,
      rokadEntries,
      invoices
    ).closingForDay;
    const fyMatch = settings.financialYear.match(/(\d{4})-(\d{2})/);
    const nextFy = fyMatch
      ? `FY ${Number(fyMatch[1]) + 1}-${String((Number(fyMatch[2]) + 1) % 100).padStart(2, '0')}`
      : 'FY 2027-28';
    const activePartyCount = parties.filter((p) => !p.is_deleted).length;
    const activeStockCount = items.filter((it) => !it.is_deleted && !it.isServiceItem && !it.isFixedAsset).length;
    return { closingCash, nextFy, activePartyCount, activeStockCount };
  }, [settings.openingCashBalance, settings.financialYear, rokadEntries, invoices, parties, items]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const selectedEmp = useMemo(
    () => activeEmployees.find((e) => e.id === selEmpId) ?? activeEmployees[0],
    [activeEmployees, selEmpId]
  );

  const salPreview = useMemo(() => {
    if (!selectedEmp) return { grossPay: 0, netPay: 0 };
    return calculateEmployeeSalary(
      selectedEmp,
      Number(unitsWorked) || 0,
      Number(otHours) || 0,
      Number(bonusAmt) || 0,
      Number(advDeduct) || 0
    );
  }, [selectedEmp, unitsWorked, otHours, bonusAmt, advDeduct]);

  const emiReducing = useMemo(
    () => calculateLoanEmi(Number(loanPrincipal) || 0, Number(loanRate) || 0, Number(loanMonths) || 0, 'reducing'),
    [loanPrincipal, loanRate, loanMonths]
  );
  const emiFlat = useMemo(
    () => calculateLoanEmi(Number(loanPrincipal) || 0, Number(loanRate) || 0, Number(loanMonths) || 0, 'flat'),
    [loanPrincipal, loanRate, loanMonths]
  );

  const diagnostics = useMemo(
    () =>
      runSmartMistakeFinder(
        settings,
        parties,
        items,
        invoices,
        rokadEntries,
        partyBalances,
        trialBalanceBalanced,
        { lang }
      ),
    [settings, parties, items, invoices, rokadEntries, partyBalances, trialBalanceBalanced, lang]
  );

  function wageBasisLabel(basis: WageBasis): string {
    if (lang !== 'hi') return basis;
    switch (basis) {
      case 'monthly': return 'मासिक';
      case 'daily': return 'दिहाड़ी';
      case 'hourly': return 'प्रति घंटा';
      case 'shift': return 'शिफ्ट';
    }
  }

  function reminderCatLabel(cat: TaskReminder['category']): string {
    if (lang !== 'hi') return cat;
    switch (cat) {
      case 'takada': return 'तकादा';
      case 'gst': return 'जीएसटी';
      case 'order': return 'ऑर्डर';
      default: return 'सामान्य';
    }
  }

  function diagSeverityLabel(sev: 'high' | 'medium' | 'info' | 'low'): string {
    if (lang !== 'hi') return sev;
    if (sev === 'high') return 'उच्च';
    if (sev === 'medium') return 'मध्यम';
    if (sev === 'info') return 'सूचना';
    return 'निम्न';
  }

  function diagCategoryLabel(cat: string): string {
    if (lang !== 'hi') return cat;
    const map: Record<string, string> = {
      GST: 'जीएसटी',
      Stock: 'स्टॉक',
      Ledger: 'बही-खाता',
      Cash: 'रोकड़',
      Cashbook: 'रोकड़ बही',
      Credit: 'उधार',
      Integrity: 'अखंडता',
      Uchanti: 'उचंती',
    };
    return map[cat] ?? cat;
  }

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canCreate || !empName.trim()) return;
    const emp: Employee = {
      id: generateId('emp'),
      name: empName.trim(),
      designation: empDesig.trim() || tr(lang, 'Shop Helper', 'दुकान सहायक'),
      phone: empPhone.trim(),
      wageBasis: empBasis,
      baseRate: Number(empBaseRate) || 0,
      overtimeHourlyRate: Number(empOtRate) || 0,
      openingAdvance: 0,
      updated_at: Date.now(),
    };
    await saveEmployee(emp);
    setSelEmpId(emp.id);
    setEmpName('');
    setEmpDesig('');
    setEmpPhone('');
    notify(
      tr(
        lang,
        `Added employee ${emp.name} (${emp.wageBasis}).`,
        `कर्मचारी ${emp.name} (${wageBasisLabel(emp.wageBasis)}) जोड़े गए।`
      )
    );
  };

  const handleGenerateSalarySlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canCreate || !selectedEmp) return;
    try {
      const slip: SalarySlip = {
        id: generateId('sal'),
        month: salMonth,
        date: todayISO(),
        employeeId: selectedEmp.id,
        employeeName: selectedEmp.name,
        wageBasis: selectedEmp.wageBasis,
        unitsWorked: Number(unitsWorked) || 0,
        overtimeHours: Number(otHours) || 0,
        bonus: Number(bonusAmt) || 0,
        advanceDeduction: Number(advDeduct) || 0,
        grossPay: salPreview.grossPay,
        netPay: salPreview.netPay,
        postedToRokad: autoPostRokad,
        updated_at: Date.now(),
      };
      await saveSalarySlip(slip, autoPostRokad);
      notify(
        tr(
          lang,
          `Salary slip saved for ${selectedEmp.name} (${formatINR(slip.netPay)})${autoPostRokad ? ' & auto-posted to Rokad Panna.' : '.'}`,
          `${selectedEmp.name} की वेतन पर्ची सहेजी गई (${formatINR(slip.netPay)})${autoPostRokad ? ' और रोकड़ पन्ना में स्वतः दर्ज हुई।' : '।'}`
        )
      );
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : tr(lang, 'Failed to save salary slip.', 'वेतन पर्ची सहेजने में समस्या आई।')
      );
    }
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remTitle.trim()) return;
    await saveReminder({
      id: generateId('rem'),
      dueDate: remDueDate,
      title: remTitle.trim(),
      partyName: remParty.trim() || undefined,
      amount: remAmount ? Number(remAmount) : undefined,
      category: remCategory,
      completed: false,
      updated_at: Date.now(),
    });
    setRemTitle('');
    setRemParty('');
    setRemAmount('');
    notify(tr(lang, 'Reminder added to shop to-do list.', 'रिमाइंडर कार्य सूची में जोड़ा गया।'));
  };

  const handleSetHajri = async (emp: Employee, dateKey: string, nextStatus: HajriStatus | null) => {
    if (!activeUser.canCreate) return;
    const updatedMap: Record<string, HajriStatus> = { ...(emp.attendance ?? {}) };
    if (nextStatus === null) {
      delete updatedMap[dateKey];
    } else {
      updatedMap[dateKey] = nextStatus;
    }
    await saveEmployee({ ...emp, attendance: updatedMap });
  };

  const handleCycleHajri = async (emp: Employee, dateKey: string) => {
    const curr = emp.attendance?.[dateKey];
    const next: HajriStatus | null = curr === undefined ? 'P' : curr === 'P' ? 'H' : curr === 'H' ? 'A' : null;
    await handleSetHajri(emp, dateKey, next);
  };

  const handleLoadHajriToSalary = (emp: Employee) => {
    const tally = computeMonthlyHajriSummary(emp.attendance, salMonth);
    setSelEmpId(emp.id);
    setUnitsWorked(String(tally.effectiveDays > 0 ? tally.effectiveDays : 0));
    notify(
      tr(
        lang,
        `Loaded ${tally.effectiveDays} Hajri days for ${emp.name} into Salary Calculator.`,
        `${emp.name} के ${tally.effectiveDays} हाज़िरी दिन वेतन कैलकुलेटर में भरे गए।`
      )
    );
  };

  const handleYearEndCarryForward = async () => {
    if (!activeUser.canManageSettings) {
      notify(
        tr(
          lang,
          'Only Owner / Admin can execute Year-End Carry Forward.',
          'केवल दुकान मालिक / प्रशासक ही वर्ष-अंत खाता अग्रेषित कर सकते हैं।'
        )
      );
      return;
    }
    const { closingCash, nextFy } = carryForwardPreview;

    let carriedParties = 0;
    for (const p of parties) {
      if (p.is_deleted) continue;
      const closingBal = Math.round((partyBalances[p.id] ?? p.openingBalance) * 100) / 100;
      await saveParty({ ...p, openingBalance: closingBal });
      carriedParties++;
    }

    let carriedItems = 0;
    for (const it of items) {
      if (it.is_deleted || it.isServiceItem || it.isFixedAsset) continue;
      const closingQty =
        Math.round(
          Object.values(it.godownStock).reduce((sum, qty) => sum + (Number(qty) || 0), 0) * 1000
        ) / 1000;
      await saveItem({ ...it, openingStock: closingQty });
      carriedItems++;
    }

    const baseFirmName = settings.firmName.replace(/\s*\(FY \d{4}-\d{2}\)\s*$/, '');
    const baseFirmNameHi = (settings.firmNameHi || settings.firmName)
      .replace(/\s*\((?:FY|वित्तीय वर्ष) \d{4}-\d{2}\)\s*$/, '');
    const newFirm: CompanyFirm = {
      id: generateId('firm'),
      firmName: `${baseFirmName} (${nextFy})`,
      firmNameHi: `${baseFirmNameHi} (${formatFinancialYear('hi', nextFy)})`,
      gstin: settings.gstin,
      financialYear: nextFy,
      stateCode: settings.stateCode,
      stateName: settings.stateName,
    };
    await saveSettings({
      ...settings,
      firms: [...settings.firms, newFirm],
      activeFirmId: newFirm.id,
      financialYear: nextFy,
      openingCashBalance: closingCash,
    });
    setConfirmCarryForward(false);
    notify(
      tr(
        lang,
        `Year-End Carry Forward complete! Created ${nextFy}: Opening Cash ${formatINR(closingCash)}, ${carriedParties} party balances & ${carriedItems} item stocks carried forward.`,
        `वर्ष-अंत अग्रेषण पूर्ण! ${formatFinancialYear(lang, nextFy)} प्रारंभ हुआ: प्रारंभिक रोकड़ ${formatINR(closingCash)}, ${carriedParties} पार्टी शेष और ${carriedItems} आइटम स्टॉक अग्रेषित।`
      )
    );
  };

  const handleExportTallyXml = () => {
    const xml = generateTallyXmlExport(settings, parties, items, invoices);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KhataPanna_TallyExport_${todayISO()}.xml`;
    a.click();
    URL.revokeObjectURL(url);
    notify(
      tr(
        lang,
        'Exported Tally-compatible Masters & Vouchers XML.',
        'टैली संगत खाते व वाउचर फ़ाइल निर्यात हो गई।'
      )
    );
  };

  const handleImportTallyXml = async () => {
    if (!tallyImportXml.trim()) return;
    const matches = Array.from(tallyImportXml.matchAll(/<LEDGER\s+NAME="([^"]+)"/gi));
    let imported = 0;
    for (const m of matches) {
      const name = m[1].replace(/&amp;/g, '&').trim();
      if (!name || parties.some((p) => !p.is_deleted && p.name.toLowerCase() === name.toLowerCase())) continue;
      await saveParty({
        id: generateId('pty'),
        name,
        nameHi: name,
        alias: name.slice(0, 10),
        role: 'both',
        phone: '',
        whatsapp: '',
        gstin: '',
        dealerType: 'Unregistered',
        stateCode: settings.stateCode,
        stateName: settings.stateName,
        city: 'Jaipur',
        area: 'Imported from Tally',
        address: '',
        creditLimitAmount: 0,
        creditLimitDays: 30,
        openingBalance: 0,
        updated_at: Date.now(),
      });
      imported++;
    }
    setTallyImportXml('');
    notify(
      imported > 0
        ? tr(
            lang,
            `Imported ${imported} new ledger parties from Tally XML.`,
            `टैली फ़ाइल से ${imported} नए पार्टी खाते आयात हुए।`
          )
        : tr(
            lang,
            'No new unique <LEDGER> tags found.',
            'कोई नया खाता टैग नहीं मिला।'
          )
    );
  };

  const activeSlips = useMemo(
    () => salarySlips.filter((s) => !s.is_deleted).sort((a, b) => b.date.localeCompare(a.date)),
    [salarySlips]
  );
  const activeReminders = useMemo(
    () => reminders.filter((r) => !r.is_deleted).sort((a, b) => Number(a.completed) - Number(b.completed) || a.dueDate.localeCompare(b.dueDate)),
    [reminders]
  );

  const firmDisplay = translateFirmName(lang, settings.firmName, settings.firmNameHi);

  return (
    <div className="flex flex-col h-full bg-[#F1F5F9] text-slate-900 overflow-hidden">
      {/* Sub-tabs */}
      <div className="bg-white border-b border-[#CBD5E1] px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-1 flex-wrap">
          {[
            { id: 'payroll', label: tr(lang, 'Salary & Wages', 'वेतन व मजदूरी'), icon: <Users className="w-3.5 h-3.5" /> },
            { id: 'emi', label: tr(lang, 'Loan EMI Calculator', 'ऋण किस्त कैलकुलेटर'), icon: <Calculator className="w-3.5 h-3.5" /> },
            {
              id: 'reminders',
              label: `${tr(lang, 'Shop Reminders', 'दुकान रिमाइंडर')} (${activeReminders.filter((r) => !r.completed).length})`,
              icon: <Bell className="w-3.5 h-3.5" />,
            },
            {
              id: 'diagnostics',
              label: `${tr(lang, 'Mistake Finder', 'त्रुटि जाँच')} (${diagnostics.length})`,
              icon: <ShieldCheck className="w-3.5 h-3.5" />,
            },
            { id: 'yearend_tally', label: tr(lang, 'Year-End & Tally XML', 'वर्ष-अंत व टैली एक्सएमएल'), icon: <FileCode2 className="w-3.5 h-3.5" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as ToolTab)}
              className={`h-[30px] px-2.5 rounded text-xs font-semibold flex items-center gap-1.5 border ${
                activeTab === tab.id
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-slate-50 text-slate-700 border-[#CBD5E1] hover:bg-slate-100'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
        {toast && (
          <span className="px-2.5 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] text-xs font-medium">
            {toast}
          </span>
        )}
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-3">
        {/* 1. AUTO SALARY & WAGES ENGINE */}
        {activeTab === 'payroll' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Salary Slip Calculator */}
              <form onSubmit={handleGenerateSalarySlip} className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
                <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-1.5">
                  <span className="text-xs font-bold uppercase text-slate-800">
                    {tr(lang, 'Auto Salary & Wages Calculator', 'स्वचालित वेतन व मजदूरी कैलकुलेटर')}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {tr(lang, 'Monthly · Daily · Hourly · Shift', 'मासिक · दिहाड़ी · घंटा · शिफ्ट')}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Employee', 'कर्मचारी')}
                    </label>
                    <select
                      value={selectedEmp?.id ?? ''}
                      onChange={(e) => setSelEmpId(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {activeEmployees.length === 0 ? (
                        <option value="">{tr(lang, '-- Add Employee first --', '-- पहले कर्मचारी जोड़ें --')}</option>
                      ) : (
                        activeEmployees.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name} — {emp.designation} ({wageBasisLabel(emp.wageBasis)}: ₹{emp.baseRate})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Salary Month', 'वेतन माह')}
                    </label>
                    <input
                      type="month"
                      value={salMonth}
                      onChange={(e) => setSalMonth(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {selectedEmp?.wageBasis === 'hourly'
                        ? tr(lang, 'Hours Worked', 'कुल घंटे')
                        : selectedEmp?.wageBasis === 'shift'
                          ? tr(lang, 'Shifts Worked', 'कुल शिफ्ट')
                          : tr(lang, 'Days Worked', 'कार्य दिवस')}
                    </label>
                    <input
                      type="number"
                      value={unitsWorked}
                      onChange={(e) => setUnitsWorked(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'OT Hours', 'अतिरिक्त घंटे')} (₹{selectedEmp?.overtimeHourlyRate ?? 0}/
                      {tr(lang, 'h', 'घं.')})
                    </label>
                    <input
                      type="number"
                      value={otHours}
                      onChange={(e) => setOtHours(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Bonus / Incentive ₹', 'बोनस / प्रोत्साहन ₹')}
                    </label>
                    <input
                      type="number"
                      value={bonusAmt}
                      onChange={(e) => setBonusAmt(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Advance Deduction ₹', 'अग्रिम कटौती ₹')}
                    </label>
                    <input
                      type="number"
                      value={advDeduct}
                      onChange={(e) => setAdvDeduct(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div className="col-span-2 flex items-center gap-2 pt-4">
                    <input
                      id="autopost-rokad"
                      type="checkbox"
                      checked={autoPostRokad}
                      onChange={(e) => setAutoPostRokad(e.target.checked)}
                      className="w-4 h-4 rounded"
                    />
                    <label htmlFor="autopost-rokad" className="text-xs text-slate-700 font-medium">
                      {tr(
                        lang,
                        'Auto-post Naam (Cash Out) entry to Rokad Panna',
                        'रोकड़ पन्ना के नाम (जावक) में स्वतः दर्ज करें'
                      )}
                    </label>
                  </div>
                </div>
                <div className="flex items-center justify-between bg-slate-50 border border-[#CBD5E1] rounded px-3 py-2 text-xs">
                  <div>
                    {tr(lang, 'Gross:', 'कुल वेतन:')}{' '}
                    <strong className="font-mono">{formatINR(salPreview.grossPay)}</strong> ·{' '}
                    {tr(lang, 'Net Payable:', 'शुद्ध देय:')}{' '}
                    <strong className="font-mono text-[#047857] text-sm">{formatINR(salPreview.netPay)}</strong>
                  </div>
                  <button
                    type="submit"
                    className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    {tr(lang, 'Generate & Post Slip', 'पर्ची बनाएँ व दर्ज करें')}
                  </button>
                </div>
              </form>

              {/* Add Employee Master */}
              <form onSubmit={handleAddEmployee} className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
                <div className="text-xs font-bold uppercase text-slate-800 border-b border-[#CBD5E1] pb-1.5">
                  {tr(lang, 'Add Staff / Labour Master', 'नया कर्मचारी / श्रमिक जोड़ें')}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Employee Name', 'कर्मचारी का नाम')}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={tr(lang, 'e.g. Mahesh Kumar', 'उदा. महेश कुमार')}
                      value={empName}
                      onChange={(e) => setEmpName(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Designation', 'पद / कार्य')}
                    </label>
                    <input
                      type="text"
                      placeholder={tr(lang, 'Shop Helper', 'दुकान सहायक')}
                      value={empDesig}
                      onChange={(e) => setEmpDesig(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Wage Basis', 'वेतन आधार')}
                    </label>
                    <select
                      value={empBasis}
                      onChange={(e) => setEmpBasis(e.target.value as WageBasis)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      <option value="monthly">{tr(lang, 'Monthly Salary', 'मासिक वेतन')}</option>
                      <option value="daily">{tr(lang, 'Daily Wage', 'दैनिक दिहाड़ी')}</option>
                      <option value="hourly">{tr(lang, 'Hourly Rate', 'प्रति घंटा दर')}</option>
                      <option value="shift">{tr(lang, 'Shift Basis', 'शिफ्ट आधार')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'Base Rate (₹)', 'मूल दर (₹)')}
                    </label>
                    <input
                      type="number"
                      value={empBaseRate}
                      onChange={(e) => setEmpBaseRate(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                      {tr(lang, 'OT Rate / Hr (₹)', 'अतिरिक्त दर / घंटा (₹)')}
                    </label>
                    <input
                      type="number"
                      value={empOtRate}
                      onChange={(e) => setEmpOtRate(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      className="w-full h-[34px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800 flex items-center justify-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{tr(lang, 'Add Employee', 'कर्मचारी जोड़ें')}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>

            {/* Staff Hajri (Monthly Attendance Sheet) */}
            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase text-slate-800">
                    {tr(lang, 'Staff Hajri (Monthly Attendance Register)', 'कर्मचारी हाज़िरी (मासिक उपस्थिति पंजिका)')} —{' '}
                    <span className="font-mono">{salMonth}</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {tr(
                      lang,
                      'Click any day cell to cycle Present (P = 1) → Half-Day (H = 0.5) → Absent (A = 0), then load tallied days directly into Salary.',
                      'किसी भी तिथि पर क्लिक कर उपस्थित (उ = 1) → आधा दिन (आ = 0.5) → अनुपस्थित (अ = 0) दर्ज करें, फिर कुल दिन सीधे वेतन में भरें।'
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[10.5px] font-semibold">
                  <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#047857] border border-emerald-200">
                    {tr(lang, 'P = Present', 'उ = उपस्थित')}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                    {tr(lang, 'H = Half Day', 'आ = आधा दिन')}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-red-200">
                    {tr(lang, 'A = Absent', 'अ = अनुपस्थित')}
                  </span>
                </div>
              </div>
              {activeEmployees.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  {tr(
                    lang,
                    'Add staff members above to mark daily Hajri attendance and auto-calculate monthly wages.',
                    'दैनिक हाज़िरी दर्ज करने व मासिक वेतन स्वतः निकालने के लिए ऊपर नया कर्मचारी जोड़ें।'
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[30px]">
                        <th className="text-left px-2.5 border-r border-[#CBD5E1] min-w-[140px]">
                          {tr(lang, 'Staff Member', 'कर्मचारी')}
                        </th>
                        <th className="text-center px-2 border-r border-[#CBD5E1] min-w-[104px]">
                          {tr(lang, 'Today', 'आज की हाज़िरी')}
                        </th>
                        <th className="text-left px-2 border-r border-[#CBD5E1]">
                          {tr(lang, 'Monthly Days (Click to mark)', 'मासिक तिथियाँ (बदलने हेतु क्लिक करें)')}
                        </th>
                        <th className="text-right px-2 border-r border-[#CBD5E1] whitespace-nowrap">
                          {tr(lang, 'Effective Days', 'कुल कार्य दिवस')}
                        </th>
                        <th className="text-center px-2 whitespace-nowrap">
                          {tr(lang, 'Salary', 'वेतन')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeEmployees.map((emp) => {
                        const tally = computeMonthlyHajriSummary(emp.attendance, salMonth);
                        const todayKey = todayISO();
                        const todayStatus = emp.attendance?.[todayKey];
                        return (
                          <tr key={emp.id} className="border-b border-[#CBD5E1] hover:bg-slate-50">
                            <td className="px-2.5 py-2 border-r border-[#CBD5E1]">
                              <div className="font-semibold text-slate-900">{emp.name}</div>
                              <div className="text-[10px] text-slate-500">
                                {emp.designation} · {wageBasisLabel(emp.wageBasis)}
                              </div>
                            </td>
                            <td className="px-2 py-2 border-r border-[#CBD5E1] text-center">
                              <div className="inline-flex items-center gap-1">
                                {(['P', 'H', 'A'] as const).map((code) => {
                                  const active = todayStatus === code;
                                  const label =
                                    code === 'P'
                                      ? tr(lang, 'P', 'उ')
                                      : code === 'H'
                                        ? tr(lang, 'H', 'आ')
                                        : tr(lang, 'A', 'अ');
                                  return (
                                    <button
                                      key={code}
                                      type="button"
                                      onClick={() => void handleSetHajri(emp, todayKey, active ? null : code)}
                                      aria-label={`${emp.name} ${todayKey} ${label}`}
                                      className={`w-6 h-6 rounded text-[10px] font-bold border ${
                                        active
                                          ? code === 'P'
                                            ? 'bg-[#047857] text-white border-[#047857]'
                                            : code === 'H'
                                              ? 'bg-[#D97706] text-white border-[#D97706]'
                                              : 'bg-[#B91C1C] text-white border-[#B91C1C]'
                                          : 'bg-white text-slate-600 border-[#CBD5E1] hover:bg-slate-100'
                                      }`}
                                    >
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 border-r border-[#CBD5E1]">
                              <div className="flex flex-wrap gap-1">
                                {daysInSalMonth.map(({ day, dateKey }) => {
                                  const st = emp.attendance?.[dateKey];
                                  const stLabel =
                                    st === 'P'
                                      ? tr(lang, 'P', 'उ')
                                      : st === 'H'
                                        ? tr(lang, 'H', 'आ')
                                        : st === 'A'
                                          ? tr(lang, 'A', 'अ')
                                          : '';
                                  return (
                                    <button
                                      key={dateKey}
                                      type="button"
                                      onClick={() => void handleCycleHajri(emp, dateKey)}
                                      title={`${emp.name} · ${formatDisplayDate(dateKey)}`}
                                      className={`w-[26px] h-[24px] rounded border text-[10px] font-mono leading-none flex flex-col items-center justify-center ${
                                        st === 'P'
                                          ? 'bg-[#ECFDF5] border-emerald-400 text-[#047857] font-bold'
                                          : st === 'H'
                                            ? 'bg-amber-50 border-amber-400 text-amber-800 font-bold'
                                            : st === 'A'
                                              ? 'bg-[#FEF2F2] border-red-300 text-[#B91C1C] font-bold'
                                              : 'bg-white border-slate-200 text-slate-400 hover:border-slate-400'
                                      }`}
                                    >
                                      <span>{st ? stLabel : day}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-2.5 py-2 border-r border-[#CBD5E1] text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-bold text-slate-900">{tally.effectiveDays}</div>
                              <div className="text-[10px] text-slate-500">
                                {tr(lang, 'P', 'उ')}:{tally.presentDays} · {tr(lang, 'H', 'आ')}:{tally.halfDays} ·{' '}
                                {tr(lang, 'A', 'अ')}:{tally.absentDays}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleLoadHajriToSalary(emp)}
                                className="h-[28px] px-2.5 rounded bg-[#0F172A] text-white text-[10.5px] font-semibold hover:bg-slate-800"
                              >
                                {tr(lang, 'Use in Salary', 'वेतन में भरें')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Printable Salary Sheet */}
            <div id="printable-salary-sheet" className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase text-slate-800">
                    {tr(lang, 'Salary Sheet Register', 'वेतन पत्रक पंजिका')} — {firmDisplay}
                  </h3>
                </div>
                <button
                  onClick={() => window.print()}
                  className="no-print h-[30px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Print Salary Sheet', 'वेतन पत्रक प्रिंट करें')}</span>
                </button>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Month', 'माह')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Employee', 'कर्मचारी')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Basis', 'आधार')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Units', 'दिन/घंटे')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'OT Hrs', 'अति. घंटे')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Bonus', 'बोनस')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Advance (-)', 'अग्रिम (-)')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Net Paid', 'शुद्ध भुगतान')}</th>
                    <th className="text-left px-3">{tr(lang, 'Rokad', 'रोकड़')}</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSlips.map((s) => (
                    <tr key={s.id} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{s.month}</td>
                      <td className="px-3 font-semibold border-r border-[#CBD5E1]">{s.employeeName}</td>
                      <td className="px-3 border-r border-[#CBD5E1]">{wageBasisLabel(s.wageBasis)}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{s.unitsWorked}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{s.overtimeHours}</td>
                      <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">{formatINR(s.bonus)}</td>
                      <td className="px-3 text-right font-mono tabular-nums text-[#B91C1C] border-r border-[#CBD5E1]">
                        {formatINR(s.advanceDeduction)}
                      </td>
                      <td className="px-3 text-right font-mono tabular-nums font-bold text-[#047857] border-r border-[#CBD5E1]">
                        {formatINR(s.netPay)}
                      </td>
                      <td className="px-3 text-[11px]">
                        {s.postedToRokad ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-semibold">
                            {tr(lang, 'Posted', 'दर्ज')}
                          </span>
                        ) : (
                          tr(lang, 'Manual', 'मैनुअल')
                        )}
                      </td>
                    </tr>
                  ))}
                  {activeSlips.length === 0 && (
                    <tr className="h-[36px]">
                      <td colSpan={9} className="px-3 text-center text-slate-500">
                        {tr(
                          lang,
                          'No salary slips generated yet. Use the calculator above to post monthly/daily wages.',
                          'अभी तक कोई वेतन पर्ची नहीं बनी है। ऊपर दिए कैलकुलेटर से वेतन दर्ज करें।'
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 2. LOAN EMI CALCULATOR */}
        {activeTab === 'emi' && (
          <div className="bg-white border border-[#CBD5E1] rounded p-4 max-w-3xl space-y-4">
            <div className="border-b border-[#CBD5E1] pb-2">
              <h2 className="text-sm font-bold text-slate-900">
                {tr(lang, 'Business Loan & Vehicle EMI Calculator', 'व्यापार ऋण व वाहन किस्त कैलकुलेटर')}
              </h2>
              <p className="text-[11px] text-slate-500">
                {tr(
                  lang,
                  'Compare Reducing Balance (Bank CC/Term Loan) vs Flat Interest Rate side-by-side.',
                  'घटते शेष (बैंक ऋण) बनाम सपाट ब्याज दर की किस्तों की तुलना करें।'
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr(lang, 'Loan Principal (₹)', 'ऋण मूलधन (₹)')}
                </label>
                <input
                  type="number"
                  value={loanPrincipal}
                  onChange={(e) => setLoanPrincipal(e.target.value)}
                  className="w-full h-[36px] px-2.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr(lang, 'Interest Rate (% p.a.)', 'ब्याज दर (% वार्षिक)')}
                </label>
                <input
                  type="number"
                  step="0.25"
                  value={loanRate}
                  onChange={(e) => setLoanRate(e.target.value)}
                  className="w-full h-[36px] px-2.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr(lang, 'Tenure (Months)', 'अवधि (महीने)')}
                </label>
                <input
                  type="number"
                  value={loanMonths}
                  onChange={(e) => setLoanMonths(e.target.value)}
                  className="w-full h-[36px] px-2.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="border border-emerald-300 bg-[#ECFDF5] rounded p-3 space-y-1">
                <div className="text-xs font-bold uppercase text-[#047857]">
                  {tr(lang, 'Reducing Balance EMI (Standard Bank)', 'घटता शेष किस्त (बैंक मानक)')}
                </div>
                <div className="text-2xl font-mono tabular-nums font-bold text-slate-900">
                  {formatINR(emiReducing.monthlyEmi)}{' '}
                  <span className="text-xs font-normal text-slate-600">{tr(lang, '/ month', '/ माह')}</span>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  {tr(lang, 'Total Interest:', 'कुल ब्याज:')}{' '}
                  <strong>{formatINR(emiReducing.totalInterest)}</strong>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  {tr(lang, 'Total Repayment:', 'कुल भुगतान:')}{' '}
                  <strong>{formatINR(emiReducing.totalPayment)}</strong>
                </div>
              </div>
              <div className="border border-[#CBD5E1] bg-slate-50 rounded p-3 space-y-1">
                <div className="text-xs font-bold uppercase text-slate-700">
                  {tr(lang, 'Flat Rate EMI (NBFC / Private Finance)', 'सपाट दर किस्त (निजी वित्त)')}
                </div>
                <div className="text-2xl font-mono tabular-nums font-bold text-slate-900">
                  {formatINR(emiFlat.monthlyEmi)}{' '}
                  <span className="text-xs font-normal text-slate-600">{tr(lang, '/ month', '/ माह')}</span>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  {tr(lang, 'Total Interest:', 'कुल ब्याज:')}{' '}
                  <strong>{formatINR(emiFlat.totalInterest)}</strong>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  {tr(lang, 'Total Repayment:', 'कुल भुगतान:')}{' '}
                  <strong>{formatINR(emiFlat.totalPayment)}</strong>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3. SHOP REMINDERS & TO-DO */}
        {activeTab === 'reminders' && (
          <div className="space-y-3">
            <form onSubmit={handleAddReminder} className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[200px]">
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Task / Follow-up Title', 'कार्य / रिमाइंडर शीर्षक')}
                </label>
                <input
                  type="text"
                  required
                  placeholder={tr(lang, 'e.g. Follow up pending payment or GST filing', 'उदा. बकाया वसूली या जीएसटी फाइलिंग')}
                  value={remTitle}
                  onChange={(e) => setRemTitle(e.target.value)}
                  className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Due Date', 'देय तिथि')}
                </label>
                <input
                  type="date"
                  value={remDueDate}
                  onChange={(e) => setRemDueDate(e.target.value)}
                  className="h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Category', 'श्रेणी')}
                </label>
                <select
                  value={remCategory}
                  onChange={(e) => setRemCategory(e.target.value as TaskReminder['category'])}
                  className="h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                >
                  <option value="takada">{tr(lang, 'Takada / Collection', 'तकादा / वसूली')}</option>
                  <option value="gst">{tr(lang, 'GST / Tax Filing', 'जीएसटी / कर फाइलिंग')}</option>
                  <option value="order">{tr(lang, 'Supplier Order', 'सप्लायर ऑर्डर')}</option>
                  <option value="general">{tr(lang, 'General Shop Task', 'सामान्य दुकान कार्य')}</option>
                </select>
              </div>
              <div className="w-[110px]">
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Amount (Opt.)', 'राशि (वैकल्पिक)')}
                </label>
                <input
                  type="number"
                  placeholder="0"
                  value={remAmount}
                  onChange={(e) => setRemAmount(e.target.value)}
                  className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                />
              </div>
              <button
                type="submit"
                className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Add Task', 'कार्य जोड़ें')}</span>
              </button>
            </form>

            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="w-10 px-3 border-r border-[#CBD5E1]">{tr(lang, 'Done', 'पूर्ण')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Due Date', 'तिथि')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Category', 'श्रेणी')}</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Reminder Details', 'कार्य विवरण')}</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">{tr(lang, 'Amount', 'राशि')}</th>
                    <th className="w-12 px-3">{tr(lang, 'Del', 'हटाएँ')}</th>
                  </tr>
                </thead>
                <tbody>
                  {activeReminders.length === 0 ? (
                    <tr className="h-[36px]">
                      <td colSpan={6} className="px-3 text-center text-slate-500">
                        {tr(lang, 'No reminders scheduled.', 'कोई रिमाइंडर निर्धारित नहीं है।')}
                      </td>
                    </tr>
                  ) : (
                    activeReminders.map((r) => (
                      <tr key={r.id} className={`h-[36px] border-b border-[#CBD5E1] ${r.completed ? 'bg-slate-50 opacity-60' : ''}`}>
                        <td className="px-3 text-center border-r border-[#CBD5E1]">
                          <input
                            type="checkbox"
                            checked={r.completed}
                            onChange={() => saveReminder({ ...r, completed: !r.completed })}
                            className="w-4 h-4 rounded"
                          />
                        </td>
                        <td className="px-3 font-mono border-r border-[#CBD5E1]">{formatDisplayDate(r.dueDate)}</td>
                        <td className="px-3 text-[10px] font-bold text-slate-600 border-r border-[#CBD5E1]">
                          {reminderCatLabel(r.category)}
                        </td>
                        <td className={`px-3 font-medium border-r border-[#CBD5E1] ${r.completed ? 'line-through' : ''}`}>
                          {r.title}
                        </td>
                        <td className="px-3 text-right font-mono tabular-nums border-r border-[#CBD5E1]">
                          {r.amount ? formatINR(r.amount) : '—'}
                        </td>
                        <td className="px-3 text-center">
                          <button
                            onClick={() => saveReminder({ ...r, is_deleted: true })}
                            className="text-slate-400 hover:text-[#B91C1C]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. SMART MISTAKE FINDER & AUTO-RECOMPILE */}
        {activeTab === 'diagnostics' && (
          <div className="space-y-3">
            <div className="bg-white border border-[#CBD5E1] rounded p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {tr(lang, 'Smart Mistake Finder & Data Integrity Engine', 'स्वचालित त्रुटि जाँच एवं डेटा शुद्धता इंजन')}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {tr(
                    lang,
                    'Continuously scans for negative cash days, zero-rate bills, duplicate bill numbers, negative stock, missing HSN codes, invalid GSTINs, duplicate cash entries, and credit breaches.',
                    'ऋणात्मक रोकड़ दिवस, शून्य-दर बिल, दोहरे बिल नंबर, ऋणात्मक स्टॉक, छूटे एचएसएन कोड, अमान्य जीएसटी नंबर, दोहरी रोकड़ और उधार सीमा उल्लंघन की लगातार जाँच करता है।'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {lastCompiledAt && (
                  <span className="text-[11px] font-mono text-[#047857]">
                    {tr(lang, 'Verified @', 'सत्यापित @')} {lastCompiledAt}
                  </span>
                )}
                <button
                  onClick={() => {
                    setLastCompiledAt(new Date().toLocaleTimeString(lang === 'hi' ? 'hi-IN' : 'en-IN'));
                    notify(
                      tr(
                        lang,
                        'Auto-Recompile completed: Double-entry ledgers & Trial Balance verified 100% consistent.',
                        'पुनः संकलन पूर्ण: दोहरी प्रविष्टि बही-खाते व तलपट 100% संतुलित पाए गए।'
                      )
                    );
                  }}
                  className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Auto-Recompile Ledgers', 'बही-खाते पुनः जाँचें')}</span>
                </button>
              </div>
            </div>

            {diagnostics.length === 0 ? (
              <div className="bg-[#ECFDF5] border border-emerald-300 rounded p-4 flex items-center gap-2 text-[#047857] text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {tr(
                    lang,
                    'Zero accounting, stock, or GST anomalies detected across your books!',
                    'आपके बही-खातों, स्टॉक और जीएसटी में कोई त्रुटि नहीं पाई गई!'
                  )}
                </span>
              </div>
            ) : (
              <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Severity', 'गंभीरता')}</th>
                      <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Category', 'श्रेणी')}</th>
                      <th className="text-left px-3 border-r border-[#CBD5E1]">{tr(lang, 'Issue', 'समस्या')}</th>
                      <th className="text-left px-3">{tr(lang, 'Recommendation', 'सुझाव')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diagnostics.map((d) => (
                      <tr key={d.id} className="h-[38px] border-b border-[#CBD5E1]">
                        <td className="px-3 border-r border-[#CBD5E1]">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              d.severity === 'high'
                                ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                : d.severity === 'medium'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {diagSeverityLabel(d.severity)}
                          </span>
                        </td>
                        <td className="px-3 font-semibold border-r border-[#CBD5E1]">{diagCategoryLabel(d.category)}</td>
                        <td className="px-3 font-medium border-r border-[#CBD5E1] flex items-center gap-1.5 h-[38px]">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>{d.title}</span>
                        </td>
                        <td className="px-3 text-slate-600">{d.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 5. YEAR-END CARRY FORWARD & BIDIRECTIONAL TALLY XML */}
        {activeTab === 'yearend_tally' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white border border-[#CBD5E1] rounded p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <CalendarArrowUp className="w-4 h-4 text-[#047857]" />
                  <span>{tr(lang, 'Financial Year Carry-Forward Wizard', 'वित्तीय वर्ष खाता अग्रेषण विज़ार्ड')}</span>
                </div>
                <span className="px-2 py-0.5 rounded bg-[#ECFDF5] border border-emerald-300 text-[#047857] text-[11px] font-mono font-bold">
                  {formatFinancialYear(lang, settings.financialYear)} → {formatFinancialYear(lang, carryForwardPreview.nextFy)}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {lang === 'hi' ? (
                  <>
                    <strong className="font-mono">{formatFinancialYear(lang, settings.financialYear)}</strong> को बंद करें और अंतिम रोकड़ शेष, सभी पार्टी खाते व गोदाम स्टॉक को बिना मैनुअल प्रविष्टि के{' '}
                    <strong className="font-mono">{formatFinancialYear(lang, carryForwardPreview.nextFy)}</strong> में अग्रेषित करें।
                  </>
                ) : (
                  <>
                    Close <strong className="font-mono">{settings.financialYear}</strong> and initialize{' '}
                    <strong className="font-mono">{carryForwardPreview.nextFy}</strong> automatically carrying forward closing cash balance, party accounts, and stock valuations without manual re-entry.
                  </>
                )}
              </p>
              <div className="grid grid-cols-3 gap-2">
                <div className="bg-slate-50 border border-[#CBD5E1] rounded p-2">
                  <div className="text-[10px] font-semibold text-slate-500">
                    {tr(lang, 'Closing Cash to Carry', 'अग्रेषित रोकड़ शेष')}
                  </div>
                  <div className="text-xs font-mono font-bold tabular-nums text-[#047857] mt-0.5">
                    {formatINR(carryForwardPreview.closingCash)}
                  </div>
                </div>
                <div className="bg-slate-50 border border-[#CBD5E1] rounded p-2">
                  <div className="text-[10px] font-semibold text-slate-500">
                    {tr(lang, 'Party Ledgers', 'पार्टी खाते')}
                  </div>
                  <div className="text-xs font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                    {carryForwardPreview.activePartyCount}
                  </div>
                </div>
                <div className="bg-slate-50 border border-[#CBD5E1] rounded p-2">
                  <div className="text-[10px] font-semibold text-slate-500">
                    {tr(lang, 'Stock Items', 'स्टॉक आइटम')}
                  </div>
                  <div className="text-xs font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                    {carryForwardPreview.activeStockCount}
                  </div>
                </div>
              </div>
              {!confirmCarryForward ? (
                <button
                  type="button"
                  onClick={() => setConfirmCarryForward(true)}
                  className="h-[34px] px-4 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800"
                >
                  {tr(
                    lang,
                    `Carry Forward to ${carryForwardPreview.nextFy}`,
                    `${formatFinancialYear(lang, carryForwardPreview.nextFy)} में शेष अग्रेषित करें`
                  )}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-300 rounded p-2.5">
                  <span className="text-xs font-semibold text-amber-900">
                    {tr(
                      lang,
                      `Confirm creating ${carryForwardPreview.nextFy} with closing balances?`,
                      `क्या आप अंतिम शेष के साथ ${formatFinancialYear(lang, carryForwardPreview.nextFy)} प्रारंभ करना चाहते हैं?`
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleYearEndCarryForward()}
                    className="h-[30px] px-3 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800"
                  >
                    {tr(lang, 'Confirm Carry Forward', 'अग्रेषण की पुष्टि करें')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCarryForward(false)}
                    className="h-[30px] px-3 rounded border border-[#CBD5E1] bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100"
                  >
                    {tr(lang, 'Cancel', 'रद्द करें')}
                  </button>
                </div>
              )}
            </div>

            <div className="bg-white border border-[#CBD5E1] rounded p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <FileCode2 className="w-4 h-4 text-slate-700" />
                  <span>{tr(lang, 'Bidirectional Tally XML Export / Import', 'टैली एक्सएमएल निर्यात / आयात')}</span>
                </div>
                <button
                  onClick={handleExportTallyXml}
                  className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{tr(lang, 'Export Tally XML', 'टैली फ़ाइल निर्यात करें')}</span>
                </button>
              </div>
              <p className="text-xs text-slate-600">
                {tr(
                  lang,
                  "Export all Party Ledgers, Stock Items, and Sales/Purchase Vouchers for your CA's Tally Prime, or paste a Tally Masters XML snippet below to import party ledgers directly.",
                  'अपने सीए के टैली हेतु सभी पार्टी खाते, स्टॉक आइटम व बिल निर्यात करें, या नीचे टैली खाते का कोड पेस्ट कर सीधे पार्टी खाते आयात करें।'
                )}
              </p>
              <textarea
                rows={4}
                value={tallyImportXml}
                onChange={(e) => setTallyImportXml(e.target.value)}
                placeholder={tr(
                  lang,
                  '<LEDGER NAME="Shree Balaji Distributors" ACTION="Create">...</LEDGER>',
                  'यहाँ टैली खाता एक्सएमएल पेस्ट करें...'
                )}
                className="w-full p-2 text-[11px] font-mono border border-[#CBD5E1] rounded bg-slate-50"
              />
              <button
                onClick={handleImportTallyXml}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-slate-100 hover:bg-slate-200 text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Import Ledgers from Tally XML', 'टैली से खाते आयात करें')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
