import type {
  CompanySettings,
  Gstr2bRecord,
  InventoryItem,
  Invoice,
  JournalEntry,
  JournalLine,
  Party,
  RokadEntry,
} from '../types/models';
import { round2 } from './talpati';
import { computeOverdueDays } from './ezyParity';

/**
 * Silent Double-Entry Background Ledger Mapper
 * Converts Rokad Panna entries and Invoices into mathematically balanced Journal Entries.
 * Note: Internally uses inflowSide / outflowSide (double-entry invariant: sum(inflowSide) === sum(outflowSide)),
 * while user-facing reports translate strictly to Indian trade terms (Jama/Naam, Lena/Dena).
 */

const SYS = {
  CASH: { id: 'sys_cash', name: 'Cash in Hand (Rokad)', nameHi: 'नकद रोकड़ खाता', category: 'asset' as const },
  BANK: { id: 'sys_bank', name: 'Bank / UPI Account', nameHi: 'बैंक / UPI खाता', category: 'asset' as const },
  SALES: { id: 'sys_sales', name: 'Sales Account', nameHi: 'बिक्री खाता', category: 'income' as const },
  PURCHASE: { id: 'sys_purchase', name: 'Purchase Account', nameHi: 'खरीद खाता', category: 'expense' as const },
  DISCOUNT_GIVEN: { id: 'sys_disc_given', name: 'Discount / Kasar Given', nameHi: 'दी गई छूट / कसर', category: 'expense' as const },
  DISCOUNT_RCVD: { id: 'sys_disc_rcvd', name: 'Discount / Kasar Received', nameHi: 'प्राप्त छूट / कसर', category: 'income' as const },
  INTEREST_INCOME: { id: 'sys_int_inc', name: 'Interest & Misc Receipts', nameHi: 'ब्याज व अन्य आवक', category: 'income' as const },
  SHOP_EXPENSE: { id: 'sys_expense', name: 'Shop Expenses & Interest Paid', nameHi: 'दुकान खर्च व ब्याज', category: 'expense' as const },
  FREIGHT_HAMALI_INC: { id: 'sys_addless_inc', name: 'Freight / Hamali / Packing Recovered', nameHi: 'भाड़ा / हमाली / पैकिंग आवक', category: 'income' as const },
  FREIGHT_HAMALI_EXP: { id: 'sys_addless_exp', name: 'Freight / Hamali / Packing Paid', nameHi: 'भाड़ा / हमाली / पैकिंग खर्च', category: 'expense' as const },
  ROUND_OFF: { id: 'sys_roundoff', name: 'Round-off Adjustment', nameHi: 'राउंड-ऑफ समायोजन', category: 'expense' as const },
  GST_OUTPUT: { id: 'sys_gst_out', name: 'GST Payable (Output Tax)', nameHi: 'देय GST (बिक्री कर)', category: 'liability' as const },
  GST_INPUT: { id: 'sys_gst_in', name: 'GST Input Credit (ITC)', nameHi: 'इनपुट GST (खरीद कर)', category: 'asset' as const },
  FIXED_ASSETS: { id: 'sys_fixed_assets', name: 'Fixed Assets A/c', nameHi: 'स्थायी संपत्ति खाता', category: 'asset' as const },
  CAPITAL: { id: 'sys_capital', name: 'Owner Opening Capital', nameHi: 'प्रारंभिक पूंजी', category: 'equity' as const },
};

function makeLine(
  acct: { id: string; name: string; nameHi: string; category: JournalLine['category'] },
  inflowSide: number,
  outflowSide: number
): JournalLine {
  return {
    accountId: acct.id,
    accountName: acct.name,
    accountNameHi: acct.nameHi,
    category: acct.category,
    inflowSide: round2(inflowSide),
    outflowSide: round2(outflowSide),
  };
}

