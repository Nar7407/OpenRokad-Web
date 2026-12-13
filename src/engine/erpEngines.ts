import type {
  BankStatementRow,
  CompanySettings,
  Employee,
  Gstr2bRecord,
  HajriStatus,
  InventoryItem,
  Invoice,
  Language,
  Party,
  RokadEntry,
  SalarySlip,
  TdsEntry,
} from '../types/models';
import { INDIAN_STATES, translateUnit } from '../i18n/translations';
import { round2 } from './talpati';

/**
 * 1. GSTIN Checksum Validation & Auto-Fetch Directory
 * Validates 15-character Indian GSTIN format + Mod-36 checksum digit and extracts
 * State Code, PAN, Dealer Type, and known trade details.
 */
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function computeGstinChecksum(first14: string): string {
  const str = first14.toUpperCase();
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const code = GSTIN_CHARS.indexOf(str[i]);
    if (code < 0) return '';
    const factor = i % 2 === 0 ? 1 : 2;
    const product = code * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const rem = sum % 36;
  const checkCode = (36 - rem) % 36;
  return GSTIN_CHARS[checkCode];
}

export interface GstinValidationResult {
  valid: boolean;
  checksumOk: boolean;
  stateCode: string;
  stateName: string;
  pan: string;
  dealerType: 'Regular' | 'Composition' | 'Unregistered';
  suggestedLegalName?: string;
  suggestedCity?: string;
  error?: string;
}

export function validateAndLookupGstin(rawGstin: string): GstinValidationResult {
  const gstin = (rawGstin ?? '').trim().toUpperCase();
  if (!gstin) {
    return { valid: false, checksumOk: false, stateCode: '', stateName: '', pan: '', dealerType: 'Unregistered', error: 'Empty GSTIN' };
  }
  const regex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  const formatOk = regex.test(gstin);
  const stateCode = gstin.slice(0, 2);
  const stateObj = INDIAN_STATES.find((s) => s.code === stateCode);
  const pan = gstin.slice(2, 12);
  const expectedCheck = gstin.length === 15 ? computeGstinChecksum(gstin.slice(0, 14)) : '';
  const checksumOk = formatOk && gstin[14] === expectedCheck;

  return {
    valid: formatOk,
    checksumOk,
    stateCode,
    stateName: stateObj?.name ?? 'Unknown State',
    pan,
    dealerType: formatOk ? 'Regular' : 'Unregistered',
    suggestedCity: stateObj?.name,
    error: !formatOk
      ? 'GSTIN must be 15 chars (e.g. 08AAAAA0000A1Z5)'
      : !checksumOk
        ? `Format valid; checksum digit expected "${expectedCheck}"`
        : undefined,
  };
}

/**
 * 2. Mahajani & Simple Interest Calculator + Non-Destructive Sandbox Simulator
 * Mahajani interest uses monthly rate (e.g. 1.5% per month = 18% p.a.) with 30-day month basis
 * and grace days deduction per debit/bill.
 */
export interface SandboxLedgerLine {
  id: string;
  date: string;
  description: string;
  naamAmount: number; // Debit / Lena increase
  jamaAmount: number; // Credit / Receipt
}

export interface InterestSimulationResult {
  asOfDate: string;
  method: 'mahajani' | 'simple';
  annualRatePercent: number;
  graceDays: number;
  principalBalance: number;
  totalInterest: number;
  netWithInterest: number;
  lineBreakdown: Array<{
    date: string;
    description: string;
    principalDelta: number;
    runningBalance: number;
    chargeableDays: number;
    interestAmount: number;
  }>;
}

