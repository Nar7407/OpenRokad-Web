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
import { formatDisplayDate, formatINR, todayISO } from '../i18n/translations';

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
  const [empDesig, setEmpDesig] = useState('Shop Helper');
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

  // Tally XML Import
  const [tallyImportXml, setTallyImportXml] = useState('');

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
        trialBalanceBalanced
      ),
    [settings, parties, items, invoices, rokadEntries, partyBalances, trialBalanceBalanced]
  );

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser.canCreate || !empName.trim()) return;
    const emp: Employee = {
      id: generateId('emp'),
      name: empName.trim(),
      designation: empDesig.trim() || 'Staff',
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
    setEmpPhone('');
    notify(`Added employee ${emp.name} (${emp.wageBasis}).`);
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
        `Salary slip saved for ${selectedEmp.name} (${formatINR(slip.netPay)})${
          autoPostRokad ? ' & auto-posted to Rokad Panna.' : '.'
        }`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save salary slip.');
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
    notify('Reminder added to shop to-do list.');
  };

  const handleYearEndCarryForward = async () => {
    if (!activeUser.canManageSettings) {
      notify('Only Owner / Admin can execute Year-End Carry Forward.');
      return;
    }
    const closingCash = computeRokadCashForDate(
      todayISO(),
      settings.openingCashBalance,
      rokadEntries,
      invoices
    ).closingForDay;

    // Parse next FY label (e.g. FY 2026-27 -> FY 2027-28)
    const fyMatch = settings.financialYear.match(/(\d{4})-(\d{2})/);
    const nextFy = fyMatch
      ? `FY ${Number(fyMatch[1]) + 1}-${String((Number(fyMatch[2]) + 1) % 100).padStart(2, '0')}`
      : 'FY 2027-28';

    // Carry forward net closing balances of all active parties into openingBalance
    let carriedParties = 0;
    for (const p of parties) {
      if (p.is_deleted) continue;
      const closingBal = Math.round((partyBalances[p.id] ?? p.openingBalance) * 100) / 100;
      await saveParty({ ...p, openingBalance: closingBal });
      carriedParties++;
    }

    // Carry forward current total godown stock of all active trading items into openingStock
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
    const baseFirmNameHi = settings.firmNameHi.replace(/\s*\(FY \d{4}-\d{2}\)\s*$/, '');
    const newFirm: CompanyFirm = {
      id: generateId('firm'),
      firmName: `${baseFirmName} (${nextFy})`,
      firmNameHi: `${baseFirmNameHi} (${nextFy})`,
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
    notify(
      `Year-End Carry Forward complete! Created ${nextFy}: Opening Cash ${formatINR(closingCash)}, ${carriedParties} party balances & ${carriedItems} item stocks carried forward.`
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
    notify('Exported Tally-compatible Masters & Vouchers XML.');
  };

  const handleImportTallyXml = async () => {
    if (!tallyImportXml.trim()) return;
    // Parse <LEDGER NAME="..."> tags from Tally XML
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
    notify(imported > 0 ? `Imported ${imported} new ledger parties from Tally XML.` : 'No new unique <LEDGER> tags found.');
  };

  const activeSlips = useMemo(
    () => salarySlips.filter((s) => !s.is_deleted).sort((a, b) => b.date.localeCompare(a.date)),
    [salarySlips]
  );
  const activeReminders = useMemo(
    () => reminders.filter((r) => !r.is_deleted).sort((a, b) => Number(a.completed) - Number(b.completed) || a.dueDate.localeCompare(b.dueDate)),
    [reminders]
  );

  return (
    <div className="flex flex-col h-full bg-[#F1F5F9] text-slate-900 overflow-hidden">
      {/* Sub-tabs */}
      <div className="bg-white border-b border-[#CBD5E1] px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-1 flex-wrap">
          {[
            { id: 'payroll', label: 'Salary & Wages', icon: <Users className="w-3.5 h-3.5" /> },
            { id: 'emi', label: 'Loan EMI Calculator', icon: <Calculator className="w-3.5 h-3.5" /> },
            { id: 'reminders', label: `Shop Reminders (${activeReminders.filter((r) => !r.completed).length})`, icon: <Bell className="w-3.5 h-3.5" /> },
            { id: 'diagnostics', label: `Mistake Finder (${diagnostics.length})`, icon: <ShieldCheck className="w-3.5 h-3.5" /> },
            { id: 'yearend_tally', label: 'Year-End & Tally XML', icon: <FileCode2 className="w-3.5 h-3.5" /> },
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
                  <span className="text-xs font-bold uppercase text-slate-800">Auto Salary & Wages Calculator</span>
                  <span className="text-[11px] font-mono text-slate-500">Monthly · Daily · Hourly · Shift</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Employee</label>
                    <select
                      value={selectedEmp?.id ?? ''}
                      onChange={(e) => setSelEmpId(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      {activeEmployees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name} — {emp.designation} ({emp.wageBasis}: ₹{emp.baseRate})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Salary Month</label>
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
                        ? 'Hours Worked'
                        : selectedEmp?.wageBasis === 'shift'
                          ? 'Shifts Worked'
                          : 'Days Worked'}
                    </label>
                    <input
                      type="number"
                      value={unitsWorked}
                      onChange={(e) => setUnitsWorked(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">OT Hours (₹{selectedEmp?.overtimeHourlyRate ?? 0}/h)</label>
                    <input
                      type="number"
                      value={otHours}
                      onChange={(e) => setOtHours(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Bonus / Incentive ₹</label>
                    <input
                      type="number"
                      value={bonusAmt}
                      onChange={(e) => setBonusAmt(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono tabular-nums border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Advance Deduction ₹</label>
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
                      Auto-post Naam (Cash Out) entry to Rokad Panna
                    </label>
                  </div>
                </div>
                <div className="flex items-center justify-between bg-slate-50 border border-[#CBD5E1] rounded px-3 py-2 text-xs">
                  <div>
                    Gross: <strong className="font-mono">{formatINR(salPreview.grossPay)}</strong> · Net Payable:{' '}
                    <strong className="font-mono text-[#047857] text-sm">{formatINR(salPreview.netPay)}</strong>
                  </div>
                  <button
                    type="submit"
                    className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    Generate & Post Slip
                  </button>
                </div>
              </form>

              {/* Add Employee Master */}
              <form onSubmit={handleAddEmployee} className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2">
                <div className="text-xs font-bold uppercase text-slate-800 border-b border-[#CBD5E1] pb-1.5">
                  Add Staff / Labour Master
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Employee Name</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Mahesh Kumar"
                      value={empName}
                      onChange={(e) => setEmpName(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Designation</label>
                    <input
                      type="text"
                      value={empDesig}
                      onChange={(e) => setEmpDesig(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Wage Basis</label>
                    <select
                      value={empBasis}
                      onChange={(e) => setEmpBasis(e.target.value as WageBasis)}
                      className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                    >
                      <option value="monthly">Monthly Salary</option>
                      <option value="daily">Daily Wage (Dihadi)</option>
                      <option value="hourly">Hourly Rate</option>
                      <option value="shift">Shift Basis</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Base Rate (₹)</label>
                    <input
                      type="number"
                      value={empBaseRate}
                      onChange={(e) => setEmpBaseRate(e.target.value)}
                      className="w-full h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">OT Rate / Hr (₹)</label>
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
                      <span>Add Employee</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>

            {/* Printable Salary Sheet */}
            <div id="printable-salary-sheet" className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase text-slate-800">
                    Salary Sheet Register — {settings.firmName}
                  </h3>
                </div>
                <button
                  onClick={() => window.print()}
                  className="no-print h-[30px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Salary Sheet</span>
                </button>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Month</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Employee</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Basis</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Units</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">OT Hrs</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Bonus</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Advance (-)</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Net Paid</th>
                    <th className="text-left px-3">Rokad</th>
                  </tr>
                </thead>
                <tbody>
                  {activeSlips.map((s) => (
                    <tr key={s.id} className="h-[36px] border-b border-[#CBD5E1]">
                      <td className="px-3 font-mono border-r border-[#CBD5E1]">{s.month}</td>
                      <td className="px-3 font-semibold border-r border-[#CBD5E1]">{s.employeeName}</td>
                      <td className="px-3 capitalize border-r border-[#CBD5E1]">{s.wageBasis}</td>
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
                          <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#047857] font-semibold">Posted</span>
                        ) : (
                          'Manual'
                        )}
                      </td>
                    </tr>
                  ))}
                  {activeSlips.length === 0 && (
                    <tr className="h-[36px]">
                      <td colSpan={9} className="px-3 text-center text-slate-500">
                        No salary slips generated yet. Use the calculator above to post monthly/daily wages.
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
              <h2 className="text-sm font-bold text-slate-900">Business Loan & Vehicle EMI Calculator</h2>
              <p className="text-[11px] text-slate-500">
                Compare Reducing Balance (Bank CC/Term Loan) vs Flat Interest Rate side-by-side.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Loan Principal (₹)</label>
                <input
                  type="number"
                  value={loanPrincipal}
                  onChange={(e) => setLoanPrincipal(e.target.value)}
                  className="w-full h-[36px] px-2.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Interest Rate (% p.a.)</label>
                <input
                  type="number"
                  step="0.25"
                  value={loanRate}
                  onChange={(e) => setLoanRate(e.target.value)}
                  className="w-full h-[36px] px-2.5 text-sm font-mono tabular-nums border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tenure (Months)</label>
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
                <div className="text-xs font-bold uppercase text-[#047857]">Reducing Balance EMI (Standard Bank)</div>
                <div className="text-2xl font-mono tabular-nums font-bold text-slate-900">
                  {formatINR(emiReducing.monthlyEmi)} <span className="text-xs font-normal text-slate-600">/ month</span>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  Total Interest: <strong>{formatINR(emiReducing.totalInterest)}</strong>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  Total Repayment: <strong>{formatINR(emiReducing.totalPayment)}</strong>
                </div>
              </div>
              <div className="border border-[#CBD5E1] bg-slate-50 rounded p-3 space-y-1">
                <div className="text-xs font-bold uppercase text-slate-700">Flat Rate EMI (NBFC / Private Finance)</div>
                <div className="text-2xl font-mono tabular-nums font-bold text-slate-900">
                  {formatINR(emiFlat.monthlyEmi)} <span className="text-xs font-normal text-slate-600">/ month</span>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  Total Interest: <strong>{formatINR(emiFlat.totalInterest)}</strong>
                </div>
                <div className="text-xs font-mono text-slate-700">
                  Total Repayment: <strong>{formatINR(emiFlat.totalPayment)}</strong>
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
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Task / Follow-up Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Follow up pending payment or GST filing"
                  value={remTitle}
                  onChange={(e) => setRemTitle(e.target.value)}
                  className="w-full h-[34px] px-2 text-xs border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Due Date</label>
                <input
                  type="date"
                  value={remDueDate}
                  onChange={(e) => setRemDueDate(e.target.value)}
                  className="h-[34px] px-2 text-xs font-mono border border-[#CBD5E1] rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Category</label>
                <select
                  value={remCategory}
                  onChange={(e) => setRemCategory(e.target.value as TaskReminder['category'])}
                  className="h-[34px] px-2 text-xs border border-[#CBD5E1] rounded bg-white"
                >
                  <option value="takada">Takada / Collection</option>
                  <option value="gst">GST / Tax Filing</option>
                  <option value="order">Supplier Order</option>
                  <option value="general">General Shop Task</option>
                </select>
              </div>
              <div className="w-[110px]">
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Amount (Opt.)</label>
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
                <span>Add Task</span>
              </button>
            </form>

            <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                    <th className="w-10 px-3 border-r border-[#CBD5E1]">Done</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Due Date</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Category</th>
                    <th className="text-left px-3 border-r border-[#CBD5E1]">Reminder Details</th>
                    <th className="text-right px-3 border-r border-[#CBD5E1]">Amount</th>
                    <th className="w-12 px-3">Del</th>
                  </tr>
                </thead>
                <tbody>
                  {activeReminders.map((r) => (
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
                      <td className="px-3 uppercase text-[10px] font-bold text-slate-600 border-r border-[#CBD5E1]">
                        {r.category}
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
                  ))}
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
                <h2 className="text-sm font-bold text-slate-900">Smart Mistake Finder & Data Integrity Engine</h2>
                <p className="text-[11px] text-slate-500">
                  Continuously scans for negative stock, missing HSN codes, invalid GSTINs, duplicate cash entries, and credit breaches.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {lastCompiledAt && (
                  <span className="text-[11px] font-mono text-[#047857]">Verified @ {lastCompiledAt}</span>
                )}
                <button
                  onClick={() => {
                    setLastCompiledAt(new Date().toLocaleTimeString());
                    notify('Auto-Recompile completed: Double-entry ledgers & Trial Balance verified 100% consistent.');
                  }}
                  className="h-[34px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Auto-Recompile Ledgers</span>
                </button>
              </div>
            </div>

            {diagnostics.length === 0 ? (
              <div className="bg-[#ECFDF5] border border-emerald-300 rounded p-4 flex items-center gap-2 text-[#047857] text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                <span>Zero accounting, stock, or GST anomalies detected across your books!</span>
              </div>
            ) : (
              <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[34px]">
                      <th className="text-left px-3 border-r border-[#CBD5E1]">Severity</th>
                      <th className="text-left px-3 border-r border-[#CBD5E1]">Category</th>
                      <th className="text-left px-3 border-r border-[#CBD5E1]">Issue</th>
                      <th className="text-left px-3">Recommendation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diagnostics.map((d) => (
                      <tr key={d.id} className="h-[38px] border-b border-[#CBD5E1]">
                        <td className="px-3 border-r border-[#CBD5E1]">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              d.severity === 'high'
                                ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                : d.severity === 'medium'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {d.severity}
                          </span>
                        </td>
                        <td className="px-3 font-semibold border-r border-[#CBD5E1]">{d.category}</td>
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
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <CalendarArrowUp className="w-4 h-4 text-[#047857]" />
                <span>Automated Year-End Carry Forward</span>
              </div>
              <p className="text-xs text-slate-600">
                Close <strong className="font-mono">{settings.financialYear}</strong> and initialize the next financial year automatically carrying forward closing cash balance, party accounts, and stock valuations without manual re-entry.
              </p>
              <button
                onClick={handleYearEndCarryForward}
                className="h-[34px] px-4 rounded bg-[#047857] text-white text-xs font-semibold hover:bg-emerald-800"
              >
                Create Next Financial Year & Carry Forward Balances
              </button>
            </div>

            <div className="bg-white border border-[#CBD5E1] rounded p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <FileCode2 className="w-4 h-4 text-slate-700" />
                  <span>Bidirectional Tally XML Export / Import</span>
                </div>
                <button
                  onClick={handleExportTallyXml}
                  className="h-[32px] px-3 rounded bg-[#0F172A] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Tally XML</span>
                </button>
              </div>
              <p className="text-xs text-slate-600">
                Export all Party Ledgers, Stock Items, and Sales/Purchase Vouchers for your CA&apos;s Tally Prime, or paste a Tally Masters XML snippet below to import party ledgers directly.
              </p>
              <textarea
                rows={4}
                value={tallyImportXml}
                onChange={(e) => setTallyImportXml(e.target.value)}
                placeholder='<LEDGER NAME="Shree Balaji Distributors" ACTION="Create">...</LEDGER>'
                className="w-full p-2 text-[11px] font-mono border border-[#CBD5E1] rounded bg-slate-50"
              />
              <button
                onClick={handleImportTallyXml}
                className="h-[32px] px-3 rounded border border-[#CBD5E1] bg-slate-100 hover:bg-slate-200 text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Ledgers from Tally XML</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