/**
 * Maps a single-line Rokad Panna entry (with Cash + Discount + Interest/Expense)
 * into balanced double-entry postings.
 *
 * On JAMA (Receipt from Party):
 *  - Cash/Bank increases by cashAmount
 *  - Discount Given expense increases by discountAmount
 *  - Party's pending Lena decreases by (cashAmount + discountAmount - interestIncome) or:
 *    Specifically, if interestOrExpenseAmount > 0 on Jama side, it represents interest/misc received along with cash:
 *    Total settled from Party = cashAmount + discountAmount - interestOrExpenseAmount (if cash covers both),
 *    Wait — in Indian Rokad Panna:
 *    When a customer pays ₹9,800 cash + ₹200 discount = ₹10,000 credited to their ledger;
 *    If interest/charges of ₹150 is added on Jama line (e.g. late interest collected separately or expense paid out):
 *    Let's make the split crystal-clear and standard:
 *    - JAMA (Cash In):
 *        Cash/Bank Inflow: cashAmount
 *        Discount Given (Expense): discountAmount
 *        Party Account (Jama/Credit to party): cashAmount + discountAmount
 *        If interestOrExpenseAmount > 0:
 *          Cash/Bank Inflow: +interestOrExpenseAmount (or separate cash leg) -> Wait: in Rokad Panna,
 *          Total Cash impact on cash box = cashAmount + (if Jama: interestOrExpenseAmount is interest collected in cash? No, user enters Cash Received separately, Discount separately, and Interest/Expense separately!).
 *          Let's verify exact user expectation:
 *          "Allow entering cash received, discount given, and interest/expenses on a single line,
 *           automatically splitting and posting them to the respective party ledgers and P&L accounts in the background."
 *        So:
 *        For JAMA (Cash In):
 *          - Cash/Bank receives: cashAmount + interestOrExpenseAmount? Or cashAmount is total cash received, while interestOrExpenseAmount is Interest Charged to Party (income) or Expense deducted?
 *          Best transparent Indian accounting split:
 *          - Party Ledger credited (Jama) for: cashAmount + discountAmount
 *          - Cash/Bank Inflow: cashAmount
 *          - Discount Given (P&L Expense): discountAmount
 *          - If interestOrExpenseAmount > 0:
 *              Party Ledger debited / Cash receives? Let's keep cash box exact:
 *              On JAMA line: Cash Box receives `cashAmount`. `discountAmount` is Discount Given (P&L Expense) credited to Party. `interestOrExpenseAmount` is Interest/Charges Income (credited to Interest Income, reducing Party's net credit if included in cash, OR charged to Party). Wait: if a party pays ₹10,000 cash where ₹500 is interest, then Party gets ₹9,500 credit + ₹500 Interest Income = ₹10,000 Cash!
 *              Even better: if `cashAmount` is ₹10,000, `discountAmount` is ₹200, `interestOrExpenseAmount` is ₹300 (Interest):
 *                Cash/Bank Inflow = cashAmount (10,000)
 *                Discount Given (P&L Expense) = discountAmount (200)
 *                Interest Income (P&L Income) = interestOrExpenseAmount (300)
 *                Party Account Jama (Outflow/Credit) = cashAmount + discountAmount - interestOrExpenseAmount (9,900)
 *                Check balance: Inflow = 10,000 + 200 = 10,200; Outflow = 300 + 9,900 = 10,200! Perfectly balanced!
 *              And if `partyId === 'direct_expense'` or party is an expense ledger, the net goes to Shop Expense / Income.
 *        For NAAM (Cash Out):
 *          - Cash/Bank Outflow = cashAmount (e.g. 5,000 paid to supplier)
 *          - Discount Received (P&L Income) = discountAmount (e.g. 100 kasar received from supplier)
 *          - Shop Expense / Interest Paid (P&L Expense) = interestOrExpenseAmount (e.g. 200 hamali/expense paid out of that cash)
 *          - Party Account Naam (Inflow/Debit) = cashAmount + discountAmount - interestOrExpenseAmount (e.g. 4,900)
 *          Check balance: Inflow = 4,900 + 200 = 5,100; Outflow = 5,000 + 100 = 5,100! Perfectly balanced!
 *        Notice how clean and intuitive this is:
 *        - Closing Cash Balance ALWAYS equals Opening Cash + Sum(Jama cashAmount) - Sum(Naam cashAmount)!
 *        - Every single entry is 100% double-entry balanced!
 *        - If a Naam entry is purely an expense (e.g. Tea/Rent, cash=500, expense=500, discount=0), Party net = 0, Expense = 500, Cash Out = 500!
 */
export function mapRokadToJournal(entry: RokadEntry): JournalEntry {
  const lines: JournalLine[] = [];
  const cashAcct = entry.paymentChannel === 'cash' ? SYS.CASH : SYS.BANK;
  const partyAcct = {
    id: `party_${entry.partyId}`,
    name: entry.partyName,
    nameHi: entry.partyNameHi || entry.partyName,
    category: 'party' as const,
  };

  const cash = Math.max(0, round2(entry.cashAmount || 0));
  const disc = Math.max(0, round2(entry.discountAmount || 0));
  const intExp = Math.max(0, round2(entry.interestOrExpenseAmount || 0));

  // BYAJ_DEBIT: Non-cash interest charge debiting Party Lena and crediting Interest Income
  if (entry.voucherType === 'BYAJ_DEBIT') {
    const byaj = intExp > 0 ? intExp : cash;
    if (byaj > 0) {
      lines.push(makeLine(partyAcct, byaj, 0));
      lines.push(makeLine(SYS.INTEREST_INCOME, 0, byaj));
    }
    return {
      id: `jrn_byaj_${entry.id}`,
      date: entry.date,
      sourceType: 'rokad',
      sourceId: entry.id,
      voucherNo: entry.voucherNo || `BYAJ-${entry.id.slice(0, 5).toUpperCase()}`,
      description: entry.narration || `Byaj (Interest) Charged - ${entry.partyName}`,
      lines,
    };
  }

  if (entry.side === 'jama') {
    if (cash > 0) lines.push(makeLine(cashAcct, cash, 0));
    if (disc > 0) lines.push(makeLine(SYS.DISCOUNT_GIVEN, disc, 0));
    if (intExp > 0) lines.push(makeLine(SYS.INTEREST_INCOME, 0, intExp));

    const partyCredit = round2(cash + disc - intExp);
    if (partyCredit > 0) {
      lines.push(makeLine(partyAcct, 0, partyCredit));
    } else if (partyCredit < 0) {
      lines.push(makeLine(partyAcct, Math.abs(partyCredit), 0));
    }
  } else {
    // NAAM (Cash Out / Payment)
    if (cash > 0) lines.push(makeLine(cashAcct, 0, cash));
    if (disc > 0) lines.push(makeLine(SYS.DISCOUNT_RCVD, 0, disc));
    if (intExp > 0) lines.push(makeLine(SYS.SHOP_EXPENSE, intExp, 0));

    const partyDebit = round2(cash + disc - intExp);
    if (partyDebit > 0) {
      lines.push(makeLine(partyAcct, partyDebit, 0));
    } else if (partyDebit < 0) {
      lines.push(makeLine(partyAcct, 0, Math.abs(partyDebit)));
    }
  }

  return {
    id: `jrn_rokad_${entry.id}`,
    date: entry.date,
    sourceType: 'rokad',
    sourceId: entry.id,
    voucherNo: `RKD-${entry.id.slice(0, 6).toUpperCase()}`,
    description: entry.narration || `${entry.side === 'jama' ? 'Jama' : 'Naam'} - ${entry.partyName}`,
    lines,
  };
}

/**
 * Maps Sales and Purchase Invoices into balanced Journal Entries.
 * Estimates and unconverted Delivery Challans do NOT affect financial ledgers.
 */