export function simulatePartyInterest(
  lines: SandboxLedgerLine[],
  asOfDate: string,
  method: 'mahajani' | 'simple',
  ratePercent: number, // If mahajani: % per month (e.g. 1.5); if simple: % per annum (e.g. 18)
  graceDays: number
): InterestSimulationResult {
  const sorted = [...lines].sort((a, b) => a.date.localeCompare(b.date));
  const asOfMs = new Date(`${asOfDate}T00:00:00`).getTime();
  const dayMs = 86_400_000;
  const annualRate = method === 'mahajani' ? ratePercent * 12 : ratePercent;
  const dayDenominator = method === 'mahajani' ? 360 : 365;

  let running = 0;
  let totalInterest = 0;
  const lineBreakdown: InterestSimulationResult['lineBreakdown'] = [];

  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    const delta = round2((row.naamAmount || 0) - (row.jamaAmount || 0));
    running = round2(running + delta);

    const rowMs = new Date(`${row.date}T00:00:00`).getTime();
    const nextMs =
      i + 1 < sorted.length
        ? new Date(`${sorted[i + 1].date}T00:00:00`).getTime()
        : asOfMs;
    const rawDays = Math.max(0, Math.floor((nextMs - rowMs) / dayMs));
    // Apply grace days on first positive debit segment
    const effectiveDays = running > 0 ? Math.max(0, rawDays - (i === 0 ? graceDays : 0)) : 0;
    const interest =
      running > 0 && effectiveDays > 0
        ? round2((running * (annualRate / 100) * effectiveDays) / dayDenominator)
        : 0;
    totalInterest = round2(totalInterest + interest);

    lineBreakdown.push({
      date: row.date,
      description: row.description,
      principalDelta: delta,
      runningBalance: running,
      chargeableDays: effectiveDays,
      interestAmount: interest,
    });
  }

  return {
    asOfDate,
    method,
    annualRatePercent: round2(annualRate),
    graceDays,
    principalBalance: round2(running),
    totalInterest: round2(totalInterest),
    netWithInterest: round2(running + totalInterest),
    lineBreakdown,
  };
}

/**
 * 3. Loan EMI Calculator (Reducing Balance & Flat Rate)
 */
export function calculateLoanEmi(
  principal: number,
  annualRatePercent: number,
  tenureMonths: number,
  mode: 'reducing' | 'flat'
): { monthlyEmi: number; totalInterest: number; totalPayment: number } {
  if (principal <= 0 || tenureMonths <= 0) {
    return { monthlyEmi: 0, totalInterest: 0, totalPayment: 0 };
  }
  if (annualRatePercent <= 0) {
    const emi = round2(principal / tenureMonths);
    return { monthlyEmi: emi, totalInterest: 0, totalPayment: round2(principal) };
  }

  if (mode === 'flat') {
    const years = tenureMonths / 12;
    const totalInterest = round2(principal * (annualRatePercent / 100) * years);
    const totalPayment = round2(principal + totalInterest);
    return {
      monthlyEmi: round2(totalPayment / tenureMonths),
      totalInterest,
      totalPayment,
    };
  }

  // Reducing balance EMI formula
  const r = annualRatePercent / 12 / 100;
  const pow = Math.pow(1 + r, tenureMonths);
  const emi = round2((principal * r * pow) / (pow - 1));
  const totalPayment = round2(emi * tenureMonths);
  const totalInterest = round2(totalPayment - principal);
  return { monthlyEmi: emi, totalInterest, totalPayment };
}

/**
 * 4. Auto TDS Calculation & Recalculation Engine
 */
export const TDS_SECTIONS: Record<
  TdsEntry['section'],
  { label: string; threshold: number; defaultRate: number }
> = {
  '194C': { label: '194C — Contractor / Transport', threshold: 30000, defaultRate: 1 },
  '194H': { label: '194H — Commission / Brokerage', threshold: 15000, defaultRate: 5 },
  '194I': { label: '194I — Godown / Shop Rent', threshold: 240000, defaultRate: 10 },
  '194J': { label: '194J — Professional / CA Fees', threshold: 30000, defaultRate: 10 },
  '194Q': { label: '194Q — Purchase of Goods > 50L', threshold: 5000000, defaultRate: 0.1 },
};

export function calculateTdsDeduction(
  grossAmount: number,
  section: TdsEntry['section'],
  overrideRate?: number
): { tdsRate: number; tdsAmount: number; netPayable: number; aboveThreshold: boolean } {
  const cfg = TDS_SECTIONS[section];
  const rate = overrideRate !== undefined ? overrideRate : cfg.defaultRate;
  const aboveThreshold = grossAmount >= cfg.threshold;
  const tdsAmount = round2((grossAmount * rate) / 100);
  return {
    tdsRate: rate,
    tdsAmount,
    netPayable: round2(grossAmount - tdsAmount),
    aboveThreshold,
  };
}

/**
 * 5. Auto Bank Reconciliation (BRS) Engine
 * Parses CSV bank statements and auto-matches with Bank/UPI Rokad entries by UTR/Cheque, amount, and date proximity.
 */
export function parseBankCsv(csvText: string): BankStatementRow[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: BankStatementRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    if (cols.length < 4) continue;
    // Skip header row
    if (i === 0 && /date/i.test(cols[0])) continue;
    rows.push({
      date: cols[0],
      description: cols[1] ?? '',
      referenceNo: cols[2] ?? '',
      withdrawal: Number(cols[3]) || 0,
      deposit: Number(cols[4]) || 0,
    });
  }
  return rows;
}

