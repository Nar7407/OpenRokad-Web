import type { Invoice, Language, Party, RokadEntry } from '../types/models';
import { formatDisplayDate, formatINR } from '../i18n/translations';
import { round2 } from '../engine/talpati';

export type FardiBillKind = 'OPENING' | 'SALE' | 'BYAJ_DEBIT';

export interface FifoBillAgingItem {
  id: string;
  kind: FardiBillKind;
  voucherNo: string;
  billDate: string;
  dueDate: string;
  originalAmount: number;
  settledAmount: number;
  pendingAmount: number;
  totalDays: number;
  overdueDays: number;
  chargeableDays: number;
  monthlyRate: number;
  byajAmount: number;
}

export interface TakadaByajPartyReport {
  party: Party;
  areaOrRoute: string;
  creditDays: number;
  effectiveMonthlyRate: number;
  totalReceivable: number;
  overdueAmount: number;
  calculatedByaj: number;
  totalWithByaj: number;
  maxOverdueDays: number;
  lastReceiptDate: string | null;
  bills: FifoBillAgingItem[];
}

export interface TakadaByajOptions {
  asOfDate: string;
  useGlobalRateOverride: boolean;
  globalMonthlyRate: number; // % per month (e.g., 1.5)
  applyCreditGrace: boolean; // true => charge Byaj only after billDate + creditDays; false => from billDate
  openingDate?: string; // fallback date for opening balance (defaults to 90 days before asOfDate or FY start)
}

export interface TakadaByajReportResult {
  parties: TakadaByajPartyReport[];
  kpis: {
    totalReceivable: number;
    overdueAmount: number;
    calculatedByaj: number;
    activeFardiParties: number;
  };
}

const DAY_MS = 86_400_000;

function parseISODateMs(iso: string): number {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : '2026-04-01';
  return new Date(`${safe}T00:00:00Z`).getTime();
}

export function addDaysISO(iso: string, days: number): string {
  const ms = parseISODateMs(iso) + Math.round(days) * DAY_MS;
  return new Date(ms).toISOString().slice(0, 10);
}

function diffDaysISO(laterISO: string, earlierISO: string): number {
  const diff = Math.floor((parseISODateMs(laterISO) - parseISODateMs(earlierISO)) / DAY_MS);
  return Math.max(0, diff);
}

/**
 * Simple Indian Byaj formula: pendingAmount * monthlyRate * days / (100 * 30).
 */
export function computeSimpleByaj(
  pendingAmount: number,
  monthlyRatePercent: number,
  days: number
): number {
  if (pendingAmount <= 0 || monthlyRatePercent <= 0 || days <= 0) return 0;
  return round2((pendingAmount * monthlyRatePercent * days) / (100 * 30));
}

/**
 * Computes bill-by-bill FIFO aging and Byaj (interest) for every party with a positive Lena (Receivable) balance.
 *
 * FIFO Rules:
 * 1. Collect all receivable debit items chronologically: OPENING (>0), SALE invoices (>0), and BYAJ_DEBIT entries (>0).
 * 2. Collect total credits (RECEIPT / Jama entries = cashAmount + discountAmount - interestOrExpenseAmount,
 *    plus immediate cash/UPI/bank counter invoice receipts not already mirrored in Rokad, plus negative/return sale credit notes).
 * 3. Apply total credits against the oldest debit bills first (FIFO) to determine exact pendingAmount per bill.
 * 4. For each remaining unpaid bill, calculate overdueDays = max(0, asOfDate - (billDate + creditDays)),
 *    chargeableDays = applyCreditGrace ? overdueDays : totalDays, and simple Byaj.
 */