export function mapInvoiceToJournal(
  inv: Invoice,
  hasLinkedRokadEntry = false
): JournalEntry | null {
  if (
    inv.type === 'estimate' ||
    inv.type === 'challan' ||
    inv.type === 'vikray_parchi' ||
    inv.type === 'sale_order' ||
    inv.type === 'purchase_order' ||
    inv.type === 'stock_only' ||
    inv.is_deleted
  ) {
    return null;
  }

  const lines: JournalLine[] = [];
  const partyAcct = {
    id: `party_${inv.partyId}`,
    name: inv.partyName,
    nameHi: inv.partyNameHi || inv.partyName,
    category: 'party' as const,
  };

  const totalGst = round2(inv.totalCgst + inv.totalSgst + inv.totalIgst + inv.totalCess);
  const addLessSum = round2(
    (inv.addLess.freight || 0) +
      (inv.addLess.hamali || 0) +
      (inv.addLess.packing || 0) +
      (inv.addLess.mandiTax || 0) +
      (inv.addLess.brokerage || 0)
  );
  const roundOff = round2(inv.addLess.roundOffAmount || 0);

  // Split taxable total between Fixed Assets and regular Trading Sales/Purchase
  const fixedAssetTaxable = round2(
    inv.lines.reduce((s, l) => s + (l.isFixedAsset ? l.taxableValue : 0), 0)
  );
  const tradingTaxable = round2(inv.subTotalTaxable - fixedAssetTaxable);

  if (inv.type === 'sale') {
    // Party owes Grand Total (Lena increases)
    if (inv.grandTotal >= 0) {
      lines.push(makeLine(partyAcct, inv.grandTotal, 0));
    } else {
      lines.push(makeLine(partyAcct, 0, Math.abs(inv.grandTotal)));
    }

    // Trading Sales Revenue
    if (tradingTaxable > 0) {
      lines.push(makeLine(SYS.SALES, 0, tradingTaxable));
    } else if (tradingTaxable < 0) {
      lines.push(makeLine(SYS.SALES, Math.abs(tradingTaxable), 0));
    }

    // Fixed Asset Disposal Credit
    if (fixedAssetTaxable > 0) {
      lines.push(makeLine(SYS.FIXED_ASSETS, 0, fixedAssetTaxable));
    } else if (fixedAssetTaxable < 0) {
      lines.push(makeLine(SYS.FIXED_ASSETS, Math.abs(fixedAssetTaxable), 0));
    }

    // Output GST Liability
    if (totalGst > 0) {
      lines.push(makeLine(SYS.GST_OUTPUT, 0, totalGst));
    } else if (totalGst < 0) {
      lines.push(makeLine(SYS.GST_OUTPUT, Math.abs(totalGst), 0));
    }

    // Freight/Hamali/Packing/Mandi Tax/Brokerage recovered
    if (addLessSum > 0) {
      lines.push(makeLine(SYS.FREIGHT_HAMALI_INC, 0, addLessSum));
    } else if (addLessSum < 0) {
      lines.push(makeLine(SYS.FREIGHT_HAMALI_INC, Math.abs(addLessSum), 0));
    }

    // Round off
    if (roundOff > 0) {
      lines.push(makeLine(SYS.ROUND_OFF, 0, roundOff));
    } else if (roundOff < 0) {
      lines.push(makeLine(SYS.ROUND_OFF, Math.abs(roundOff), 0));
    }

    // If counter cash/UPI/bank received immediately and NOT already mirrored by a linked Rokad entry
    if (!hasLinkedRokadEntry && inv.amountReceived > 0 && inv.paymentMode !== 'credit') {
      const cashAcct = inv.paymentMode === 'cash' ? SYS.CASH : SYS.BANK;
      lines.push(makeLine(cashAcct, inv.amountReceived, 0));
      lines.push(makeLine(partyAcct, 0, inv.amountReceived));
    }
  } else if (inv.type === 'purchase') {
    // Party payable increases (Dena increases)
    if (inv.grandTotal >= 0) {
      lines.push(makeLine(partyAcct, 0, inv.grandTotal));
    } else {
      lines.push(makeLine(partyAcct, Math.abs(inv.grandTotal), 0));
    }

    // Trading Purchase Expense
    if (tradingTaxable > 0) {
      lines.push(makeLine(SYS.PURCHASE, tradingTaxable, 0));
    } else if (tradingTaxable < 0) {
      lines.push(makeLine(SYS.PURCHASE, 0, Math.abs(tradingTaxable)));
    }

    // Fixed Asset Capitalization Debit
    if (fixedAssetTaxable > 0) {
      lines.push(makeLine(SYS.FIXED_ASSETS, fixedAssetTaxable, 0));
    } else if (fixedAssetTaxable < 0) {
      lines.push(makeLine(SYS.FIXED_ASSETS, 0, Math.abs(fixedAssetTaxable)));
    }

    // Input GST Credit
    if (totalGst > 0) {
      lines.push(makeLine(SYS.GST_INPUT, totalGst, 0));
    } else if (totalGst < 0) {
      lines.push(makeLine(SYS.GST_INPUT, 0, Math.abs(totalGst)));
    }

    // Freight/Hamali/Packing/Mandi Tax/Brokerage paid
    if (addLessSum > 0) {
      lines.push(makeLine(SYS.FREIGHT_HAMALI_EXP, addLessSum, 0));
    } else if (addLessSum < 0) {
      lines.push(makeLine(SYS.FREIGHT_HAMALI_EXP, 0, Math.abs(addLessSum)));
    }

    // Round off
    if (roundOff > 0) {
      lines.push(makeLine(SYS.ROUND_OFF, roundOff, 0));
    } else if (roundOff < 0) {
      lines.push(makeLine(SYS.ROUND_OFF, 0, Math.abs(roundOff)));
    }

    // Immediate payment on purchase (only if not already mirrored by a linked Rokad entry)
    if (!hasLinkedRokadEntry && inv.amountReceived > 0 && inv.paymentMode !== 'credit') {
      const cashAcct = inv.paymentMode === 'cash' ? SYS.CASH : SYS.BANK;
      lines.push(makeLine(partyAcct, inv.amountReceived, 0));
      lines.push(makeLine(cashAcct, 0, inv.amountReceived));
    }
  }

  return {
    id: `jrn_inv_${inv.id}`,
    date: inv.date,
    sourceType: 'invoice',
    sourceId: inv.id,
    voucherNo: inv.invoiceNo,
    description: `${inv.type === 'sale' ? 'Sale' : 'Purchase'} #${inv.invoiceNo} - ${inv.partyName}`,
    lines,
  };
}

