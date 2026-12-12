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
  computeTotalTransportWeightKg,
} from './billingMath';
import {
  mapRokadToJournal,
  mapInvoiceToJournal,
  buildAllJournals,
  computeGstReports,
  computeTrialBalance,
  computeRokadCashForDate,
  computeFardiAging,
  computeStockValuation,
  getLastPurchaseRate,
  getRecentPurchaseRates,
} from './accounting';
import {
  computeSimpleByaj,
  computeTakadaByajReport,
} from '../utils/takadaByajEngine';
import { buildCode128Rects, encodeCode128B } from '../utils/code128';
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

test('Startup Onboarding State Machine: 4 explicit states prevent auto Company Setup on launch or staff join', async () => {
  const { resolveOnboardingState } = await import('./onboardingState');

  // 1. Fresh unauthenticated boot -> SIGNED_OUT (NEVER OWNER_COMPANY_SETUP)
  assert.equal(
    resolveOnboardingState({
      hasProfile: false,
      hasActiveMembership: false,
      offlineLocalModeAccepted: false,
      ownerCompanySetupRequested: false,
      manualShopChoiceRequested: false,
    }),
    'SIGNED_OUT'
  );

  // 2. Unauthenticated user clicks "Continue in Offline Local Mode" -> READY straight to Rokad Panna
  assert.equal(
    resolveOnboardingState({
      hasProfile: false,
      hasActiveMembership: false,
      offlineLocalModeAccepted: true,
      ownerCompanySetupRequested: false,
      manualShopChoiceRequested: false,
    }),
    'READY'
  );

  // 3. Signed-in user with no row in shop_members -> NEEDS_SHOP_CHOICE (two-option modal)
  assert.equal(
    resolveOnboardingState({
      hasProfile: true,
      hasActiveMembership: false,
      offlineLocalModeAccepted: false,
      ownerCompanySetupRequested: false,
      manualShopChoiceRequested: false,
    }),
    'NEEDS_SHOP_CHOICE'
  );

  // 4. User explicitly clicks "Create My Shop (Owner)" -> OWNER_COMPANY_SETUP (ONLY path to Company Setup)
  assert.equal(
    resolveOnboardingState({
      hasProfile: true,
      hasActiveMembership: false,
      offlineLocalModeAccepted: false,
      ownerCompanySetupRequested: true,
      manualShopChoiceRequested: false,
    }),
    'OWNER_COMPANY_SETUP'
  );

  // 5. After Owner submits Start Clean Ledger / Skip OR Staff redeems 6-char invite code -> READY directly
  assert.equal(
    resolveOnboardingState({
      hasProfile: true,
      hasActiveMembership: true,
      offlineLocalModeAccepted: false,
      ownerCompanySetupRequested: false,
      manualShopChoiceRequested: false,
    }),
    'READY'
  );

  // 6. Autostart bypass skips SIGNED_OUT directly to READY
  assert.equal(
    resolveOnboardingState({
      hasProfile: false,
      hasActiveMembership: false,
      offlineLocalModeAccepted: false,
      ownerCompanySetupRequested: false,
      manualShopChoiceRequested: false,
      autostartBypass: true,
    }),
    'READY'
  );
});

