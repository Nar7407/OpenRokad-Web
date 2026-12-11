import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTalpatiExpression,
  calculateQuintalBillingQty,
  convertToBaseStockUnits,
} from './talpati';
import {
  computeCascadingDiscount,
  calculateInvoiceLine,
  calculateInvoiceTotals,
  calculateCashReturn,
} from './billingMath';
import {
  mapRokadToJournal,
  mapInvoiceToJournal,
  buildAllJournals,
  computeTrialBalance,
  computeRokadCashForDate,
  computeFardiAging,
  computeStockValuation,
} from './accounting';
import { mergeSyncEnvelopes, generateRoomSqliteSqlDump } from './syncAdapters';
import type {
  CompanySettings,
  InventoryItem,
  Invoice,
  Party,
  RokadEntry,
  SyncEnvelope,
} from '../types/models';

const sampleTextileItem: InventoryItem = {
  id: 'itm_tex',
  name: 'Cotton Shirting',
  nameHi: 'कॉटन शर्टिंग',
  barcode: '101',
  hsnCode: '520821',
  category: 'Textile',
  primaryUnit: 'THN',
  secondaryUnit: 'MTR',
  conversionFactor: 50,
  talpatiMode: true,
  mrp: 250,
  wholesaleRate: 200,
  retailRate: 230,
  costPrice: 7500, // 150/mtr
  marginPercent: 25,
  gstPercent: 5,
  cessPercent: 0,
  taxSlabs: [
    { minRate: 0, maxRate: 1000, gstPercent: 5 },
    { minRate: 1000.01, maxRate: 999999, gstPercent: 12 },
  ],
  reorderLevel: 50,
  openingStock: 500,
  godownStock: { g1: 200, g2: 100 },
  batches: [
    { id: 'b1', batchNo: 'OLD', purchaseRate: 7000, mrp: 250, qty: 150, godownId: 'g1', receivedDate: '2026-09-01' },
    { id: 'b2', batchNo: 'NEW', purchaseRate: 8000, mrp: 250, qty: 200, godownId: 'g2', receivedDate: '2026-11-15' },
  ],
  variants: [],
  updated_at: 1000,
};

test('Talpati parser evaluates addition and multiplication cuts accurately', () => {
  const res1 = parseTalpatiExpression('49.5 + 48.5 + 50.5');
  assert.equal(res1.isValid, true);
  assert.equal(res1.pieces, 3);
  assert.equal(res1.totalQty, 148.5);

  const res2 = parseTalpatiExpression('5 * 49.5');
  assert.equal(res2.isValid, true);
  assert.equal(res2.pieces, 5);
  assert.equal(res2.totalQty, 247.5);

  const res3 = parseTalpatiExpression('2*48.5 + 50');
  assert.equal(res3.isValid, true);
  assert.equal(res3.pieces, 3);
  assert.equal(res3.totalQty, 147);

  const bad = parseTalpatiExpression('12 + abc');
  assert.equal(bad.isValid, false);
});

test('Multi-unit and Quintal packet+weight conversion', () => {
  assert.equal(calculateQuintalBillingQty(98.5), 0.985);
  assert.equal(convertToBaseStockUnits('primary', 3, 24), 72);
  assert.equal(convertToBaseStockUnits('secondary', 15, 24), 15);
  assert.equal(convertToBaseStockUnits('quintal', 0.985, 50, 98.5), 98.5);
});

test('Cascading multi-tier discount (5% + 3% + 1%)', () => {
  const { discountAmount } = computeCascadingDiscount(10000, '5+3+1');
  // 10000 * 0.95 * 0.97 * 0.99 = 9122.85 => discount = 877.15
  assert.equal(discountAmount, 877.15);
});

test('Tax-Exclusive vs Tax-Inclusive and CGST/SGST vs IGST & Return line in same bill', () => {
  const exclIntra = calculateInvoiceLine({
    lineId: '1',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '49.5 + 48.5 + 50.5',
    unitUsed: 'secondary',
    rate: 100,
    taxMode: 'exclusive',
    discountExpr: '5+3',
    isInterState: false,
  });
  assert.equal(exclIntra.piecesCount, 3);
  assert.equal(exclIntra.netQty, 148.5);
  // Gross = 14850, discount 5+3 = 1165.73 => taxable = 13684.27
  assert.equal(exclIntra.taxableValue, 13684.27);
  assert.equal(exclIntra.igstAmount, 0);
  assert.equal(exclIntra.cgstAmount + exclIntra.sgstAmount, Math.round(13684.27 * 0.05 * 100) / 100);

  const inclInter = calculateInvoiceLine({
    lineId: '2',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '10',
    unitUsed: 'secondary',
    rate: 105, // 105 inclusive of 5% GST => 100 taxable + 5 IGST
    taxMode: 'inclusive',
    discountExpr: '',
    isInterState: true,
  });
  assert.equal(inclInter.taxableValue, 1000);
  assert.equal(inclInter.igstAmount, 50);
  assert.equal(inclInter.lineTotal, 1050);

  // Return line reduces bill total and baseUnitDelta is negative
  const retLine = calculateInvoiceLine({
    lineId: '3',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: true,
    qtyInput: '2',
    unitUsed: 'secondary',
    rate: 105,
    taxMode: 'inclusive',
    discountExpr: '',
    isInterState: true,
  });
  assert.equal(retLine.lineTotal, -210);
  assert.equal(retLine.baseUnitDelta, -2);

  const totals = calculateInvoiceTotals([inclInter, retLine], {
    freight: 100,
    hamali: 50,
    packing: 0,
    autoRoundOff: true,
    roundOffAmount: 0,
  });
  assert.equal(totals.grandTotal, 990);
});