/**
 * Generates opening balance journal entry so Trial Balance and Balance Sheet always balance.
 */
export function buildOpeningJournal(
  settings: CompanySettings,
  parties: Party[]
): JournalEntry {
  const lines: JournalLine[] = [];
  let netOpening = 0;

  if (settings.openingCashBalance !== 0) {
    lines.push(makeLine(SYS.CASH, settings.openingCashBalance, 0));
    netOpening += settings.openingCashBalance;
  }
  if (settings.openingBankBalance !== 0) {
    lines.push(makeLine(SYS.BANK, settings.openingBankBalance, 0));
    netOpening += settings.openingBankBalance;
  }

  for (const p of parties) {
    if (p.is_deleted || !p.openingBalance) continue;
    const acct = {
      id: `party_${p.id}`,
      name: p.name,
      nameHi: p.nameHi || p.name,
      category: 'party' as const,
    };
    if (p.openingBalance > 0) {
      lines.push(makeLine(acct, p.openingBalance, 0));
      netOpening += p.openingBalance;
    } else {
      lines.push(makeLine(acct, 0, Math.abs(p.openingBalance)));
      netOpening += p.openingBalance;
    }
  }

  netOpening = round2(netOpening);
  if (netOpening > 0) {
    lines.push(makeLine(SYS.CAPITAL, 0, netOpening));
  } else if (netOpening < 0) {
    lines.push(makeLine(SYS.CAPITAL, Math.abs(netOpening), 0));
  }

  return {
    id: 'jrn_opening',
    date: '2026-04-01',
    sourceType: 'opening',
    sourceId: 'opening',
    voucherNo: 'OPENING',
    description: 'Opening Balances Brought Forward',
    lines,
  };
}