test('Ezy Rokad Parity: Hold Bill 5-slot cap, Talpati auto-marka, Rokad Jama/Naam swap, Overdue Days & Takada WhatsApp', async () => {
  const {
    MAX_HOLD_BILLS,
    buildHoldBillLabel,
    buildSwappedRokadEntry,
    buildTakadaFardiWhatsAppSummary,
    buildTalpatiMarka,
    computeOverdueDays,
    findNextHoldBillSlot,
  } = await import('./ezyParity');

  // 1. Talpati auto-marka saves breakdown into InvoiceLine.marka
  assert.equal(
    buildTalpatiMarka('49.5+48.5+50.0'),
    '49.5+48.5+50.0 (3 pcs = 148)'
  );
  assert.equal(
    buildTalpatiMarka('5*48.5', 'Lot A'),
    '5*48.5 (5 pcs = 242.5) · Lot A'
  );
  assert.equal(buildTalpatiMarka('10', 'Loose'), 'Loose');

  const dualItem: InventoryItem = {
    id: 'itm_sugar',
    name: 'Sugar S-30',
    nameHi: 'चीनी S-30',
    barcode: '',
    hsnCode: '1701',
    category: 'Kirana',
    primaryUnit: 'BAG',
    secondaryUnit: 'KG',
    conversionFactor: 50,
    mrp: 2400,
    wholesaleRate: 2150,
    retailRate: 45,
    costPrice: 2000,
    marginPercent: 7.5,
    gstPercent: 5,
    cessPercent: 0,
    reorderLevel: 10,
    openingStock: 500,
    godownStock: { gdw_main: 500 },
    batches: [],
    variants: [],
    updated_at: 1000,
  };

  const talpatiLine = calculateInvoiceLine({
    lineId: 'ln_t1',
    item: dualItem,
    godownId: 'gdw_main',
    isReturn: false,
    qtyInput: '49.5+48.5+50.0',
    unitUsed: 'secondary',
    rate: 45,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
  });
  assert.equal(talpatiLine.netQty, 148);
  assert.equal(talpatiLine.piecesCount, 3);
  assert.equal(talpatiLine.marka, '49.5+48.5+50.0 (3 pcs = 148)');

  // 2. Hold Bill 5-slot cap and labels
  assert.equal(MAX_HOLD_BILLS, 5);
  const fullCarts = [0, 1, 2, 3, 4].map((slotIndex) => ({
    id: `hold_${slotIndex}`,
    slotIndex,
    label: `C${slotIndex}`,
    docType: 'sale' as const,
    partyId: 'p1',
    partyName: 'Sharma Kirana',
    date: '2026-12-12',
    priceTier: 'wholesale' as const,
    paymentMode: 'credit' as const,
    isRcm: false,
    vehicleNo: '',
    amountReceived: '',
    cashTendered: '',
    notes: '',
    addLess: { freight: 0, hamali: 0, packing: 0, autoRoundOff: true, roundOffAmount: 0 },
    rows: [],
    estimatedTotal: 1000,
    updated_at: 1000,
  }));
  assert.equal(findNextHoldBillSlot(fullCarts), -1);
  assert.equal(findNextHoldBillSlot(fullCarts.filter((c) => c.slotIndex !== 2)), 2);
  assert.equal(
    buildHoldBillLabel({ slotIndex: 0, partyName: 'Sharma Kirana', rows: [{ lineId: 'l1', itemId: 'itm_1', godownId: 'g1', variantLabel: '', isReturn: false, qtyInput: '1', unitUsed: 'primary', packetCount: 0, weightKg: 0, rate: 100, taxMode: 'exclusive', discountExpr: '' }] }),
    'Sharma Kirana (1)'
  );

  // 3. One-click Swap Jama <-> Naam flips side and JV/NV prefix
  const jamaEntry: RokadEntry = {
    id: 'rk_swap_1',
    voucherNo: 'OWN-JV/0004',
    date: '2026-12-12',
    side: 'jama',
    partyId: 'p1',
    partyName: 'Sharma Kirana',
    partyNameHi: 'शर्मा किराना',
    cashAmount: 5000,
    discountAmount: 100,
    interestOrExpenseAmount: 0,
    interestExpenseLabel: '',
    paymentChannel: 'cash',
    narration: 'Cash receipt',
    updated_at: 1000,
  };
  const swappedToNaam = buildSwappedRokadEntry(jamaEntry);
  assert.equal(swappedToNaam.side, 'naam');
  assert.equal(swappedToNaam.voucherNo, 'OWN-NV/0004');
  assert.equal(swappedToNaam.cashAmount, 5000);

  const swappedBack = buildSwappedRokadEntry(swappedToNaam);
  assert.equal(swappedBack.side, 'jama');
  assert.equal(swappedBack.voucherNo, 'OWN-JV/0004');

  // 4. Takada Fardi Overdue Days & WhatsApp Fardi summary
  assert.equal(computeOverdueDays(45, 30), 15);
  assert.equal(computeOverdueDays(20, 30), 0);
  assert.equal(computeOverdueDays(12, 0), 12);

  const fardiMsg = buildTakadaFardiWhatsAppSummary(
    'Shree Ganesh Traders',
    [
      {
        party: {
          id: 'p_od',
          name: 'Gupta Stores',
          nameHi: 'गुप्ता स्टोर्स',
          alias: '',
          role: 'customer',
          phone: '9829011111',
          whatsapp: '9829011111',
          gstin: '',
          stateCode: '08',
          stateName: 'Rajasthan',
          address: '',
          creditLimitAmount: 50000,
          creditLimitDays: 15,
          openingBalance: 12000,
          updated_at: 1000,
        },
        netPending: 12000,
        bucket0to30: 0,
        bucket31to60: 12000,
        bucket60Plus: 0,
        lastPaymentDate: null,
        oldestUnpaidDays: 40,
        overdueDays: 25,
        overCreditLimit: false,
      },
    ],
    '2026-12-12',
    'en'
  );
  assert.ok(fardiMsg.includes('Shree Ganesh Traders'));
  assert.ok(fardiMsg.includes('Gupta Stores'));
  assert.ok(fardiMsg.includes('25d overdue'));
});