test('Cash Return Calculator returns exact change', () => {
  const { changeToReturn, shortage } = calculateCashReturn(3652, 4000);
  assert.equal(changeToReturn, 348);
  assert.equal(shortage, 0);
});

test('Silent Double-Entry Engine splits Rokad single line (Cash + Discount + Interest) and stays balanced', () => {
  const rokad: RokadEntry = {
    id: 'r1',
    date: '2026-12-09',
    side: 'jama',
    partyId: 'p1',
    partyName: 'Bharat Store',
    partyNameHi: 'भारत स्टोर',
    cashAmount: 10000,
    discountAmount: 200,
    interestOrExpenseAmount: 300,
    interestExpenseLabel: 'Interest',
    paymentChannel: 'cash',
    narration: 'Settlement',
    updated_at: 1000,
  };
  const jrn = mapRokadToJournal(rokad);
  const sumIn = jrn.lines.reduce((s, l) => s + l.inflowSide, 0);
  const sumOut = jrn.lines.reduce((s, l) => s + l.outflowSide, 0);
  assert.equal(sumIn, sumOut);
  assert.equal(sumIn, 10200);
  // Party credited = 10000 + 200 - 300 = 9900
  const partyLine = jrn.lines.find((l) => l.accountId === 'party_p1');
  assert.equal(partyLine?.outflowSide, 9900);
});

test('Trial Balance, Rokad Closing Cash, Fardi Aging, and FIFO Stock Valuation', () => {
  const settings: CompanySettings = {
    id: 'default',
    activeFirmId: 'f1',
    firms: [],
    firmName: 'Test Firm',
    firmNameHi: 'टेस्ट फर्म',
    financialYear: 'FY 2026-27',
    tagline: '',
    gstin: '08AAAAA0000A1Z5',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: '',
    phone: '',
    upiId: 'test@upi',
    upiPayeeName: 'Test',
    openingCashBalance: 20000,
    openingBankBalance: 50000,
    salePrefix: 'S/',
    purchasePrefix: 'P/',
    estimatePrefix: 'E/',
    challanPrefix: 'C/',
    language: 'en',
    notation: 'mahajani',
    freezeDate: '',
    activeUserId: 'u1',
    users: [],
    requirePinLock: false,
    deviceId: 'DEV1',
    syncConfig: { provider: 'none', endpointUrl: '', apiKeyOrToken: '', lanPeerUrl: '', lastSyncedAt: null, autoBackupOnExit: false },
    updated_at: 1000,
  };

  const party: Party = {
    id: 'p1',
    name: 'Sharma Kirana',
    nameHi: 'शर्मा किराना',
    alias: 'Sharma',
    role: 'customer',
    phone: '9999999999',
    whatsapp: '919999999999',
    gstin: '08BBBBB1111B1Z2',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: '',
    creditLimitAmount: 15000,
    creditLimitDays: 30,
    openingBalance: 5000,
    updated_at: 1000,
  };

  const saleLine = calculateInvoiceLine({
    lineId: 's1',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '100',
    unitUsed: 'secondary',
    rate: 150,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
  });
  const tot = calculateInvoiceTotals([saleLine], {
    freight: 0,
    hamali: 0,
    packing: 0,
    autoRoundOff: true,
    roundOffAmount: 0,
  });
  const inv: Invoice = {
    id: 'i1',
    invoiceNo: 'S/001',
    type: 'sale',
    date: '2026-11-25', // 14 days before 2026-12-09 (0-30 bucket)
    partyId: 'p1',
    partyName: party.name,
    partyNameHi: party.nameHi,
    partyGstin: party.gstin,
    partyStateCode: '08',
    isInterState: false,
    priceTier: 'wholesale',
    lines: [saleLine],
    addLess: { freight: 0, hamali: 0, packing: 0, autoRoundOff: true, roundOffAmount: tot.roundOffAmount },
    subTotalTaxable: tot.subTotalTaxable,
    totalDiscount: tot.totalDiscount,
    totalCgst: tot.totalCgst,
    totalSgst: tot.totalSgst,
    totalIgst: tot.totalIgst,
    totalCess: tot.totalCess,
    grandTotal: tot.grandTotal, // 15750
    paymentMode: 'credit',
    amountReceived: 0,
    cashTendered: 0,
    cashChange: 0,
    notes: '',
    updated_at: 1000,
  };

  const rokad: RokadEntry = {
    id: 'r1',
    date: '2026-12-09',
    side: 'jama',
    partyId: 'p1',
    partyName: party.name,
    partyNameHi: party.nameHi,
    cashAmount: 3000,
    discountAmount: 0,
    interestOrExpenseAmount: 0,
    interestExpenseLabel: '',
    paymentChannel: 'cash',
    narration: 'Cash',
    updated_at: 1000,
  };

  const invJrn = mapInvoiceToJournal(inv);
  assert.ok(invJrn !== null);

  const journals = buildAllJournals(settings, [party], [inv], [rokad]);
  const tb = computeTrialBalance(journals);
  assert.equal(tb.isBalanced, true);
  assert.equal(tb.totalNaam, tb.totalJama);

  const cashDay = computeRokadCashForDate('2026-12-09', 20000, [rokad], [inv]);
  assert.equal(cashDay.openingForDay, 20000);
  assert.equal(cashDay.closingForDay, 23000);

  // Party balance = 5000 opening + 15750 sale - 3000 jama = 17750 (> 15000 credit limit!)
  // 15750 in 0-30 bucket, 2000 in 60+ bucket
  const fardi = computeFardiAging('2026-12-09', [party], [inv], [rokad], journals);
  assert.equal(fardi[0].netPending, 17750);
  assert.equal(fardi[0].bucket0to30, 15750);
  assert.equal(fardi[0].bucket60Plus, 2000);
  assert.equal(fardi[0].overCreditLimit, true);

  // FIFO Valuation: 300 units in stock. Newest batch has 200 units @ 8000/50=160 (32000), remaining 100 from older batch @ 7000/50=140 (14000) => 46000
  const val = computeStockValuation([sampleTextileItem]);
  assert.equal(val.totalFifoValue, 46000);
  // Net Purchase: 300 * (7500/50 = 150) = 45000
  assert.equal(val.totalNetPurchaseValue, 45000);
});