export function buildAllJournals(
  settings: CompanySettings,
  parties: Party[],
  invoices: Invoice[],
  rokadEntries: RokadEntry[]
): JournalEntry[] {
  const linkedInvoiceIds = new Set(
    rokadEntries
      .filter((r) => !r.is_deleted && r.linkedInvoiceId)
      .map((r) => r.linkedInvoiceId!)
  );
  const list: JournalEntry[] = [buildOpeningJournal(settings, parties)];
  for (const inv of invoices) {
    const j = mapInvoiceToJournal(inv, linkedInvoiceIds.has(inv.id));
    if (j) list.push(j);
  }
  for (const r of rokadEntries) {
    if (!r.is_deleted) list.push(mapRokadToJournal(r));
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Calculates live Opening & Closing Cash Balance for a specific date on Rokad Panna.
 */
export function computeRokadCashForDate(
  date: string,
  openingCashBalance: number,
  rokadEntries: RokadEntry[],
  invoices: Invoice[]
): {
  openingForDay: number;
  dayJamaCash: number;
  dayNaamCash: number;
  closingForDay: number;
  dayEntries: RokadEntry[];
} {
  let priorNet = openingCashBalance;
  let dayJamaCash = 0;
  let dayNaamCash = 0;
  const dayEntries: RokadEntry[] = [];

  for (const r of rokadEntries) {
    if (r.is_deleted || r.voucherType === 'BYAJ_DEBIT') continue;
    if (r.date === date) {
      dayEntries.push(r);
    }
    if (r.paymentChannel !== 'cash') continue;

    if (r.date < date) {
      priorNet += r.side === 'jama' ? r.cashAmount : -r.cashAmount;
    } else if (r.date === date) {
      if (r.side === 'jama') dayJamaCash += r.cashAmount;
      else dayNaamCash += r.cashAmount;
    }
  }

  // Also reflect cash-counter invoices that were paid in cash and don't have a separate Rokad row
  const linkedInvoiceIds = new Set(
    rokadEntries.filter((r) => !r.is_deleted && r.linkedInvoiceId).map((r) => r.linkedInvoiceId!)
  );
  for (const inv of invoices) {
    if (inv.is_deleted || (inv.type !== 'sale' && inv.type !== 'purchase')) continue;
    if (inv.paymentMode !== 'cash' || inv.amountReceived <= 0) continue;
    if (linkedInvoiceIds.has(inv.id)) continue;

    const delta = inv.type === 'sale' ? inv.amountReceived : -inv.amountReceived;
    if (inv.date < date) {
      priorNet += delta;
    } else if (inv.date === date) {
      if (delta >= 0) dayJamaCash += delta;
      else dayNaamCash += Math.abs(delta);
    }
  }

  const openingForDay = round2(priorNet);
  dayJamaCash = round2(dayJamaCash);
  dayNaamCash = round2(dayNaamCash);
  const closingForDay = round2(openingForDay + dayJamaCash - dayNaamCash);

  return { openingForDay, dayJamaCash, dayNaamCash, closingForDay, dayEntries };
}

export interface PartyLedgerRow {
  date: string;
  voucherNo: string;
  description: string;
  naamAmount: number; // Party billed / paid out (Lena increases)
  jamaAmount: number; // Receipt / purchase credit (Dena increases)
  runningBalance: number; // Positive = Lena (Receivable), Negative = Dena (Payable)
}

export function computePartyLedger(
  party: Party,
  journals: JournalEntry[]
): { rows: PartyLedgerRow[]; closingBalance: number } {
  const acctId = `party_${party.id}`;
  const rows: PartyLedgerRow[] = [];
  let running = 0;

  for (const j of journals) {
    for (const line of j.lines) {
      if (line.accountId !== acctId) continue;
      running = round2(running + line.inflowSide - line.outflowSide);
      rows.push({
        date: j.date,
        voucherNo: j.voucherNo,
        description: j.description,
        naamAmount: line.inflowSide,
        jamaAmount: line.outflowSide,
        runningBalance: running,
      });
    }
  }

  return { rows, closingBalance: round2(running) };
}

export function computeAllPartyBalances(
  parties: Party[],
  journals: JournalEntry[]
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of parties) {
    map[p.id] = 0;
  }
  for (const j of journals) {
    for (const line of j.lines) {
      if (!line.accountId.startsWith('party_')) continue;
      const partyId = line.accountId.slice(6);
      map[partyId] = round2((map[partyId] ?? 0) + line.inflowSide - line.outflowSide);
    }
  }
  return map;
}

export interface FardiPartySummary {
  party: Party;
  netPending: number; // >0 = Lena (Receivable), <0 = Dena (Payable)
  bucket0to30: number;
  bucket31to60: number;
  bucket60Plus: number;
  lastPaymentDate: string | null;
  oldestUnpaidDays: number;
  overdueDays: number;
  overCreditLimit: boolean;
}

/**
 * Computes Fardi / Takada collection aging buckets (0-30, 31-60, 60+ days)
 * using FIFO settlement against pending invoices/opening balance.
 */
export function computeFardiAging(
  asOfDate: string,
  parties: Party[],
  invoices: Invoice[],
  rokadEntries: RokadEntry[],
  journals: JournalEntry[]
): FardiPartySummary[] {
  const balances = computeAllPartyBalances(parties, journals);
  const asOfMs = new Date(`${asOfDate}T00:00:00`).getTime();
  const dayMs = 86_400_000;

  return parties
    .filter((p) => !p.is_deleted && p.role !== 'expense_ledger' && p.role !== 'bank')
    .map((party) => {
      const netPending = balances[party.id] ?? 0;

      // Last payment date (Jama from customer or Naam to supplier)
      const payments = rokadEntries
        .filter((r) => !r.is_deleted && r.partyId === party.id && r.cashAmount > 0)
        .map((r) => r.date)
        .sort();
      const lastPaymentDate = payments.length > 0 ? payments[payments.length - 1] : null;

      let bucket0to30 = 0;
      let bucket31to60 = 0;
      let bucket60Plus = 0;
      let oldestUnpaidDays = 0;

      if (netPending > 0) {
        // Allocate pending Lena across recent sales invoices (LIFO remaining = newest bills unpaid first)
        const partySales = invoices
          .filter((i) => !i.is_deleted && i.type === 'sale' && i.partyId === party.id && i.grandTotal > 0)
          .sort((a, b) => b.date.localeCompare(a.date));

        let remaining = netPending;
        for (const inv of partySales) {
          if (remaining <= 0) break;
          const alloc = Math.min(remaining, inv.grandTotal);
          const ageDays = Math.max(0, Math.floor((asOfMs - new Date(`${inv.date}T00:00:00`).getTime()) / dayMs));
          if (ageDays > oldestUnpaidDays) oldestUnpaidDays = ageDays;
          if (ageDays <= 30) bucket0to30 += alloc;
          else if (ageDays <= 60) bucket31to60 += alloc;
          else bucket60Plus += alloc;
          remaining = round2(remaining - alloc);
        }
        if (remaining > 0) {
          // Remainder comes from opening balance (>60 days)
          bucket60Plus += remaining;
          oldestUnpaidDays = Math.max(oldestUnpaidDays, 75);
        }
      }

      const overCreditLimit =
        party.creditLimitAmount > 0 && netPending > party.creditLimitAmount;
      const overdueDays = computeOverdueDays(oldestUnpaidDays, party.creditLimitDays);

      return {
        party,
        netPending: round2(netPending),
        bucket0to30: round2(bucket0to30),
        bucket31to60: round2(bucket31to60),
        bucket60Plus: round2(bucket60Plus),
        lastPaymentDate,
        oldestUnpaidDays,
        overdueDays,
        overCreditLimit,
      };
    });
}

/**
 * Computes stock value using both FIFO (batch-wise) and Net Purchase Rate.
 */
export function computeStockValuation(items: InventoryItem[]): {
  totalFifoValue: number;
  totalNetPurchaseValue: number;
  itemValuations: Array<{
    itemId: string;
    totalQty: number;
    fifoValue: number;
    netPurchaseValue: number;
  }>;
} {
  let totalFifoValue = 0;
  let totalNetPurchaseValue = 0;
  const itemValuations: Array<{
    itemId: string;
    totalQty: number;
    fifoValue: number;
    netPurchaseValue: number;
  }> = [];

  for (const item of items) {
    if (item.is_deleted) continue;
    const totalQty = Object.values(item.godownStock).reduce((acc, q) => acc + q, 0);
    const unitCost =
      item.conversionFactor > 1
        ? item.costPrice / item.conversionFactor
        : item.costPrice;

    const netPurchaseValue = round2(Math.max(0, totalQty) * unitCost);

    // FIFO valuation using newest batches still in stock (oldest sold first -> newest remain)
    let fifoValue = 0;
    if (item.batches && item.batches.length > 0 && totalQty > 0) {
      const sortedNewestFirst = [...item.batches].sort((a, b) =>
        b.receivedDate.localeCompare(a.receivedDate)
      );
      let remaining = totalQty;
      for (const batch of sortedNewestFirst) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, Math.max(0, batch.qty));
        const batchUnitCost =
          item.conversionFactor > 1
            ? batch.purchaseRate / item.conversionFactor
            : batch.purchaseRate;
        fifoValue += take * batchUnitCost;
        remaining -= take;
      }
      if (remaining > 0) {
        fifoValue += remaining * unitCost;
      }
      fifoValue = round2(fifoValue);
    } else {
      fifoValue = netPurchaseValue;
    }

    totalFifoValue = round2(totalFifoValue + fifoValue);
    totalNetPurchaseValue = round2(totalNetPurchaseValue + netPurchaseValue);
    itemValuations.push({ itemId: item.id, totalQty, fifoValue, netPurchaseValue });
  }

  return { totalFifoValue, totalNetPurchaseValue, itemValuations };
}

export interface TrialBalanceRow {
  accountId: string;
  accountName: string;
  accountNameHi: string;
  category: JournalLine['category'];
  naamTotal: number; // Left side (Assets/Expenses/Lena)
  jamaTotal: number; // Right side (Liabilities/Income/Dena)
  netAmount: number; // Positive = Naam/Lena, Negative = Jama/Dena
}