test('Takada Fardi FIFO Byaj engine, BYAJ_DEBIT zero-cash invariant, Code128B & Orders exclusion', () => {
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
    openingCashBalance: 50000,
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
    syncConfig: {
      provider: 'none',
      endpointUrl: '',
      apiKeyOrToken: '',
      lanPeerUrl: '',
      lastSyncedAt: null,
      autoBackupOnExit: false,
    },
    updated_at: 1000,
  };

  const party: Party = {
    id: 'p_fardi',
    name: 'Shree Balaji Kirana',
    nameHi: 'श्री बालाजी किराना',
    alias: 'SBK',
    role: 'customer',
    phone: '9829012345',
    whatsapp: '919829012345',
    gstin: '',
    stateCode: '08',
    stateName: 'Rajasthan',
    address: 'Market Yard',
    area: 'Market Yard',
    areaOrRoute: 'Market Yard',
    creditLimitAmount: 100000,
    creditLimitDays: 15,
    creditDays: 15,
    monthlyInterestRate: 1.5,
    openingBalance: 10000,
    updated_at: 1000,
  };

  const sale1: Invoice = {
    id: 'inv_s1',
    invoiceNo: 'S/001',
    type: 'sale',
    date: '2026-11-01',
    partyId: party.id,
    partyName: party.name,
    partyNameHi: party.nameHi,
    partyGstin: '',
    partyStateCode: '08',
    isInterState: false,
    priceTier: 'wholesale',
    lines: [
      calculateInvoiceLine({
        lineId: 'l1',
        item: sampleTextileItem,
        godownId: 'g1',
        isReturn: false,
        qtyInput: '10',
        unitUsed: 'secondary',
        rate: 2000,
        taxMode: 'exclusive',
        discountExpr: '',
        isInterState: false,
      }),
    ],
    addLess: { freight: 0, hamali: 0, packing: 0, autoRoundOff: false, roundOffAmount: 0 },
    subTotalTaxable: 20000,
    totalDiscount: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalIgst: 0,
    totalCess: 0,
    grandTotal: 20000,
    paymentMode: 'credit',
    amountReceived: 0,
    cashTendered: 0,
    cashChange: 0,
    notes: '',
    updated_at: 2000,
  };

  const receipt: RokadEntry = {
    id: 'rkd_rec_1',
    voucherNo: 'JV/001',
    date: '2026-11-20',
    side: 'jama',
    partyId: party.id,
    partyName: party.name,
    partyNameHi: party.nameHi,
    cashAmount: 15000,
    discountAmount: 0,
    interestOrExpenseAmount: 0,
    interestExpenseLabel: '',
    paymentChannel: 'cash',
    narration: 'Part payment',
    updated_at: 3000,
  };

  // FIFO: ₹15,000 Jama settles ₹10,000 OPENING + ₹5,000 of S/001 => ₹15,000 pending on S/001
  // Due date = 2026-11-01 + 15d = 2026-11-16; asOf 2026-12-16 => 30 overdue days
  // Simple Byaj = 15000 * 1.5 * 30 / (100 * 30) = 225.00
  const withGrace = computeTakadaByajReport([party], [sale1], [receipt], {
    asOfDate: '2026-12-16',
    useGlobalRateOverride: false,
    globalMonthlyRate: 2,
    applyCreditGrace: true,
    openingDate: '2026-10-01',
  });
  assert.equal(withGrace.parties.length, 1);
  assert.equal(withGrace.parties[0].totalReceivable, 15000);
  assert.equal(withGrace.parties[0].bills.length, 1);
  assert.equal(withGrace.parties[0].bills[0].voucherNo, 'S/001');
  assert.equal(withGrace.parties[0].bills[0].settledAmount, 5000);
  assert.equal(withGrace.parties[0].bills[0].overdueDays, 30);
  assert.equal(withGrace.parties[0].calculatedByaj, 225);
  assert.equal(computeSimpleByaj(15000, 1.5, 30), 225);

  // Global override @ 2%/mo without grace (45 days): 15000 * 2 * 45 / 3000 = 450
  const noGraceGlobal = computeTakadaByajReport([party], [sale1], [receipt], {
    asOfDate: '2026-12-16',
    useGlobalRateOverride: true,
    globalMonthlyRate: 2,
    applyCreditGrace: false,
    openingDate: '2026-10-01',
  });
  assert.equal(noGraceGlobal.parties[0].calculatedByaj, 450);

  // Posting BYAJ_DEBIT increases Party Lena by ₹225, keeps Trial Balance balanced, and leaves Cash Box untouched
  const byajDebit: RokadEntry = {
    id: 'byaj_1',
    voucherNo: 'OWN-BYAJ/0001',
    voucherType: 'BYAJ_DEBIT',
    date: '2026-12-16',
    side: 'naam',
    partyId: party.id,
    partyName: party.name,
    partyNameHi: party.nameHi,
    cashAmount: 0,
    discountAmount: 0,
    interestOrExpenseAmount: 225,
    interestExpenseLabel: 'Byaj @ 1.5%/mo',
    paymentChannel: 'cash',
    narration: 'Posted Byaj Debit',
    updated_at: 4000,
  };
  const journals = buildAllJournals(settings, [party], [sale1], [receipt, byajDebit]);
  const tb = computeTrialBalance(journals);
  assert.equal(tb.isBalanced, true);
  const partyTbRow = tb.rows.find((r) => r.accountId === `party_${party.id}`);
  assert.equal(partyTbRow?.netAmount, 15225);
  const cashSummary = computeRokadCashForDate(
    '2026-12-16',
    settings.openingCashBalance,
    [receipt, byajDebit],
    [sale1]
  );
  assert.equal(cashSummary.closingForDay, 50000 + 15000);

  // Sale Order & Purchase Order excluded from GST reports and financial journals
  const saleOrder: Invoice = { ...sale1, id: 'so_1', invoiceNo: 'SO/001', type: 'sale_order' };
  const purchaseInv: Invoice = {
    ...sale1,
    id: 'pur_1',
    invoiceNo: 'P/001',
    type: 'purchase',
    date: '2026-11-10',
    lines: [{ ...sale1.lines[0], rate: 1650 }],
  };
  assert.equal(mapInvoiceToJournal(saleOrder), null);
  const gstCheck = computeGstReports([saleOrder]);
  assert.equal(gstCheck.gstr1B2C.length, 0);
  assert.equal(gstCheck.gstr3b.outwardTaxable, 0);
  const lastPur = getLastPurchaseRate(sampleTextileItem.id, [sale1, purchaseInv]);
  assert.equal(lastPur?.rate, 1650);

  // Code128B encoder generates valid start/stop bars & SVG rects
  const encoded = encodeCode128B('8901234567890');
  assert.ok(encoded.modules.startsWith('11010010000'));
  assert.ok(encoded.modules.endsWith('1100011101011'));
  const svgRects = buildCode128Rects('8901234567890');
  assert.ok(svgRects.rects.length > 20);
  assert.ok(svgRects.viewBoxWidth > encoded.totalWidth);
});