export function computeTakadaByajReport(
  parties: Party[],
  invoices: Invoice[],
  rokadEntries: RokadEntry[],
  options: TakadaByajOptions
): TakadaByajReportResult {
  const asOfDate = options.asOfDate;
  const defaultOpeningDate = options.openingDate || addDaysISO(asOfDate, -75);

  const linkedInvoiceIds = new Set(
    rokadEntries
      .filter((r) => !r.is_deleted && r.linkedInvoiceId)
      .map((r) => r.linkedInvoiceId as string)
  );

  const partyReports: TakadaByajPartyReport[] = [];

  for (const party of parties) {
    if (party.is_deleted || party.role === 'expense_ledger' || party.role === 'bank') {
      continue;
    }

    const creditDays = Math.max(
      0,
      Math.floor(
        typeof party.creditDays === 'number'
          ? party.creditDays
          : party.creditLimitDays > 0
            ? party.creditLimitDays
            : 15
      )
    );
    const partyRate =
      typeof party.monthlyInterestRate === 'number' && Number.isFinite(party.monthlyInterestRate)
        ? party.monthlyInterestRate
        : 1.5;
    const effectiveMonthlyRate = options.useGlobalRateOverride
      ? Math.max(0, options.globalMonthlyRate)
      : Math.max(0, partyRate);
    const areaOrRoute = (party.areaOrRoute || party.area || party.city || 'General Route').trim();

    // 1. Collect chronological debit items (OPENING, SALE, BYAJ_DEBIT, plus cash Naam advances paid out)
    const debits: Array<{
      id: string;
      kind: FardiBillKind;
      voucherNo: string;
      billDate: string;
      originalAmount: number;
    }> = [];

    if (party.openingBalance > 0) {
      debits.push({
        id: `open_${party.id}`,
        kind: 'OPENING',
        voucherNo: 'OPENING',
        billDate: defaultOpeningDate,
        originalAmount: round2(party.openingBalance),
      });
    }

    let totalCredits = party.openingBalance < 0 ? Math.abs(round2(party.openingBalance)) : 0;

    // Invoices for this party
    for (const inv of invoices) {
      if (inv.is_deleted || inv.partyId !== party.id) continue;
      if (inv.type === 'sale') {
        if (inv.grandTotal > 0) {
          debits.push({
            id: inv.id,
            kind: 'SALE',
            voucherNo: inv.invoiceNo,
            billDate: inv.date,
            originalAmount: round2(inv.grandTotal),
          });
          // Immediate receipt on invoice if NOT already mirrored by a linked Rokad entry
          if (!linkedInvoiceIds.has(inv.id) && inv.paymentMode !== 'credit' && inv.amountReceived > 0) {
            totalCredits = round2(totalCredits + inv.amountReceived);
          }
        } else if (inv.grandTotal < 0) {
          totalCredits = round2(totalCredits + Math.abs(inv.grandTotal));
        }
      } else if (inv.type === 'purchase') {
        if (inv.grandTotal > 0) {
          totalCredits = round2(totalCredits + inv.grandTotal);
          if (!linkedInvoiceIds.has(inv.id) && inv.paymentMode !== 'credit' && inv.amountReceived > 0) {
            debits.push({
              id: `${inv.id}_paid`,
              kind: 'SALE',
              voucherNo: `${inv.invoiceNo} (Paid)`,
              billDate: inv.date,
              originalAmount: round2(inv.amountReceived),
            });
          }
        }
      }
    }

    // Rokad & BYAJ_DEBIT entries for this party
    let lastReceiptDate: string | null = null;
    for (const r of rokadEntries) {
      if (r.is_deleted || r.partyId !== party.id) continue;

      if (r.voucherType === 'BYAJ_DEBIT') {
        const byajAmt = round2(Math.max(0, r.interestOrExpenseAmount || r.cashAmount || 0));
        if (byajAmt > 0) {
          debits.push({
            id: r.id,
            kind: 'BYAJ_DEBIT',
            voucherNo: r.voucherNo || 'BYAJ',
            billDate: r.date,
            originalAmount: byajAmt,
          });
        }
        continue;
      }

      if (r.side === 'jama') {
        const netCredit = round2((r.cashAmount || 0) + (r.discountAmount || 0) - (r.interestOrExpenseAmount || 0));
        if (netCredit > 0) {
          totalCredits = round2(totalCredits + netCredit);
        } else if (netCredit < 0) {
          debits.push({
            id: r.id,
            kind: 'BYAJ_DEBIT',
            voucherNo: r.voucherNo || 'INT',
            billDate: r.date,
            originalAmount: Math.abs(netCredit),
          });
        }
        if ((r.cashAmount || 0) > 0 && (!lastReceiptDate || r.date > lastReceiptDate)) {
          lastReceiptDate = r.date;
        }
      } else {
        // Naam payment to party (increases receivable / reduces payable)
        const netDebit = round2((r.cashAmount || 0) + (r.discountAmount || 0) - (r.interestOrExpenseAmount || 0));
        if (netDebit > 0) {
          debits.push({
            id: r.id,
            kind: 'SALE',
            voucherNo: r.voucherNo || 'NV',
            billDate: r.date,
            originalAmount: netDebit,
          });
        }
      }
    }

    // 2. Sort debits oldest first (FIFO), OPENING always first on same date
    debits.sort((a, b) => {
      const cmp = a.billDate.localeCompare(b.billDate);
      if (cmp !== 0) return cmp;
      if (a.kind === 'OPENING' && b.kind !== 'OPENING') return -1;
      if (b.kind === 'OPENING' && a.kind !== 'OPENING') return 1;
      return a.voucherNo.localeCompare(b.voucherNo);
    });

    // 3. Apply totalCredits in FIFO order against oldest bills
    let remainingCredits = round2(totalCredits);
    const pendingBills: FifoBillAgingItem[] = [];

    for (const d of debits) {
      const settled = round2(Math.min(d.originalAmount, Math.max(0, remainingCredits)));
      remainingCredits = round2(remainingCredits - settled);
      const pending = round2(d.originalAmount - settled);
      if (pending <= 0.005) continue;

      const dueDate = addDaysISO(d.billDate, creditDays);
      const totalDays = diffDaysISO(asOfDate, d.billDate);
      const overdueDays = diffDaysISO(asOfDate, dueDate);
      const chargeableDays = options.applyCreditGrace ? overdueDays : totalDays;
      // Avoid compounding interest-on-interest unless user explicitly wants it; standard simple Byaj on pending principal/bills
      const byajAmount = computeSimpleByaj(pending, effectiveMonthlyRate, chargeableDays);

      pendingBills.push({
        id: d.id,
        kind: d.kind,
        voucherNo: d.voucherNo,
        billDate: d.billDate,
        dueDate,
        originalAmount: d.originalAmount,
        settledAmount: settled,
        pendingAmount: pending,
        totalDays,
        overdueDays,
        chargeableDays,
        monthlyRate: effectiveMonthlyRate,
        byajAmount,
      });
    }

    const totalReceivable = round2(pendingBills.reduce((s, b) => s + b.pendingAmount, 0));
    if (totalReceivable <= 0.005) continue;

    const overdueAmount = round2(
      pendingBills.filter((b) => b.overdueDays > 0).reduce((s, b) => s + b.pendingAmount, 0)
    );
    const calculatedByaj = round2(pendingBills.reduce((s, b) => s + b.byajAmount, 0));
    const maxOverdueDays = pendingBills.reduce((m, b) => Math.max(m, b.overdueDays), 0);

    partyReports.push({
      party,
      areaOrRoute,
      creditDays,
      effectiveMonthlyRate,
      totalReceivable,
      overdueAmount,
      calculatedByaj,
      totalWithByaj: round2(totalReceivable + calculatedByaj),
      maxOverdueDays,
      lastReceiptDate,
      bills: pendingBills,
    });
  }

  partyReports.sort((a, b) => b.overdueAmount - a.overdueAmount || b.totalReceivable - a.totalReceivable);

  return {
    parties: partyReports,
    kpis: {
      totalReceivable: round2(partyReports.reduce((s, p) => s + p.totalReceivable, 0)),
      overdueAmount: round2(partyReports.reduce((s, p) => s + p.overdueAmount, 0)),
      calculatedByaj: round2(partyReports.reduce((s, p) => s + p.calculatedByaj, 0)),
      activeFardiParties: partyReports.length,
    },
  };
}