export function computeTrialBalance(journals: JournalEntry[]): {
  rows: TrialBalanceRow[];
  totalNaam: number;
  totalJama: number;
  isBalanced: boolean;
} {
  const map = new Map<string, TrialBalanceRow>();

  for (const j of journals) {
    for (const line of j.lines) {
      const prev = map.get(line.accountId) ?? {
        accountId: line.accountId,
        accountName: line.accountName,
        accountNameHi: line.accountNameHi,
        category: line.category,
        naamTotal: 0,
        jamaTotal: 0,
        netAmount: 0,
      };
      prev.naamTotal = round2(prev.naamTotal + line.inflowSide);
      prev.jamaTotal = round2(prev.jamaTotal + line.outflowSide);
      prev.netAmount = round2(prev.naamTotal - prev.jamaTotal);
      map.set(line.accountId, prev);
    }
  }

  const rows = Array.from(map.values()).filter(
    (r) => Math.abs(r.naamTotal) > 0.001 || Math.abs(r.jamaTotal) > 0.001
  );
  const totalNaam = round2(rows.reduce((s, r) => s + r.naamTotal, 0));
  const totalJama = round2(rows.reduce((s, r) => s + r.jamaTotal, 0));

  return {
    rows,
    totalNaam,
    totalJama,
    isBalanced: Math.abs(totalNaam - totalJama) < 0.05,
  };
}

export interface ProfitLossSummary {
  totalSales: number;
  totalPurchases: number;
  closingStockValue: number;
  grossProfit: number;
  otherIncome: number;
  indirectExpenses: number;
  netProfit: number;
  dayWise: Array<{ date: string; sales: number; cost: number; profit: number }>;
  itemWise: Array<{ itemId: string; itemName: string; qtySold: number; sales: number; estProfit: number }>;
  partyWise: Array<{ partyId: string; partyName: string; sales: number; estProfit: number }>;
}

export function computeProfitAndLoss(
  journals: JournalEntry[],
  invoices: Invoice[],
  items: InventoryItem[]
): ProfitLossSummary {
  const tb = computeTrialBalance(journals);
  const stockVal = computeStockValuation(items).totalFifoValue;

  let totalSales = 0;
  let totalPurchases = 0;
  let otherIncome = 0;
  let indirectExpenses = 0;

  for (const row of tb.rows) {
    if (row.accountId === SYS.SALES.id) {
      totalSales = round2(row.jamaTotal - row.naamTotal);
    } else if (row.accountId === SYS.PURCHASE.id) {
      totalPurchases = round2(row.naamTotal - row.jamaTotal);
    } else if (row.category === 'income') {
      otherIncome = round2(otherIncome + (row.jamaTotal - row.naamTotal));
    } else if (row.category === 'expense') {
      indirectExpenses = round2(indirectExpenses + (row.naamTotal - row.jamaTotal));
    }
  }

  const itemMap = new Map(items.map((i) => [i.id, i]));
  const dayMap = new Map<string, { sales: number; cost: number }>();
  const itemAgg = new Map<string, { itemName: string; qtySold: number; sales: number; estProfit: number }>();
  const partyAgg = new Map<string, { partyName: string; sales: number; estProfit: number }>();

  let totalEstCogs = 0;
  for (const inv of invoices) {
    if (inv.is_deleted || inv.type !== 'sale') continue;
    const dRec = dayMap.get(inv.date) ?? { sales: 0, cost: 0 };
    const pRec = partyAgg.get(inv.partyId) ?? { partyName: inv.partyName, sales: 0, estProfit: 0 };

    for (const line of inv.lines) {
      const it = itemMap.get(line.itemId);
      const baseUnitCost = it
        ? it.conversionFactor > 1
          ? it.costPrice / it.conversionFactor
          : it.costPrice
        : line.rate * 0.85;
      const lineCost = round2(line.baseUnitDelta * baseUnitCost);
      const lineProfit = round2(line.taxableValue - lineCost);

      totalEstCogs += lineCost;
      dRec.sales = round2(dRec.sales + line.taxableValue);
      dRec.cost = round2(dRec.cost + lineCost);

      const iRec = itemAgg.get(line.itemId) ?? {
        itemName: line.itemName,
        qtySold: 0,
        sales: 0,
        estProfit: 0,
      };
      iRec.qtySold = round2(iRec.qtySold + line.baseUnitDelta);
      iRec.sales = round2(iRec.sales + line.taxableValue);
      iRec.estProfit = round2(iRec.estProfit + lineProfit);
      itemAgg.set(line.itemId, iRec);

      pRec.sales = round2(pRec.sales + line.taxableValue);
      pRec.estProfit = round2(pRec.estProfit + lineProfit);
    }

    dayMap.set(inv.date, dRec);
    partyAgg.set(inv.partyId, pRec);
  }

  const grossProfit = round2(totalSales - totalEstCogs);
  const netProfit = round2(grossProfit + otherIncome - indirectExpenses);

  return {
    totalSales: round2(totalSales),
    totalPurchases: round2(totalPurchases),
    closingStockValue: round2(stockVal),
    grossProfit,
    otherIncome: round2(otherIncome),
    indirectExpenses: round2(indirectExpenses),
    netProfit,
    dayWise: Array.from(dayMap.entries())
      .map(([date, v]) => ({ date, sales: v.sales, cost: v.cost, profit: round2(v.sales - v.cost) }))
      .sort((a, b) => b.date.localeCompare(a.date)),
    itemWise: Array.from(itemAgg.entries())
      .map(([itemId, v]) => ({ itemId, ...v }))
      .sort((a, b) => b.sales - a.sales),
    partyWise: Array.from(partyAgg.entries())
      .map(([partyId, v]) => ({ partyId, ...v }))
      .sort((a, b) => b.sales - a.sales),
  };
}