test('Sync LWW envelope merge and Android Room SQLite dump', () => {
  const local: SyncEnvelope[] = [
    { id: 'party:p1', entity_type: 'party', updated_at: 200, device_id: 'WEB', is_deleted: false, payload: { name: 'Local New' }, sync_status: 'pending' },
    { id: 'party:p2', entity_type: 'party', updated_at: 100, device_id: 'WEB', is_deleted: false, payload: { name: 'Old' }, sync_status: 'synced' },
  ];
  const remote: SyncEnvelope[] = [
    { id: 'party:p1', entity_type: 'party', updated_at: 150, device_id: 'AND', is_deleted: false, payload: { name: 'Remote Older' } },
    { id: 'party:p2', entity_type: 'party', updated_at: 300, device_id: 'AND', is_deleted: false, payload: { name: 'Remote Newer' } },
  ];
  const merged = mergeSyncEnvelopes(local, remote);
  assert.equal(merged.toApplyLocally.length, 1);
  assert.equal(merged.toApplyLocally[0].id, 'party:p2');
  assert.equal(merged.toPushRemotely.length, 1);
  assert.equal(merged.toPushRemotely[0].id, 'party:p1');
  assert.equal(merged.conflictsResolved, 2);

  const sql = generateRoomSqliteSqlDump(local);
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS sync_events'));
  assert.ok(sql.includes('INSERT OR REPLACE INTO sync_events'));
});