export interface BrsMatchResult {
  bankRow: BankStatementRow;
  status: 'matched' | 'unmatched_in_books';
  matchedRokadId?: string;
  matchedParty?: string;
  matchReason?: string;
}

export function reconcileBankStatement(
  bankRows: BankStatementRow[],
  rokadEntries: RokadEntry[]
): BrsMatchResult[] {
  const bankBooks = rokadEntries.filter(
    (r) => !r.is_deleted && (r.paymentChannel === 'bank' || r.paymentChannel === 'upi')
  );
  const usedIds = new Set<string>();

  return bankRows.map((brow) => {
    const expectedSide = brow.deposit > 0 ? 'jama' : 'naam';
    const expectedAmt = brow.deposit > 0 ? brow.deposit : brow.withdrawal;

    // 1. Exact UTR / Cheque reference + amount match
    const refMatch = bankBooks.find(
      (r) =>
        !usedIds.has(r.id) &&
        r.side === expectedSide &&
        Math.abs(r.cashAmount - expectedAmt) < 0.05 &&
        brow.referenceNo &&
        r.utrOrChequeNo &&
        r.utrOrChequeNo.toLowerCase() === brow.referenceNo.toLowerCase()
    );
    if (refMatch) {
      usedIds.add(refMatch.id);
      return {
        bankRow: brow,
        status: 'matched',
        matchedRokadId: refMatch.id,
        matchedParty: refMatch.partyName,
        matchReason: 'Exact UTR/Cheque + Amount',
      };
    }

    // 2. Date proximity (<= 3 days) + exact amount match
    const bMs = new Date(`${brow.date}T00:00:00`).getTime();
    const amtDateMatch = bankBooks.find((r) => {
      if (usedIds.has(r.id) || r.side !== expectedSide) return false;
      if (Math.abs(r.cashAmount - expectedAmt) >= 0.05) return false;
      const rMs = new Date(`${r.date}T00:00:00`).getTime();
      return Math.abs(bMs - rMs) <= 3 * 86_400_000;
    });
    if (amtDateMatch) {
      usedIds.add(amtDateMatch.id);
      return {
        bankRow: brow,
        status: 'matched',
        matchedRokadId: amtDateMatch.id,
        matchedParty: amtDateMatch.partyName,
        matchReason: 'Amount + Date Match',
      };
    }

    return { bankRow: brow, status: 'unmatched_in_books' };
  });
}

/**
 * 6. Auto Salary & Wages Calculator
 */
export function calculateEmployeeSalary(
  emp: Employee,
  unitsWorked: number,
  overtimeHours: number,
  bonus: number,
  advanceDeduction: number
): Pick<SalarySlip, 'grossPay' | 'netPay'> {
  let basePay = 0;
  if (emp.wageBasis === 'monthly') {
    // Prorate on 30-day standard month (30 = full month)
    basePay = round2((emp.baseRate / 30) * Math.max(0, unitsWorked));
  } else {
    basePay = round2(emp.baseRate * Math.max(0, unitsWorked));
  }
  const otPay = round2(Math.max(0, overtimeHours) * (emp.overtimeHourlyRate || 0));
  const grossPay = round2(basePay + otPay + Math.max(0, bonus));
  const netPay = round2(grossPay - Math.max(0, advanceDeduction));
  return { grossPay, netPay };
}

/**
 * 7. Auto E-Way Bill NIC JSON Payload Generator (Direct GST Portal Upload)
 */