export interface GstSummaryReport {
  gstr1B2B: Invoice[];
  gstr1B2C: Invoice[];
  gstr3b: {
    outwardTaxable: number;
    outwardCgst: number;
    outwardSgst: number;
    outwardIgst: number;
    outwardCess: number;
    inputTaxable: number;
    inputCgst: number;
    inputSgst: number;
    inputIgst: number;
    netTaxPayable: number;
  };
  hsnSummary: Array<{
    hsnCode: string;
    description: string;
    qty: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    cess: number;
  }>;
}

export function computeGstReports(invoices: Invoice[]): GstSummaryReport {
  const sales = invoices.filter((i) => !i.is_deleted && i.type === 'sale');
  const purchases = invoices.filter((i) => !i.is_deleted && i.type === 'purchase');

  const gstr1B2B = sales.filter((i) => i.partyGstin && i.partyGstin.trim().length >= 10);
  const gstr1B2C = sales.filter((i) => !i.partyGstin || i.partyGstin.trim().length < 10);

  let outwardTaxable = 0, outwardCgst = 0, outwardSgst = 0, outwardIgst = 0, outwardCess = 0;
  let inputTaxable = 0, inputCgst = 0, inputSgst = 0, inputIgst = 0;

  const hsnMap = new Map<string, { description: string; qty: number; taxableValue: number; cgst: number; sgst: number; igst: number; cess: number }>();

  for (const inv of sales) {
    outwardTaxable += inv.subTotalTaxable;
    outwardCgst += inv.totalCgst;
    outwardSgst += inv.totalSgst;
    outwardIgst += inv.totalIgst;
    outwardCess += inv.totalCess;

    for (const line of inv.lines) {
      const code = line.hsnCode || 'UNSPECIFIED';
      const rec = hsnMap.get(code) ?? {
        description: line.itemName,
        qty: 0,
        taxableValue: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        cess: 0,
      };
      rec.qty = round2(rec.qty + line.netQty * (line.isReturn ? -1 : 1));
      rec.taxableValue = round2(rec.taxableValue + line.taxableValue);
      rec.cgst = round2(rec.cgst + line.cgstAmount);
      rec.sgst = round2(rec.sgst + line.sgstAmount);
      rec.igst = round2(rec.igst + line.igstAmount);
      rec.cess = round2(rec.cess + line.cessAmount);
      hsnMap.set(code, rec);
    }
  }

  for (const inv of purchases) {
    inputTaxable += inv.subTotalTaxable;
    inputCgst += inv.totalCgst;
    inputSgst += inv.totalSgst;
    inputIgst += inv.totalIgst;
  }

  const totalOutTax = outwardCgst + outwardSgst + outwardIgst + outwardCess;
  const totalInTax = inputCgst + inputSgst + inputIgst;

  return {
    gstr1B2B,
    gstr1B2C,
    gstr3b: {
      outwardTaxable: round2(outwardTaxable),
      outwardCgst: round2(outwardCgst),
      outwardSgst: round2(outwardSgst),
      outwardIgst: round2(outwardIgst),
      outwardCess: round2(outwardCess),
      inputTaxable: round2(inputTaxable),
      inputCgst: round2(inputCgst),
      inputSgst: round2(inputSgst),
      inputIgst: round2(inputIgst),
      netTaxPayable: round2(totalOutTax - totalInTax),
    },
    hsnSummary: Array.from(hsnMap.entries()).map(([hsnCode, v]) => ({ hsnCode, ...v })),
  };
}

export interface Gstr2bMatchResult {
  record: Gstr2bRecord;
  status: 'matched' | 'amount_mismatch' | 'missing_in_books';
  bookInvoiceNo?: string;
  bookTaxable?: number;
  difference?: number;
}

export function reconcileGstr2b(
  portalRecords: Gstr2bRecord[],
  invoices: Invoice[]
): Gstr2bMatchResult[] {
  const purchases = invoices.filter((i) => !i.is_deleted && i.type === 'purchase');
  return portalRecords.map((rec) => {
    const match = purchases.find(
      (p) =>
        p.invoiceNo.toLowerCase() === rec.invoiceNo.toLowerCase() ||
        (p.partyGstin.toUpperCase() === rec.supplierGstin.toUpperCase() &&
          Math.abs(p.subTotalTaxable - rec.taxableValue) < 5)
    );
    if (!match) {
      return { record: rec, status: 'missing_in_books' };
    }
    const diff = round2(match.subTotalTaxable - rec.taxableValue);
    if (Math.abs(diff) <= 1) {
      return {
        record: rec,
        status: 'matched',
        bookInvoiceNo: match.invoiceNo,
        bookTaxable: match.subTotalTaxable,
        difference: diff,
      };
    }
    return {
      record: rec,
      status: 'amount_mismatch',
      bookInvoiceNo: match.invoiceNo,
      bookTaxable: match.subTotalTaxable,
      difference: diff,
    };
  });
}

/**
 * Returns the last 3-5 historical rates billed/purchased for a given item (optionally prioritizing a specific party).
 */
export interface RecentItemDeal {
  date: string;
  invoiceNo: string;
  partyName: string;
  qty: number;
  unitLabel: string;
  rate: number;
  discountExpr: string;
  sameParty: boolean;
}

export function getRecentItemRates(
  itemId: string,
  partyId: string,
  invoiceType: 'sale' | 'purchase' | 'estimate' | 'challan' | 'vikray_parchi' | 'sale_order' | 'purchase_order' | 'stock_only',
  invoices: Invoice[]
): RecentItemDeal[] {
  const targetType = invoiceType === 'purchase' || invoiceType === 'purchase_order' ? 'purchase' : 'sale';
  const results: RecentItemDeal[] = [];

  const sorted = [...invoices]
    .filter((i) => !i.is_deleted && i.type === targetType)
    .sort((a, b) => b.date.localeCompare(a.date) || b.updated_at - a.updated_at);

  for (const inv of sorted) {
    for (const line of inv.lines) {
      if (line.itemId === itemId) {
        results.push({
          date: inv.date,
          invoiceNo: inv.invoiceNo,
          partyName: inv.partyName,
          qty: line.netQty,
          unitLabel: line.unitLabel,
          rate: line.rate,
          discountExpr: line.discountExpr || '',
          sameParty: inv.partyId === partyId,
        });
      }
    }
  }

  // Sort same-party deals first, then newest
  return results
    .sort((a, b) => Number(b.sameParty) - Number(a.sameParty) || b.date.localeCompare(a.date))
    .slice(0, 5);
}