test('Counter cash sale with linked Rokad entry settles party to zero without double-counting', () => {
  const settings: CompanySettings = {
    id: 'default',
    activeFirmId: 'f1',
    firms: [],
    firmName: 'Test Firm',
    firmNameHi: 'टेस्ट फर्म',
    financialYear: 'FY 2026-27',
    tagline: '',
    gstin: '08AAAAA0000A1Z5',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: '',
    phone: '',
    upiId: 'test@upi',
    upiPayeeName: 'Test',
    openingCashBalance: 10000,
    openingBankBalance: 0,
    salePrefix: 'S/',
    purchasePrefix: 'P/',
    estimatePrefix: 'E/',
    challanPrefix: 'C/',
    language: 'en',
    notation: 'mahajani',
    freezeDate: '',
    activeUserId: 'u1',
    users: [],
    requirePinLock: false,
    deviceId: 'DEV1',
    syncConfig: { provider: 'none', endpointUrl: '', apiKeyOrToken: '', lanPeerUrl: '', lastSyncedAt: null, autoBackupOnExit: false },
    updated_at: 1000,
  };
  const walkIn: Party = {
    id: 'p_walkin',
    name: 'Cash Counter',
    nameHi: 'नकद काउंटर',
    alias: 'Walk-in',
    role: 'customer',
    phone: '',
    whatsapp: '',
    gstin: '',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: '',
    creditLimitAmount: 0,
    creditLimitDays: 0,
    openingBalance: 0,
    updated_at: 1000,
  };
  const line = calculateInvoiceLine({
    lineId: 'c1',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '10',
    unitUsed: 'secondary',
    rate: 200,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
  });
  const tot = calculateInvoiceTotals([line], {
    freight: 0,
    hamali: 0,
    packing: 0,
    autoRoundOff: true,
    roundOffAmount: 0,
  });
  const inv: Invoice = {
    id: 'inv_cash_1',
    invoiceNo: 'S/099',
    type: 'sale',
    date: '2026-12-09',
    partyId: walkIn.id,
    partyName: walkIn.name,
    partyNameHi: walkIn.nameHi,
    partyGstin: '',
    partyStateCode: '08',
    isInterState: false,
    priceTier: 'retail',
    lines: [line],
    addLess: { freight: 0, hamali: 0, packing: 0, autoRoundOff: true, roundOffAmount: 0 },
    subTotalTaxable: tot.subTotalTaxable,
    totalDiscount: 0,
    totalCgst: tot.totalCgst,
    totalSgst: tot.totalSgst,
    totalIgst: 0,
    totalCess: 0,
    grandTotal: tot.grandTotal, // 2100
    paymentMode: 'cash',
    amountReceived: tot.grandTotal,
    cashTendered: 2500,
    cashChange: 400,
    notes: '',
    updated_at: 1000,
  };
  const linkedRokad: RokadEntry = {
    id: 'rkd_linked_1',
    date: '2026-12-09',
    side: 'jama',
    partyId: walkIn.id,
    partyName: walkIn.name,
    partyNameHi: walkIn.nameHi,
    cashAmount: tot.grandTotal,
    discountAmount: 0,
    interestOrExpenseAmount: 0,
    interestExpenseLabel: '',
    paymentChannel: 'cash',
    narration: 'Against Bill #S/099',
    linkedInvoiceId: inv.id,
    updated_at: 1000,
  };

  const journals = buildAllJournals(settings, [walkIn], [inv], [linkedRokad]);
  const tb = computeTrialBalance(journals);
  assert.equal(tb.isBalanced, true);

  const partyRow = tb.rows.find((r) => r.accountId === `party_${walkIn.id}`);
  assert.equal(partyRow?.netAmount, 0);

  const cashRow = tb.rows.find((r) => r.accountId === 'sys_cash');
  assert.equal(cashRow?.netAmount, 10000 + tot.grandTotal);
});

test('ERP Engines: GSTIN checksum, Mahajani interest sandbox, Loan EMI, TDS, BRS, Salary, Pen-Drive checksum', async () => {
  const {
    validateAndLookupGstin,
    computeGstinChecksum,
    simulatePartyInterest,
    calculateLoanEmi,
    calculateTdsDeduction,
    parseBankCsv,
    reconcileBankStatement,
    calculateEmployeeSalary,
  } = await import('./erpEngines');
  const { buildPenDriveDeltaPackage, verifyPenDriveDeltaPackage } = await import('./syncAdapters');

  // GSTIN checksum + state auto-extract
  const checkDigit = computeGstinChecksum('08AAFCB3310M1Z');
  const validGstin = `08AAFCB3310M1Z${checkDigit}`;
  const gRes = validateAndLookupGstin(validGstin);
  assert.equal(gRes.valid, true);
  assert.equal(gRes.checksumOk, true);
  assert.equal(gRes.stateCode, '08');
  assert.equal(gRes.stateName, 'Rajasthan');

  // Mahajani interest with 10 grace days (1.5%/mo = 18% p.a. on 360-day basis)
  const sim = simulatePartyInterest(
    [{ id: '1', date: '2026-10-01', description: 'Bill 1', naamAmount: 100000, jamaAmount: 0 }],
    '2026-10-31',
    'mahajani',
    1.5,
    10
  );
  // 30 days - 10 grace days = 20 chargeable days: 100000 * 0.18 * (20/360) = 1000
  assert.equal(sim.totalInterest, 1000);
  assert.equal(sim.netWithInterest, 101000);

  // Loan EMI reducing vs flat
  const emiRed = calculateLoanEmi(100000, 12, 12, 'reducing');
  assert.ok(emiRed.monthlyEmi > 8800 && emiRed.monthlyEmi < 8900);
  const emiFlat = calculateLoanEmi(100000, 12, 12, 'flat');
  assert.equal(emiFlat.totalInterest, 12000);

  // TDS calculation
  const tds = calculateTdsDeduction(50000, '194C');
  assert.equal(tds.aboveThreshold, true);
  assert.equal(tds.tdsAmount, 500);
  assert.equal(tds.netPayable, 49500);

  // BRS auto-reconciliation
  const csvRows = parseBankCsv('Date,Description,Ref,Withdrawal,Deposit\n2026-12-08,NEFT Patel,UTR9988,0,12500');
  assert.equal(csvRows.length, 1);
  const brs = reconcileBankStatement(csvRows, [
    {
      id: 'rk_b1',
      date: '2026-12-08',
      side: 'jama',
      partyId: 'p1',
      partyName: 'Patel Agro',
      partyNameHi: 'पटेल',
      cashAmount: 12500,
      discountAmount: 0,
      interestOrExpenseAmount: 0,
      interestExpenseLabel: '',
      paymentChannel: 'bank',
      utrOrChequeNo: 'UTR9988',
      narration: 'NEFT',
      updated_at: 1000,
    },
  ]);
  assert.equal(brs[0].status, 'matched');

  // Salary calculation (daily wage + OT + bonus - advance)
  const sal = calculateEmployeeSalary(
    {
      id: 'e1',
      name: 'Raju',
      designation: 'Helper',
      phone: '',
      wageBasis: 'daily',
      baseRate: 500,
      overtimeHourlyRate: 100,
      openingAdvance: 0,
      updated_at: 1000,
    },
    26,
    5,
    1000,
    1500
  );
  // 26*500=13000 + 5*100=500 + 1000 = 14500 gross; - 1500 = 13000 net
  assert.equal(sal.grossPay, 14500);
  assert.equal(sal.netPay, 13000);

  // Pen-Drive delta package checksum verification
  const pkg = buildPenDriveDeltaPackage(
    'PC-01',
    [{ id: 'rokad:r1', entity_type: 'rokad', updated_at: 500, device_id: 'PC-01', is_deleted: false, payload: {}, sync_status: 'pending' }],
    true,
    true
  );
  const ver = verifyPenDriveDeltaPackage(pkg);
  assert.equal(ver.valid, true);
  assert.equal(ver.eventCount, 1);
});