/**
 * Formats a WhatsApp Takada payment reminder with optional Byaj (interest) breakdown and UPI link.
 */
export function buildTakadaByajWhatsAppMessage(
  firmName: string,
  report: TakadaByajPartyReport,
  includeByaj: boolean,
  upiUri: string,
  lang: Language = 'en'
): string {
  const payable = includeByaj ? report.totalWithByaj : report.totalReceivable;
  const oldestBill = report.bills[0];

  if (lang === 'hi') {
    const lines = [
      `नमस्ते ${report.party.nameHi || report.party.name} जी,`,
      `${firmName} की ओर से बकाया तकादा स्मरण पत्र:`,
      `• कुल बकाया (लेना): ${formatINR(report.totalReceivable)}`,
      report.maxOverdueDays > 0 ? `• ओवरड्यू अवधि: ${report.maxOverdueDays} दिन` : '',
      includeByaj && report.calculatedByaj > 0
        ? `• ब्याज (${report.effectiveMonthlyRate}%/माह): ${formatINR(report.calculatedByaj)}\n• ब्याज सहित कुल देय: ${formatINR(payable)}`
        : '',
      oldestBill ? `• सबसे पुराना बिल: ${oldestBill.voucherNo} (${formatDisplayDate(oldestBill.billDate)})` : '',
      upiUri ? `यूपीआई भुगतान लिंक: ${upiUri}` : '',
      `कृपया शीघ्र भुगतान करें। धन्यवाद — ${firmName}`,
    ];
    return lines.filter(Boolean).join('\n');
  }

  const lines = [
    `Namaste ${report.party.name},`,
    `Payment reminder (Takada) from ${firmName}:`,
    `• Principal Due (Lena): ${formatINR(report.totalReceivable)}`,
    report.maxOverdueDays > 0 ? `• Max Overdue: ${report.maxOverdueDays} days (Credit ${report.creditDays}d)` : '',
    includeByaj && report.calculatedByaj > 0
      ? `• Byaj @ ${report.effectiveMonthlyRate}%/mo: ${formatINR(report.calculatedByaj)}\n• Total Payable (incl. Byaj): ${formatINR(payable)}`
      : '',
    oldestBill ? `• Oldest Pending Bill: ${oldestBill.voucherNo} (${formatDisplayDate(oldestBill.billDate)})` : '',
    upiUri ? `Pay via UPI: ${upiUri}` : '',
    `Kindly arrange payment at your earliest convenience. — ${firmName}`,
  ];
  return lines.filter(Boolean).join('\n');
}