/**
 * Returns the last N (default 5) purchase rates for an item from purchase history.
 */
export function getRecentPurchaseRates(
  itemId: string,
  invoices: Invoice[],
  limit = 5
): Array<{
  date: string;
  invoiceNo: string;
  partyName: string;
  qty: number;
  unitLabel: string;
  rate: number;
  discountExpr: string;
}> {
  const purchases = [...invoices]
    .filter((i) => !i.is_deleted && i.type === 'purchase')
    .sort((a, b) => b.date.localeCompare(a.date) || b.updated_at - a.updated_at);

  const list: Array<{
    date: string;
    invoiceNo: string;
    partyName: string;
    qty: number;
    unitLabel: string;
    rate: number;
    discountExpr: string;
  }> = [];

  for (const inv of purchases) {
    for (const line of inv.lines) {
      if (line.itemId === itemId && line.rate > 0) {
        list.push({
          date: inv.date,
          invoiceNo: inv.invoiceNo,
          partyName: inv.partyName,
          qty: line.netQty,
          unitLabel: line.unitLabel,
          rate: line.rate,
          discountExpr: line.discountExpr || '',
        });
        if (list.length >= limit) return list;
      }
    }
  }
  return list;
}

/**
 * Returns the most recent purchase rate (and supplier/date) for an item from purchase history.
 */
export function getLastPurchaseRate(
  itemId: string,
  invoices: Invoice[]
): { rate: number; unitLabel: string; date: string; partyName: string } | null {
  const list = getRecentPurchaseRates(itemId, invoices, 1);
  if (list.length === 0) return null;
  const top = list[0];
  return {
    rate: top.rate,
    unitLabel: top.unitLabel,
    date: top.date,
    partyName: top.partyName,
  };
}

/**
 * Zero-Subledger Tax-Wise Trading Account (0% Exempt, 5%, 12%, 18%, 28%).
 * Generated automatically without forcing users to create "GST 18% Sale A/c" subledgers.
 */
export interface TaxWiseTradingRow {
  gstRate: number;
  label: string;
  saleTaxable: number;
  saleGst: number;
  purchaseTaxable: number;
  purchaseGst: number;
  netTaxDiff: number;
}

export function computeTaxWiseTradingAccount(invoices: Invoice[]): TaxWiseTradingRow[] {
  const slabs = [0, 5, 12, 18, 28];
  const map = new Map<number, TaxWiseTradingRow>();
  for (const s of slabs) {
    map.set(s, {
      gstRate: s,
      label: s === 0 ? 'Exempt / 0% GST' : `GST ${s}% Slab`,
      saleTaxable: 0,
      saleGst: 0,
      purchaseTaxable: 0,
      purchaseGst: 0,
      netTaxDiff: 0,
    });
  }

  for (const inv of invoices) {
    if (inv.is_deleted || (inv.type !== 'sale' && inv.type !== 'purchase')) continue;
    for (const line of inv.lines) {
      const rate = line.gstPercent || 0;
      const rec = map.get(rate) ?? {
        gstRate: rate,
        label: `GST ${rate}% Slab`,
        saleTaxable: 0,
        saleGst: 0,
        purchaseTaxable: 0,
        purchaseGst: 0,
        netTaxDiff: 0,
      };
      const lineGst = round2(line.cgstAmount + line.sgstAmount + line.igstAmount + line.cessAmount);
      if (inv.type === 'sale') {
        rec.saleTaxable = round2(rec.saleTaxable + line.taxableValue);
        rec.saleGst = round2(rec.saleGst + lineGst);
      } else {
        rec.purchaseTaxable = round2(rec.purchaseTaxable + line.taxableValue);
        rec.purchaseGst = round2(rec.purchaseGst + lineGst);
      }
      rec.netTaxDiff = round2(rec.saleGst - rec.purchaseGst);
      map.set(rate, rec);
    }
  }

  return Array.from(map.values()).sort((a, b) => a.gstRate - b.gstRate);
}

export interface MonthWiseDaySummary {
  date: string;
  saleCount: number;
  saleTotal: number;
  purchaseTotal: number;
  jamaCash: number;
  naamCash: number;
  netCashFlow: number;
}

export function computeMonthWiseDayBook(
  monthPrefix: string, // YYYY-MM
  invoices: Invoice[],
  rokadEntries: RokadEntry[]
): MonthWiseDaySummary[] {
  const map = new Map<string, MonthWiseDaySummary>();
  const ensure = (dt: string) => {
    let row = map.get(dt);
    if (!row) {
      row = {
        date: dt,
        saleCount: 0,
        saleTotal: 0,
        purchaseTotal: 0,
        jamaCash: 0,
        naamCash: 0,
        netCashFlow: 0,
      };
      map.set(dt, row);
    }
    return row;
  };

  for (const inv of invoices) {
    if (inv.is_deleted || !inv.date.startsWith(monthPrefix)) continue;
    if (inv.type === 'sale') {
      const r = ensure(inv.date);
      r.saleCount++;
      r.saleTotal = round2(r.saleTotal + inv.grandTotal);
    } else if (inv.type === 'purchase') {
      const r = ensure(inv.date);
      r.purchaseTotal = round2(r.purchaseTotal + inv.grandTotal);
    }
  }

  for (const rk of rokadEntries) {
    if (rk.is_deleted || !rk.date.startsWith(monthPrefix)) continue;
    const r = ensure(rk.date);
    if (rk.side === 'jama') r.jamaCash = round2(r.jamaCash + rk.cashAmount);
    else r.naamCash = round2(r.naamCash + rk.cashAmount);
    r.netCashFlow = round2(r.jamaCash - r.naamCash);
  }

  return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
}