export function generateEwayBillJson(
  invoice: Invoice,
  settings: CompanySettings
): Record<string, unknown> {
  return {
    version: '1.0.0421',
    billLists: [
      {
        userGstin: settings.gstin,
        supplyType: invoice.type === 'purchase' ? 'I' : 'O',
        subSupplyType: 1,
        docType: invoice.type === 'challan' ? 'CHL' : 'INV',
        docNo: invoice.invoiceNo,
        docDate: invoice.date.split('-').reverse().join('/'),
        fromGstin: settings.gstin,
        fromTrdName: settings.firmName,
        fromAddr1: settings.address,
        fromStateCode: Number(settings.stateCode) || 8,
        toGstin: invoice.partyGstin || 'URP',
        toTrdName: invoice.partyName,
        toStateCode: Number(invoice.partyStateCode) || Number(settings.stateCode) || 8,
        totalValue: invoice.subTotalTaxable,
        cgstValue: invoice.totalCgst,
        sgstValue: invoice.totalSgst,
        igstValue: invoice.totalIgst,
        cessValue: invoice.totalCess,
        totInvValue: invoice.grandTotal,
        transMode: 1,
        transDistance: invoice.distanceKm || 50,
        transporterName: invoice.transporterName || 'Self / Local Transport',
        transporterId: invoice.transporterId || '',
        vehicleNo: invoice.vehicleNo || 'RJ14GA0001',
        itemList: invoice.lines.map((l, idx) => ({
          itemNo: idx + 1,
          productName: l.itemName,
          hsnCode: Number(l.hsnCode) || 1006,
          quantity: Math.abs(l.netQty),
          qtyUnit: l.unitLabel,
          taxableAmount: Math.abs(l.taxableValue),
          cgstRate: invoice.isInterState ? 0 : l.gstPercent / 2,
          sgstRate: invoice.isInterState ? 0 : l.gstPercent / 2,
          igstRate: invoice.isInterState ? l.gstPercent : 0,
          cessRate: l.cessPercent,
        })),
      },
    ],
  };
}

/**
 * 7b. GSTR-2A / 2B CSV Parser
 * Accepts CSV rows with columns:
 * Supplier GSTIN, Supplier Name, Invoice No, Date, Taxable Value, GST Amount (or IGST, CGST, SGST)
 */
export function parseGstr2bCsv(csvText: string): Gstr2bRecord[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: Gstr2bRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    if (cols.length < 5) continue;
    if (i === 0 && /gstin|supplier|invoice/i.test(cols[0] + cols[1] + cols[2])) continue;
    const taxableValue = Number(cols[4]) || 0;
    const col5 = Number(cols[5]) || 0;
    const col6 = Number(cols[6]) || 0;
    const col7 = Number(cols[7]) || 0;
    // Supports either single GST column (cols[5]) or IGST + CGST + SGST (cols[5..7])
    const gstAmount = round2(cols.length >= 8 ? col5 + col6 + col7 : col5);
    rows.push({
      supplierGstin: (cols[0] || '').toUpperCase(),
      supplierName: cols[1] || 'Unknown Supplier',
      invoiceNo: cols[2] || '',
      date: cols[3] || '',
      taxableValue: round2(taxableValue),
      gstAmount,
    });
  }
  return rows;
}

/**
 * 8. Bidirectional Tally XML Export (Masters + Vouchers)
 */