test('EZY Rokad Audit Upgrade: Uchanti double-entry settlement, Last 3 Deals, Smart Mistake Finder, UPI/WhatsApp builders', async () => {
  const { getRecentItemRates } = await import('./accounting');
  const { runSmartMistakeFinder } = await import('./erpEngines');
  const { buildUpiPaymentUri, buildWhatsAppShareUrl } = await import('../utils/keyboardNav');

  const settings: CompanySettings = {
    id: 'default',
    activeFirmId: 'f1',
    firms: [],
    firmName: 'Test Firm',
    firmNameHi: 'टेस्ट फर्म',
    financialYear: 'FY 2026-27',
    tagline: '',
    gstin: '08AAAAA0000A1Z5',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: '',
    phone: '',
    upiId: 'merchant@upi',
    upiPayeeName: 'Test Firm',
    openingCashBalance: 10000,
    openingBankBalance: 0,
    salePrefix: 'S/',
    purchasePrefix: 'P/',
    estimatePrefix: 'E/',
    challanPrefix: 'C/',
    language: 'en',
    notation: 'mahajani',
    freezeDate: '',
    activeUserId: 'u1',
    users: [],
    requirePinLock: false,
    deviceId: 'DEV1',
    syncConfig: { provider: 'none', endpointUrl: '', apiKeyOrToken: '', lanPeerUrl: '', lastSyncedAt: null, autoBackupOnExit: false },
    updated_at: 1000,
  };

  // 1. Uchanti Issue (₹2000 Naam) + Settle as Expense (₹0 extra cash, ₹2000 expense) => Trial Balance stays balanced & Uchanti clears to 0
  const uchIssue: RokadEntry = {
    id: 'rk_u1',
    voucherNo: 'UCH-01',
    date: '2026-12-09',
    side: 'naam',
    partyId: 'uchanti_u1',
    partyName: 'Uchanti: Driver Ramesh',
    partyNameHi: 'उचंती: रमेश',
    cashAmount: 2000,
    discountAmount: 0,
    interestOrExpenseAmount: 0,
    interestExpenseLabel: '',
    paymentChannel: 'cash',
    narration: 'Diesel advance',
    updated_at: 1000,
  };
  const uchSettleExpense: RokadEntry = {
    id: 'rk_u2',
    voucherNo: 'UCE-01',
    date: '2026-12-09',
    side: 'naam',
    partyId: 'uchanti_u1',
    partyName: 'Uchanti: Driver Ramesh',
    partyNameHi: 'उचंती खर्च: रमेश',
    cashAmount: 0,
    discountAmount: 0,
    interestOrExpenseAmount: 2000,
    interestExpenseLabel: 'Diesel bill settled',
    paymentChannel: 'cash',
    narration: 'Settled Uchanti to Shop Expense',
    updated_at: 1001,
  };
  const journals = buildAllJournals(settings, [], [], [uchIssue, uchSettleExpense]);
  const tb = computeTrialBalance(journals);
  assert.equal(tb.isBalanced, true);
  const cashRow = tb.rows.find((r) => r.accountId === 'sys_cash');
  assert.equal(cashRow?.netAmount, 8000); // 10000 - 2000 (no double cash deduction on expense settlement!)
  const uchRow = tb.rows.find((r) => r.accountId === 'party_uchanti_u1');
  assert.equal(uchRow?.netAmount, 0); // Cleared to 0
  const expRow = tb.rows.find((r) => r.accountId === 'sys_expense');
  assert.equal(expRow?.netAmount, 2000); // Booked cleanly into Shop Expense

  // 2. Last 3 Deals returns qty, discountExpr, and prioritizes sameParty
  const saleLineA = calculateInvoiceLine({
    lineId: 'la',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '15',
    unitUsed: 'secondary',
    rate: 215,
    taxMode: 'exclusive',
    discountExpr: '5+2',
    isInterState: false,
  });
  const saleLineB = calculateInvoiceLine({
    lineId: 'lb',
    item: sampleTextileItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '25',
    unitUsed: 'secondary',
    rate: 225,
    taxMode: 'exclusive',
    discountExpr: '3',
    isInterState: false,
  });
  const invOther: Invoice = {
    id: 'inv_o',
    invoiceNo: 'S/10',
    type: 'sale',
    date: '2026-12-09',
    partyId: 'p_other',
    partyName: 'Other Party',
    partyNameHi: 'अन्य पार्टी',
    partyGstin: '',
    partyStateCode: '08',
    isInterState: false,
    priceTier: 'wholesale',
    lines: [saleLineB],
    addLess: { freight: 0, hamali: 0, packing: 0, autoRoundOff: true, roundOffAmount: 0 },
    subTotalTaxable: saleLineB.taxableValue,
    totalDiscount: saleLineB.discountAmount,
    totalCgst: saleLineB.cgstAmount,
    totalSgst: saleLineB.sgstAmount,
    totalIgst: 0,
    totalCess: 0,
    grandTotal: saleLineB.lineTotal,
    paymentMode: 'credit',
    amountReceived: 0,
    cashTendered: 0,
    cashChange: 0,
    notes: '',
    updated_at: 2000,
  };
  const invSame: Invoice = {
    ...invOther,
    id: 'inv_s',
    invoiceNo: 'S/09',
    date: '2026-12-05',
    partyId: 'p_target',
    partyName: 'Target Party',
    lines: [saleLineA],
  };
  const deals = getRecentItemRates(sampleTextileItem.id, 'p_target', 'sale', [invOther, invSame]);
  assert.equal(deals.length, 2);
  assert.equal(deals[0].sameParty, true); // Target party prioritized first!
  assert.equal(deals[0].qty, 15);
  assert.equal(deals[0].rate, 215);
  assert.equal(deals[0].discountExpr, '5+2');

  // 3. Smart Mistake Finder flags negative cash, open Uchanti, duplicate parties, missing HSN
  const dupP1: Party = {
    id: 'dp1', name: 'Duplicate Trader', nameHi: 'डुप्लिकेट', alias: '', role: 'customer',
    phone: '', whatsapp: '', gstin: '', stateCode: '08', stateName: 'Rajasthan', address: '',
    creditLimitAmount: 0, creditLimitDays: 30, openingBalance: 0, updated_at: 1000,
  };
  const dupP2: Party = { ...dupP1, id: 'dp2' };
  const badItem: InventoryItem = { ...sampleTextileItem, id: 'bad_itm', hsnCode: '', godownStock: { g1: -5 } };
  const issues = runSmartMistakeFinder(settings, [dupP1, dupP2], [badItem], [], [], {}, true, {
    closingCashToday: -500,
    openUchantiCount: 1,
    openUchantiTotal: 1500,
  });
  assert.ok(issues.some((i) => i.id === 'diag_neg_cash'));
  assert.ok(issues.some((i) => i.fixType === 'open_uchanti'));
  assert.ok(issues.some((i) => i.fixType === 'zero_negative_stock'));
  assert.ok(issues.some((i) => i.fixType === 'set_item_hsn'));
  assert.ok(issues.some((i) => i.fixType === 'merge_duplicate_parties'));

  // 4. UPI payment URI and WhatsApp share URL builders
  const upi = buildUpiPaymentUri({ upiId: 'merchant@upi', payeeName: 'Test Firm', amount: 1250.5, note: 'Bill S/01' });
  assert.ok(upi.startsWith('upi://pay?'));
  assert.ok(upi.includes('pa=merchant%40upi'));
  assert.ok(upi.includes('am=1250.50'));
  const wa = buildWhatsAppShareUrl('9829012345', 'Hello Takada');
  assert.ok(wa.includes('https://wa.me/919829012345?text=Hello%20Takada'));
});