test('Ezy Rokad Gold & Kachchi Mandi Parity: Vikray Parchi, Mandi Tax/Brokerage, Transport Weight, Service/Fixed Asset routing, Last 5 Purchase Rates, GSTR-2B CSV & E-Way JSON', async () => {
  const { generateEwayBillJson, parseGstr2bCsv } = await import('./erpEngines');

  // 1. Service item (zero baseUnitDelta, excluded from transport weight) & Fixed Asset (zero stock delta, routes to sys_fixed_assets)
  const serviceItem: InventoryItem = {
    ...sampleTextileItem,
    id: 'itm_srv_job',
    name: 'Transport & Job Work',
    nameHi: 'जॉब वर्क सेवा',
    primaryUnit: 'SRV',
    secondaryUnit: 'SRV',
    conversionFactor: 1,
    isServiceItem: true,
    gstPercent: 18,
    taxSlabs: undefined,
  };
  const fixedAssetItem: InventoryItem = {
    ...sampleTextileItem,
    id: 'itm_fa_laptop',
    name: 'Billing Counter Computer',
    nameHi: 'बिलिंग कंप्यूटर',
    primaryUnit: 'PCS',
    secondaryUnit: 'PCS',
    conversionFactor: 1,
    isFixedAsset: true,
    gstPercent: 18,
    taxSlabs: undefined,
  };
  const mandiGrainItem: InventoryItem = {
    ...sampleTextileItem,
    id: 'itm_wheat',
    name: 'Sharbati Wheat',
    nameHi: 'शरबती गेहूं',
    primaryUnit: 'BAG',
    secondaryUnit: 'KG',
    conversionFactor: 50,
    gstPercent: 0,
    taxSlabs: undefined,
  };

  const srvLine = calculateInvoiceLine({
    lineId: 'srv_1',
    item: serviceItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '1',
    unitUsed: 'primary',
    rate: 1000,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
  });
  assert.equal(srvLine.baseUnitDelta, 0);
  assert.equal(srvLine.isServiceItem, true);

  const faLine = calculateInvoiceLine({
    lineId: 'fa_1',
    item: fixedAssetItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '1',
    unitUsed: 'primary',
    rate: 40000,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
    serialNumbers: ['SN-LAP-001'],
  });
  assert.equal(faLine.baseUnitDelta, 0);
  assert.equal(faLine.isFixedAsset, true);
  assert.deepEqual(faLine.serialNumbers, ['SN-LAP-001']);

  const kgLine = calculateInvoiceLine({
    lineId: 'w_1',
    item: mandiGrainItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '49.5 + 48.5 + 50.5',
    unitUsed: 'secondary', // KG
    rate: 30,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
  });
  const qtlLine = calculateInvoiceLine({
    lineId: 'w_2',
    item: mandiGrainItem,
    godownId: 'g1',
    isReturn: false,
    qtyInput: '1',
    unitUsed: 'quintal',
    packetCount: 2,
    weightKg: 98.5,
    rate: 2800,
    taxMode: 'exclusive',
    discountExpr: '',
    isInterState: false,
  });

  // 2. Total Transport Weight = 148.5 kg + 98.5 kg = 247 kg (service item excluded!)
  assert.equal(computeTotalTransportWeightKg([kgLine, qtlLine, srvLine]), 247);

  // 3. Add/Less includes Mandi Tax + Brokerage
  const mandiTotals = calculateInvoiceTotals([kgLine], {
    freight: 200,
    hamali: 50,
    packing: 0,
    mandiTax: 75,
    brokerage: 45,
    autoRoundOff: false,
    roundOffAmount: 0,
  });
  assert.equal(mandiTotals.grandTotal, Math.round((kgLine.lineTotal + 200 + 50 + 75 + 45) * 100) / 100);

  // 4. Vikray Parchi is excluded from financial journals & GST reports
  const vikrayParchi: Invoice = {
    id: 'vp_1',
    invoiceNo: 'VP/0001',
    type: 'vikray_parchi',
    date: '2026-12-12',
    partyId: 'p_mandi',
    partyName: 'Kisan Mandi Buyer',
    partyNameHi: 'किसान मंडी',
    partyGstin: '',
    partyStateCode: '08',
    isInterState: false,
    priceTier: 'wholesale',
    lines: [kgLine],
    addLess: { freight: 200, hamali: 50, packing: 0, mandiTax: 75, brokerage: 45, autoRoundOff: false, roundOffAmount: 0 },
    subTotalTaxable: mandiTotals.subTotalTaxable,
    totalDiscount: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalIgst: 0,
    totalCess: 0,
    grandTotal: mandiTotals.grandTotal,
    paymentMode: 'credit',
    amountReceived: 0,
    cashTendered: 0,
    cashChange: 0,
    totalTransportWeightKg: 148.5,
    notes: '',
    updated_at: 5000,
  };
  assert.equal(mapInvoiceToJournal(vikrayParchi), null);
  const vpGst = computeGstReports([vikrayParchi]);
  assert.equal(vpGst.gstr3b.outwardTaxable, 0);

  // 5. Fixed Asset purchase routes to sys_fixed_assets and stays strictly balanced
  const faTot = calculateInvoiceTotals([faLine], {
    freight: 0,
    hamali: 0,
    packing: 0,
    autoRoundOff: false,
    roundOffAmount: 0,
  });
  const faPurchase: Invoice = {
    ...vikrayParchi,
    id: 'pur_fa_1',
    invoiceNo: 'P/FA01',
    type: 'purchase',
    lines: [faLine],
    addLess: { freight: 0, hamali: 0, packing: 0, autoRoundOff: false, roundOffAmount: 0 },
    subTotalTaxable: faTot.subTotalTaxable,
    totalCgst: faTot.totalCgst,
    totalSgst: faTot.totalSgst,
    grandTotal: faTot.grandTotal,
  };
  const faJournal = mapInvoiceToJournal(faPurchase);
  assert.ok(faJournal !== null);
  const faAccountLine = faJournal.lines.find((l) => l.accountId === 'sys_fixed_assets');
  assert.equal(faAccountLine?.inflowSide, 40000);
  const faInflow = Math.round(faJournal.lines.reduce((s, l) => s + l.inflowSide, 0) * 100) / 100;
  const faOutflow = Math.round(faJournal.lines.reduce((s, l) => s + l.outflowSide, 0) * 100) / 100;
  assert.equal(faInflow, faOutflow);

  // 6. Last 5 Purchase Rates returned newest-first
  const purchaseHistory: Invoice[] = [1, 2, 3, 4, 5, 6].map((n) => ({
    ...faPurchase,
    id: `p_hist_${n}`,
    invoiceNo: `P/00${n}`,
    date: `2026-12-0${n}`,
    lines: [{ ...kgLine, rate: 25 + n }],
    updated_at: 1000 * n,
  }));
  const recent5 = getRecentPurchaseRates(mandiGrainItem.id, purchaseHistory, 5);
  assert.equal(recent5.length, 5);
  assert.equal(recent5[0].rate, 31); // newest (n=6)
  assert.equal(recent5[4].rate, 27); // 5th newest (n=2)

  // 7. GSTR-2B CSV parser supports IGST+CGST+SGST columns
  const csvRows = parseGstr2bCsv(
    'GSTIN,Trade Name,Invoice Number,Invoice Date,Taxable Value,IGST,CGST,SGST\n08AABCU9603R1ZM,Shree Mills,PUR-101,2026-12-05,10000,0,250,250\n27AABCU9603R1Z9,Mumbai Agro,INV-99,2026-12-08,20000,1000,0,0'
  );
  assert.equal(csvRows.length, 2);
  assert.equal(csvRows[0].invoiceNo, 'PUR-101');
  assert.equal(csvRows[0].gstAmount, 500);
  assert.equal(csvRows[1].taxableValue, 20000);
  assert.equal(csvRows[1].gstAmount, 1000);

  // 8. E-Way Bill JSON includes transporterId and transDistance
  const ewaySettings: CompanySettings = {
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
    address: 'Jaipur',
    phone: '',
    upiId: '',
    upiPayeeName: '',
    openingCashBalance: 0,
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
  const ewayJson = generateEwayBillJson(
    { ...faPurchase, type: 'sale', transporterName: 'Jaipur Cargo', transporterId: '08TRNSP1234A1Z5', vehicleNo: 'RJ14GA1234', distanceKm: 185 },
    ewaySettings
  ) as { billLists: Array<{ transporterId: string; transDistance: number; vehicleNo: string }> };
  assert.equal(ewayJson.billLists[0].transporterId, '08TRNSP1234A1Z5');
  assert.equal(ewayJson.billLists[0].transDistance, 185);
  assert.equal(ewayJson.billLists[0].vehicleNo, 'RJ14GA1234');
});