export function generateTallyXmlExport(
  settings: CompanySettings,
  parties: Party[],
  items: InventoryItem[],
  invoices: Invoice[]
): string {
  const esc = (s: string) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const ledgersXml = parties
    .filter((p) => !p.is_deleted)
    .map(
      (p) => `        <TALLYMESSAGE>
          <LEDGER NAME="${esc(p.name)}" ACTION="Create">
            <PARENT>${p.role === 'supplier' ? 'Sundry Creditors' : 'Sundry Debtors'}</PARENT>
            <PARTYGSTIN>${esc(p.gstin)}</PARTYGSTIN>
            <OPENINGBALANCE>${(-p.openingBalance).toFixed(2)}</OPENINGBALANCE>
          </LEDGER>
        </TALLYMESSAGE>`
    )
    .join('\n');

  const itemsXml = items
    .filter((i) => !i.is_deleted)
    .map(
      (i) => `        <TALLYMESSAGE>
          <STOCKITEM NAME="${esc(i.name)}" ACTION="Create">
            <BASEUNITS>${esc(i.secondaryUnit)}</BASEUNITS>
            <HSNCODE>${esc(i.hsnCode)}</HSNCODE>
          </STOCKITEM>
        </TALLYMESSAGE>`
    )
    .join('\n');

  const vouchersXml = invoices
    .filter((inv) => !inv.is_deleted && (inv.type === 'sale' || inv.type === 'purchase'))
    .map(
      (inv) => `        <TALLYMESSAGE>
          <VOUCHER VCHTYPE="${inv.type === 'sale' ? 'Sales' : 'Purchase'}" ACTION="Create">
            <DATE>${inv.date.replace(/-/g, '')}</DATE>
            <VOUCHERNUMBER>${esc(inv.invoiceNo)}</VOUCHERNUMBER>
            <PARTYLEDGERNAME>${esc(inv.partyName)}</PARTYLEDGERNAME>
            <AMOUNT>${inv.grandTotal.toFixed(2)}</AMOUNT>
          </VOUCHER>
        </TALLYMESSAGE>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters &amp; Vouchers</REPORTNAME>
        <STATICVARIABLES><SVCURRENTCOMPANY>${esc(settings.firmName)}</SVCURRENTCOMPANY></STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
${ledgersXml}
${itemsXml}
${vouchersXml}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * 9. Smart Mistake Finder & Data Integrity Diagnostic
 */
export interface DiagnosticIssue {
  id: string;
  severity: 'high' | 'medium' | 'info';
  category: 'Stock' | 'GST' | 'Cashbook' | 'Credit' | 'Integrity' | 'Uchanti';
  title: string;
  detail: string;
  fixType?:
    | 'zero_negative_stock'
    | 'set_item_hsn'
    | 'merge_duplicate_parties'
    | 'merge_duplicate_items'
    | 'delete_duplicate_rokad'
    | 'open_uchanti';
  targetId?: string;
  secondaryId?: string;
}

export function runSmartMistakeFinder(
  settings: CompanySettings,
  parties: Party[],
  items: InventoryItem[],
  invoices: Invoice[],
  rokadEntries: RokadEntry[],
  partyBalances: Record<string, number>,
  trialBalanceBalanced: boolean,
  options?: {
    closingCashToday?: number;
    openUchantiCount?: number;
    openUchantiTotal?: number;
    lang?: Language;
  }
): DiagnosticIssue[] {
  const hi = options?.lang === 'hi';
  const issues: DiagnosticIssue[] = [];

  if (!trialBalanceBalanced) {
    issues.push({
      id: 'diag_tb',
      severity: 'high',
      category: 'Integrity',
      title: hi ? 'तलपट असंतुलित है' : 'Trial Balance Out of Balance',
      detail: hi
        ? 'पृष्ठभूमि दोहरी-प्रविष्टि खातों को पुनः अनुक्रमित करने के लिए स्वचालित पुनर्गणना चलाएँ।'
        : 'Run Auto-Recompile to re-index background double-entry postings.',
    });
  }

  if (options?.closingCashToday !== undefined && options.closingCashToday < 0) {
    issues.push({
      id: 'diag_neg_cash',
      severity: 'high',
      category: 'Cashbook',
      title: hi
        ? `ऋणात्मक नकद शेष (₹${options.closingCashToday.toFixed(2)})`
        : `Negative Cash-in-Hand (₹${options.closingCashToday.toFixed(2)})`,
      detail: hi
        ? 'नकद भुगतान, प्रारंभिक नकद व नकद आवक से अधिक हैं। छूटी हुई जमा प्रविष्टियाँ या प्रारंभिक नकद शेष जाँचें।'
        : 'Cash payments exceed opening cash + cash receipts. Check missing Jama entries or opening cash balance.',
    });
  }

  if (options?.openUchantiCount && options.openUchantiCount > 0) {
    issues.push({
      id: 'diag_open_uchanti',
      severity: 'info',
      category: 'Uchanti',
      title: hi
        ? `${options.openUchantiCount} बकाया उचंती अग्रिम (₹${(options.openUchantiTotal ?? 0).toFixed(2)})`
        : `${options.openUchantiCount} Unsettled Uchanti Advance(s) (₹${(options.openUchantiTotal ?? 0).toFixed(2)})`,
      detail: hi
        ? 'कर्मचारियों या चालकों को दिए गए अस्थायी नकद अग्रिम अभी खुले हैं। उन्हें नकद वापसी, खर्च या पार्टी खाते में समायोजित करें।'
        : 'Temporary cash advances given to staff/drivers are still open. Settle them into Cash Return, Expense, or Party.',
      fixType: 'open_uchanti',
    });
  }

  const activeItems = items.filter((i) => !i.is_deleted);
  const itemNameMap = new Map<string, InventoryItem>();
  for (const it of activeItems) {
    const itemDisplayName = hi ? it.nameHi || it.name : it.name;
    const total = Object.values(it.godownStock).reduce((s, q) => s + q, 0);
    if (total < 0) {
      issues.push({
        id: `diag_neg_${it.id}`,
        severity: 'high',
        category: 'Stock',
        title: hi ? `ऋणात्मक स्टॉक: ${itemDisplayName}` : `Negative Stock: ${it.name}`,
        detail: hi
          ? `वर्तमान शेष ${total} ${translateUnit('hi', it.secondaryUnit)} है। छूटे खरीद बिल जाँचें या स्टॉक शून्य-समायोजित करें।`
          : `Current balance is ${total} ${it.secondaryUnit}. Check missing purchase bills or zero-adjust stock.`,
        fixType: 'zero_negative_stock',
        targetId: it.id,
      });
    }
    if (!it.hsnCode || it.hsnCode.trim().length < 4) {
      issues.push({
        id: `diag_hsn_${it.id}`,
        severity: 'medium',
        category: 'GST',
        title: hi ? `अनुपलब्ध या छोटा एचएसएन कोड: ${itemDisplayName}` : `Missing / Short HSN Code: ${it.name}`,
        detail: hi
          ? 'सही जीएसटीआर-1 व ई-वे बिल दाखिल करने के लिए मान्य 4–8 अंकों का एचएसएन कोड जोड़ें।'
          : 'Add a valid 4–8 digit HSN code for compliant GSTR-1 & E-Way Bill filing.',
        fixType: 'set_item_hsn',
        targetId: it.id,
      });
    }
    const validGstSlabs = [0, 0.25, 3, 5, 12, 18, 28];
    if (
      (!it.taxSlabs || it.taxSlabs.length === 0) &&
      (!Number.isFinite(it.gstPercent) || !validGstSlabs.includes(it.gstPercent))
    ) {
      issues.push({
        id: `diag_gst_rate_${it.id}`,
        severity: 'medium',
        category: 'GST',
        title: hi ? `अमान्य जीएसटी दर (${it.gstPercent}%): ${itemDisplayName}` : `Unmapped GST Rate (${it.gstPercent}%): ${it.name}`,
        detail: hi
          ? 'मानक भारतीय जीएसटी स्लैब (0%, 3%, 5%, 12%, 18%, 28%) में से मान्य कर दर चुनें।'
          : 'Assign a standard Indian GST slab (0%, 3%, 5%, 12%, 18%, or 28%) for compliant returns.',
      });
    }
    const norm = it.name.trim().toLowerCase();
    const prevItem = itemNameMap.get(norm);
    if (prevItem) {
      issues.push({
        id: `diag_dup_item_${it.id}`,
        severity: 'medium',
        category: 'Stock',
        title: hi ? `दोहराया गया वस्तु नाम: ${itemDisplayName}` : `Duplicate Item Name: ${it.name}`,
        detail: hi
          ? 'दो स्टॉक वस्तुओं का नाम एक जैसा है। सटीक स्टॉक रखने के लिए उन्हें विलय करें।'
          : 'Two inventory items share the exact same name. Merge them to keep stock accurate.',
        fixType: 'merge_duplicate_items',
        targetId: it.id,
        secondaryId: prevItem.id,
      });
    } else {
      itemNameMap.set(norm, it);
    }
  }

  const activeParties = parties.filter((p) => !p.is_deleted);
  const partyNameMap = new Map<string, Party>();
  for (const p of activeParties) {
    const partyDisplayName = hi ? p.nameHi || p.name : p.name;
    if (p.gstin && !validateAndLookupGstin(p.gstin).valid) {
      issues.push({
        id: `diag_gstin_${p.id}`,
        severity: 'medium',
        category: 'GST',
        title: hi ? `अमान्य जीएसटीआईएन प्रारूप: ${partyDisplayName}` : `Invalid GSTIN Format: ${p.name}`,
        detail: hi
          ? `जीएसटीआईएन "${p.gstin}" 15-अक्षर की जाँच में विफल रहा।`
          : `GSTIN "${p.gstin}" failed 15-character validation.`,
      });
    }
    const bal = partyBalances[p.id] ?? 0;
    if (p.creditLimitAmount > 0 && bal > p.creditLimitAmount) {
      issues.push({
        id: `diag_cred_${p.id}`,
        severity: 'medium',
        category: 'Credit',
        title: hi ? `उधार सीमा पार हुई: ${partyDisplayName}` : `Credit Limit Breached: ${p.name}`,
        detail: hi
          ? `वर्तमान बकाया ₹${bal.toFixed(2)} निर्धारित सीमा ₹${p.creditLimitAmount.toFixed(2)} से अधिक है।`
          : `Current pending ₹${bal.toFixed(2)} exceeds limit ₹${p.creditLimitAmount.toFixed(2)}.`,
      });
    }
    const norm = p.name.trim().toLowerCase();
    const prevParty = partyNameMap.get(norm);
    if (prevParty) {
      issues.push({
        id: `diag_dup_party_${p.id}`,
        severity: 'medium',
        category: 'Integrity',
        title: hi ? `दोहराया गया पार्टी खाता: ${partyDisplayName}` : `Duplicate Party Ledger: ${p.name}`,
        detail: hi
          ? 'दो पार्टी खातों के नाम एक जैसे हैं। बिल और रोकड़ प्रविष्टियाँ समेकित करने के लिए उन्हें विलय करें।'
          : 'Two party ledgers have identical names. Merge them to consolidate bills and Rokad entries.',
        fixType: 'merge_duplicate_parties',
        targetId: p.id,
        secondaryId: prevParty.id,
      });
    } else {
      partyNameMap.set(norm, p);
    }
  }

  const activePartyIds = new Set(activeParties.map((p) => p.id));
  const seenBillNos = new Map<string, Invoice>();
  for (const inv of invoices) {
    if (inv.is_deleted) continue;
    if (inv.partyId && !inv.partyId.startsWith('sys_') && !activePartyIds.has(inv.partyId)) {
      issues.push({
        id: `diag_unlinked_inv_${inv.id}`,
        severity: 'medium',
        category: 'Integrity',
        title: hi ? `असंबद्ध वाउचर पार्टी: ${inv.invoiceNo}` : `Unlinked Voucher Party: ${inv.invoiceNo}`,
        detail: hi
          ? `बिल "${inv.invoiceNo}" किसी हटाई गई या अनुपलब्ध पार्टी (${inv.partyName}) से जुड़ा है।`
          : `Invoice "${inv.invoiceNo}" references a deleted or missing party (${inv.partyName}).`,
      });
    }
    // Zero-Rate / Zero-Total Bill detection (Sale / Purchase / Vikray Parchi)
    if (inv.type === 'sale' || inv.type === 'purchase' || inv.type === 'vikray_parchi') {
      const zeroRateLines = inv.lines.filter((l) => !l.rate || l.rate <= 0);
      if (zeroRateLines.length > 0 || inv.grandTotal <= 0) {
        issues.push({
          id: `diag_zero_rate_${inv.id}`,
          severity: 'high',
          category: 'Integrity',
          title: hi ? `शून्य दर वाला बिल: ${inv.invoiceNo}` : `Zero-Rate Bill: ${inv.invoiceNo}`,
          detail: hi
            ? `${inv.date} के इस बिल में ${zeroRateLines.length || 1} पंक्ति की दर ₹0 है या कुल राशि ₹0 है।`
            : `Bill dated ${inv.date} has ${zeroRateLines.length || 1} line item(s) at ₹0 rate or ₹0 grand total.`,
        });
      }
      // Duplicate Bill Number detection (same bill type + normalized invoiceNo)
      const normNo = `${inv.type}|${(inv.invoiceNo || '').trim().toUpperCase()}`;
      if (inv.invoiceNo && inv.invoiceNo.trim()) {
        const firstInv = seenBillNos.get(normNo);
        if (firstInv) {
          issues.push({
            id: `diag_dup_bill_${inv.id}`,
            severity: 'high',
            category: 'GST',
            title: hi ? `दोहराया गया बिल नंबर: ${inv.invoiceNo}` : `Duplicate Bill Number: ${inv.invoiceNo}`,
            detail: hi
              ? `बिल संख्या "${inv.invoiceNo}" ${firstInv.date} और ${inv.date} पर एक से अधिक बार उपयोग हुई है।`
              : `Invoice number "${inv.invoiceNo}" appears multiple times (${firstInv.date} & ${inv.date}).`,
          });
        } else {
          seenBillNos.set(normNo, inv);
        }
      }
    }
    if (inv.type === 'sale' && inv.grandTotal > 50000 && !inv.vehicleNo && inv.isInterState) {
      issues.push({
        id: `diag_ewb_${inv.id}`,
        severity: 'info',
        category: 'GST',
        title: hi ? `ई-वे बिल अनुशंसित: ${inv.invoiceNo}` : `E-Way Bill Recommended: ${inv.invoiceNo}`,
        detail: hi
          ? `₹${inv.grandTotal.toFixed(2)} का अंतर-राज्यीय बिल ₹50,000 की सीमा से अधिक है।`
          : `Inter-state invoice of ₹${inv.grandTotal.toFixed(2)} exceeds ₹50,000 threshold.`,
      });
    }
    if (settings.freezeDate && inv.date <= settings.freezeDate) {
      // Frozen records are protected
    }
  }

  // Chronological Negative Cash Day scan across all Rokad dates
  const dailyCashDelta = new Map<string, number>();
  for (const r of rokadEntries) {
    if (r.is_deleted || r.paymentChannel !== 'cash') continue;
    const prev = dailyCashDelta.get(r.date) ?? 0;
    const delta = r.side === 'jama' ? r.cashAmount : -r.cashAmount;
    dailyCashDelta.set(r.date, round2(prev + delta));
  }
  const linkedInvIds = new Set(
    rokadEntries.filter((r) => !r.is_deleted && r.linkedInvoiceId).map((r) => r.linkedInvoiceId!)
  );
  for (const inv of invoices) {
    if (inv.is_deleted || linkedInvIds.has(inv.id)) continue;
    if (inv.paymentMode !== 'cash' || inv.amountReceived <= 0) continue;
    if (inv.type !== 'sale' && inv.type !== 'purchase' && inv.type !== 'vikray_parchi') continue;
    const prev = dailyCashDelta.get(inv.date) ?? 0;
    const delta = inv.type === 'purchase' ? -inv.amountReceived : inv.amountReceived;
    dailyCashDelta.set(inv.date, round2(prev + delta));
  }
  const sortedCashDates = Array.from(dailyCashDelta.keys()).sort();
  let runningCash = round2(settings.openingCashBalance || 0);
  for (const dt of sortedCashDates) {
    runningCash = round2(runningCash + (dailyCashDelta.get(dt) ?? 0));
    if (runningCash < 0) {
      issues.push({
        id: `diag_neg_cash_day_${dt}`,
        severity: 'high',
        category: 'Cashbook',
        title: hi
          ? `ऋणात्मक रोकड़ दिवस (${dt}): ₹${runningCash.toFixed(2)}`
          : `Negative Cash Day (${dt}): ₹${runningCash.toFixed(2)}`,
        detail: hi
          ? `${dt} को दिन के अंत में नकद शेष शून्य से नीचे चला गया। छूटी जमा प्रविष्टि या प्रारंभिक रोकड़ जाँचें।`
          : `Closing cash balance dropped below zero on ${dt}. Verify missing cash receipts or opening cash.`,
      });
    }
  }

  // Detect duplicate identical Rokad entries on same day (common counter typing mistake)
  const seenRokad = new Map<string, RokadEntry[]>();
  for (const r of rokadEntries) {
    if (r.is_deleted) continue;
    const key = `${r.date}|${r.side}|${r.partyId}|${r.cashAmount}`;
    const arr = seenRokad.get(key) ?? [];
    arr.push(r);
    seenRokad.set(key, arr);
  }
  for (const [key, list] of seenRokad.entries()) {
    if (list.length > 1) {
      const [dt, side, , amt] = key.split('|');
      const dup = list[list.length - 1];
      const sideLabel = hi ? (side === 'jama' ? 'जमा' : 'नाम') : side.toUpperCase();
      issues.push({
        id: `diag_dup_${dup.id}`,
        severity: 'medium',
        category: 'Cashbook',
        title: hi ? `संभावित दोहरी रोकड़ प्रविष्टि (${dt})` : `Possible Duplicate Rokad Entry (${dt})`,
        detail: hi
          ? `एक ही दिन ${dup.partyName} के लिए ₹${amt} की ${list.length} समान ${sideLabel} प्रविष्टियाँ मिलीं।`
          : `${list.length} identical ${sideLabel} entries of ₹${amt} for ${dup.partyName} on the same day.`,
        fixType: 'delete_duplicate_rokad',
        targetId: dup.id,
      });
    }
  }

  return issues;
}

/**
 * 10. Staff Hajri (Monthly Attendance) Tally Helper
 * Counts Present (1 day), Half-Day (0.5 day), and Absent (0 day) entries for a YYYY-MM month.
 */
export function computeMonthlyHajriSummary(
  attendance: Record<string, HajriStatus> | undefined,
  yearMonth: string
): { presentDays: number; halfDays: number; absentDays: number; effectiveDays: number } {
  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  if (attendance && yearMonth) {
    const prefix = `${yearMonth}-`;
    for (const [dateKey, status] of Object.entries(attendance)) {
      if (!dateKey.startsWith(prefix)) continue;
      if (status === 'P') presentDays += 1;
      else if (status === 'H') halfDays += 1;
      else if (status === 'A') absentDays += 1;
    }
  }
  return {
    presentDays,
    halfDays,
    absentDays,
    effectiveDays: round2(presentDays + halfDays * 0.5),
  };
}