test('Auto-Sync Engine: deterministic LWW device_id tie-break, Drive delta parsing, user_id isolation & URL validation', async () => {
  const {
    buildDriveDeltaFileName,
    isIncomingEnvelopeNewer,
    mergeSyncEnvelopes,
    outboxRecordToEnvelope,
    parseDeltaBatchPayload,
    validateHttpEndpointUrl,
  } = await import('./syncAdapters');

  // 1. Deterministic LWW with exact timestamp tie-break by device_id
  assert.equal(
    isIncomingEnvelopeNewer(
      { updated_at: 5000, device_id: 'ANDROID-01' },
      { updated_at: 5000, device_id: 'PC-99' }
    ),
    true // 'PC-99' > 'ANDROID-01'
  );
  assert.equal(
    isIncomingEnvelopeNewer(
      { updated_at: 5000, device_id: 'PC-99' },
      { updated_at: 5000, device_id: 'ANDROID-01' }
    ),
    false
  );

  const tiedMerge = mergeSyncEnvelopes(
    [
      {
        id: 'party:p1',
        entity_type: 'party',
        entity_id: 'p1',
        updated_at: 5000,
        device_id: 'ANDROID-01',
        user_id: 'sub_123',
        is_deleted: false,
        payload: { id: 'p1', name: 'Old Name' },
        sync_status: 'synced',
      },
    ],
    [
      {
        id: 'party:p1',
        entity_type: 'party',
        entity_id: 'p1',
        updated_at: 5000,
        device_id: 'PC-99',
        user_id: 'sub_123',
        is_deleted: false,
        payload: { id: 'p1', name: 'Winning Tie Name' },
        sync_status: 'synced',
      },
    ]
  );
  assert.equal(tiedMerge.toApplyLocally.length, 1);
  assert.equal(tiedMerge.conflictsResolved, 1);
  assert.equal(tiedMerge.toApplyLocally[0].payload.name, 'Winning Tie Name');

  // 2. Drive delta filename & outbox conversion
  const fname = buildDriveDeltaFileName('PC-SHOP 01!', 1733900000000);
  assert.equal(fname, 'delta_PC-SHOP01_1733900000000.json');

  const env = outboxRecordToEnvelope({
    id: 'out_1',
    entity_type: 'rokad',
    entity_id: 'rkd_1',
    updated_at: 1733900000001,
    device_id: 'PC-01',
    user_id: 'sub_abc',
    is_deleted: false,
    payload: { id: 'rkd_1', cashAmount: 500 },
    sync_status: 'pending',
  });
  assert.equal(env.id, 'rokad:rkd_1');
  assert.equal(env.user_id, 'sub_abc');

  // 3. Parse Drive batch enforcing user_id isolation & valid entity_type
  const parsed = parseDeltaBatchPayload(
    {
      format: 'openrokad_delta_v1',
      device_id: 'ANDROID-02',
      user_id: 'sub_abc',
      created_at: 1733900000002,
      count: 3,
      deltas: [
        {
          id: 'out_ok',
          entity_type: 'party',
          entity_id: 'p_ok',
          updated_at: 1000,
          device_id: 'ANDROID-02',
          user_id: 'sub_abc',
          is_deleted: false,
          payload: { id: 'p_ok', name: 'Valid' },
          sync_status: 'pending',
        },
        {
          id: 'out_other_user',
          entity_type: 'party',
          entity_id: 'p_wrong',
          updated_at: 1000,
          device_id: 'ANDROID-99',
          user_id: 'sub_OTHER_USER',
          is_deleted: false,
          payload: { id: 'p_wrong', name: 'Should Be Filtered' },
          sync_status: 'pending',
        },
        {
          id: 'out_bad_type',
          entity_type: 'malicious_table',
          entity_id: 'x1',
          updated_at: 1000,
          device_id: 'ANDROID-02',
          user_id: 'sub_abc',
          is_deleted: false,
          payload: { id: 'x1' },
          sync_status: 'pending',
        },
      ],
    },
    'sub_abc'
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].entity_id, 'p_ok');

  // 4. Endpoint URL validation blocks unsafe schemes
  assert.equal(validateHttpEndpointUrl('https://pb.myshop.in///'), 'https://pb.myshop.in');
  assert.equal(validateHttpEndpointUrl('http://192.168.1.42:8787'), 'http://192.168.1.42:8787');
  assert.equal(validateHttpEndpointUrl('javascript:alert(1)'), null);
  assert.equal(validateHttpEndpointUrl('file:///etc/passwd'), null);
});

test('Multi-User Shop RBAC: 4-role permissions, live revocation, collision-free prefixes, invite codes & shop_id isolation', async () => {
  const {
    getDefaultPermissionsForRole,
    resolveEffectiveAccess,
    canAccessModule,
    getDeviceVoucherPrefix,
    buildPrefixedVoucherNo,
    generateInviteCode,
    normalizeInviteCode,
    isValidInviteCodeFormat,
    buildWhatsAppInviteUrl,
  } = await import('./rbac');
  const { parseDeltaBatchPayload } = await import('./syncAdapters');

  // 1. Default 4-role matrix
  const ownerPerms = getDefaultPermissionsForRole('OWNER');
  assert.equal(ownerPerms.canManageStaff, true);
  assert.equal(ownerPerms.canDeleteBills, true);
  assert.equal(ownerPerms.canViewGST, true);

  const counterPerms = getDefaultPermissionsForRole('COUNTER_OPERATOR');
  assert.equal(counterPerms.canEditBills, false);
  assert.equal(counterPerms.canDeleteBills, false);
  assert.equal(counterPerms.canEditPurchaseRate, false);
  assert.equal(counterPerms.canViewGST, false);
  assert.equal(counterPerms.canViewProfit, false);
  assert.equal(counterPerms.canManageStaff, false);

  const accPerms = getDefaultPermissionsForRole('ACCOUNTANT');
  assert.equal(accPerms.canViewGST, true);
  assert.equal(accPerms.canViewProfit, true);
  assert.equal(accPerms.canManageStaff, false);

  const mgrPerms = getDefaultPermissionsForRole('MANAGER');
  assert.equal(mgrPerms.canEditBills, true);
  assert.equal(mgrPerms.canDeleteBills, false);
  assert.equal(mgrPerms.canEditPurchaseRate, true);

  // 2. Module guards for COUNTER_OPERATOR vs OWNER
  assert.equal(canAccessModule('reports', counterPerms, 'COUNTER_OPERATOR').allowed, false);
  assert.equal(canAccessModule('purchase', counterPerms, 'COUNTER_OPERATOR').allowed, false);
  assert.equal(canAccessModule('tools', counterPerms, 'COUNTER_OPERATOR').allowed, false);
  assert.equal(canAccessModule('sale', counterPerms, 'COUNTER_OPERATOR').allowed, true);
  assert.equal(canAccessModule('rokad', counterPerms, 'COUNTER_OPERATOR').allowed, true);
  assert.equal(canAccessModule('reports', ownerPerms, 'OWNER').allowed, true);

  // 3. Live permission toggle & revocation override
  const revoked = resolveEffectiveAccess(
    {
      member_id: 'm1',
      shop_id: 'shop_1',
      shop_name: 'Sharma Traders',
      user_id: 'u2',
      email: 'raju@gmail.com',
      display_name: 'Raju',
      role: 'COUNTER_OPERATOR',
      device_prefix: 'C1-',
      is_active: false,
      permissions: { ...counterPerms, canGiveDiscount: false },
    },
    {
      id: 'local_1',
      name: 'Owner',
      role: 'Owner',
      shopRole: 'OWNER',
      pin: '',
      canCreate: true,
      canEdit: true,
      canDelete: true,
      canViewReports: true,
      canManageSettings: true,
    }
  );
  assert.equal(revoked.isRevoked, true);
  assert.equal(revoked.permissions.canGiveDiscount, false);

  // 4. Collision-free device prefixes (OWN-, C1-, C2-, ACC-)
  assert.equal(getDeviceVoucherPrefix('OWNER', 'DEV-1'), 'OWN-');
  assert.equal(getDeviceVoucherPrefix('ACCOUNTANT', 'DEV-1'), 'ACC-');
  assert.equal(getDeviceVoucherPrefix('COUNTER_OPERATOR', 'DEV-1', 'c2'), 'C2-');
  const nextCounterBill = buildPrefixedVoucherNo('C1-', 'INV/', ['OWN-INV/005', 'C1-INV/002', 'C2-INV/009']);
  assert.equal(nextCounterBill, 'C1-INV/003');
  const nextOwnerBill = buildPrefixedVoucherNo('OWN-', 'INV/', ['OWN-INV/005', 'C1-INV/002']);
  assert.equal(nextOwnerBill, 'OWN-INV/006');

  // 5. Unlimited 6-char invite code format & WhatsApp share URL
  const code = generateInviteCode();
  assert.equal(code.length, 6);
  assert.equal(isValidInviteCodeFormat(code), true);
  assert.equal(normalizeInviteCode(' ab-34 cd '), 'AB34CD');
  assert.equal(isValidInviteCodeFormat('12'), false);
  const waUrl = buildWhatsAppInviteUrl('Sharma Kirana', code, 'COUNTER_OPERATOR', 'https://shop.example.com');
  assert.ok(waUrl.startsWith('https://wa.me/?text='));
  assert.ok(waUrl.includes(encodeURIComponent(code)));

  // 6. Strict shop_id isolation in delta batch parsing
  const shopParsed = parseDeltaBatchPayload(
    {
      format: 'openrokad_delta_v1',
      device_id: 'C2-PC',
      user_id: 'staff_uid',
      shop_id: 'shop_A',
      created_at: 1733900000005,
      count: 2,
      deltas: [
        {
          id: 'out_same_shop',
          entity_type: 'invoice',
          entity_id: 'inv_1',
          updated_at: 2000,
          device_id: 'C2-PC',
          user_id: 'staff_uid',
          shop_id: 'shop_A',
          actor_email: 'raju@gmail.com',
          actor_role: 'COUNTER_OPERATOR',
          is_deleted: false,
          payload: { id: 'inv_1', invoiceNo: 'C2-INV/001' },
          sync_status: 'pending',
        },
        {
          id: 'out_other_shop',
          entity_type: 'invoice',
          entity_id: 'inv_2',
          updated_at: 2000,
          device_id: 'C9-PC',
          user_id: 'intruder_uid',
          shop_id: 'shop_B',
          is_deleted: false,
          payload: { id: 'inv_2', invoiceNo: 'C9-INV/001' },
          sync_status: 'pending',
        },
      ],
    },
    undefined,
    'shop_A'
  );
  assert.equal(shopParsed.length, 1);
  assert.equal(shopParsed[0].entity_id, 'inv_1');
  assert.equal(shopParsed[0].shop_id, 'shop_A');
});



