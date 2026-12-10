import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  FileJson,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import type {
  CompanySettings,
  Godown,
  InventoryItem,
  Invoice,
  InvoiceAddLess,
  InvoiceLine,
  InvoiceType,
  Language,
  Party,
  TaxMode,
  UserRoleProfile,
  VoucherAttachment,
} from '../types/models';
import {
  calculateCashReturn,
  calculateInvoiceLine,
  calculateInvoiceTotals,
} from '../engine/billingMath';
import { getRecentItemRates } from '../engine/accounting';
import { generateEwayBillJson } from '../engine/erpEngines';
import { parseTalpatiExpression } from '../engine/talpati';
import {
  deleteInvoice,
  generateId,
  saveInvoiceWithStockAndRokad,
} from '../db/database';
import {
  formatDisplayDate,
  formatINR,
  todayISO,
} from '../i18n/translations';
import { InvoicePrintModal } from './InvoicePrintModal';
import { ScanAttachModal } from './ScanAttachModal';

interface FastBillingViewProps {
  lang: Language;
  initialType: InvoiceType;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  parties: Party[];
  items: InventoryItem[];
  godowns: Godown[];
  invoices: Invoice[];
  partyBalances: Record<string, number>;
}

interface DraftRow {
  lineId: string;
  itemId: string;
  godownId: string;
  variantLabel: string;
  isReturn: boolean;
  qtyInput: string;
  unitUsed: 'primary' | 'secondary' | 'quintal';
  packetCount: number;
  weightKg: number;
  rate: number;
  taxMode: TaxMode;
  discountExpr: string;
}

export const FastBillingView: React.FC<FastBillingViewProps> = ({
  lang,
  initialType,
  settings,
  activeUser,
  parties,
  items,
  godowns,
  invoices,
  partyBalances,
}) => {
  const activeParties = useMemo(() => parties.filter((p) => !p.is_deleted), [parties]);
  // Respect "Hide Unseasonable / Dead Stock" flag in active billing dropdowns
  const billableItems = useMemo(
    () => items.filter((i) => !i.is_deleted && !i.isHiddenUnseasonable),
    [items]
  );
  const activeGodowns = useMemo(() => godowns.filter((g) => !g.is_deleted), [godowns]);
  const defaultGodownId =
    activeGodowns.find((g) => g.isDefault)?.id ?? activeGodowns[0]?.id ?? 'gdw_main';

  const [docType, setDocType] = useState<InvoiceType>(initialType);
  const [date, setDate] = useState<string>(todayISO());
  const [partyId, setPartyId] = useState<string>(activeParties[1]?.id ?? activeParties[0]?.id ?? '');
  const [priceTier, setPriceTier] = useState<'wholesale' | 'retail'>('wholesale');
  const [paymentMode, setPaymentMode] = useState<'credit' | 'cash' | 'upi' | 'bank'>('credit');
  const [isRcm, setIsRcm] = useState<boolean>(false);
  const [vehicleNo, setVehicleNo] = useState<string>('');
  const [amountReceived, setAmountReceived] = useState<string>('');
  const [cashTendered, setCashTendered] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [attachments, setAttachments] = useState<VoucherAttachment[]>([]);
  const [showScanModal, setShowScanModal] = useState(false);
  const [convertedFromChallanId, setConvertedFromChallanId] = useState<string | undefined>(undefined);
  const [activeItemContextId, setActiveItemContextId] = useState<string>(billableItems[0]?.id ?? '');
  const [saveMessage, setSaveMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);

  const [addLess, setAddLess] = useState<InvoiceAddLess>({
    freight: 0,
    hamali: 0,
    packing: 0,
    autoRoundOff: true,
    roundOffAmount: 0,
  });

  useEffect(() => {
    setDocType(initialType);
  }, [initialType]);

  useEffect(() => {
    if (!partyId && activeParties.length > 0) {
      setPartyId(activeParties[1]?.id ?? activeParties[0].id);
    }
  }, [partyId, activeParties]);

  const nextInvoiceNo = useMemo(() => {
    const prefix =
      docType === 'sale'
        ? settings.salePrefix
        : docType === 'purchase'
          ? settings.purchasePrefix
          : docType === 'challan'
            ? settings.challanPrefix
            : docType === 'stock_only'
              ? 'STK/'
              : settings.estimatePrefix;
    const count = invoices.filter((i) => !i.is_deleted && i.type === docType).length + 1;
    return `${prefix}${String(count).padStart(3, '0')}`;
  }, [docType, invoices, settings]);

  const [invoiceNo, setInvoiceNo] = useState<string>(nextInvoiceNo);
  useEffect(() => {
    setInvoiceNo(nextInvoiceNo);
  }, [nextInvoiceNo]);

  const selectedParty = useMemo(
    () => activeParties.find((p) => p.id === partyId) ?? activeParties[0],
    [activeParties, partyId]
  );

  const isInterState = Boolean(
    selectedParty && selectedParty.stateCode && selectedParty.stateCode !== settings.stateCode
  );

  function createDefaultRow(item?: InventoryItem): DraftRow {
    const chosen = item ?? billableItems[0];
    const special = selectedParty?.specialRates?.find((r) => r.itemId === chosen?.id);
    const defaultUnit: 'primary' | 'secondary' | 'quintal' = chosen?.talpatiMode
      ? 'secondary'
      : chosen?.quintalMode
        ? 'quintal'
        : 'primary';
    const defaultRate =
      special?.rate ??
      (docType === 'purchase'
        ? chosen?.costPrice ?? 0
        : priceTier === 'retail'
          ? chosen?.retailRate ?? 0
          : chosen?.wholesaleRate ?? 0);

    return {
      lineId: generateId('ln'),
      itemId: chosen?.id ?? '',
      godownId: defaultGodownId,
      variantLabel: chosen?.variants?.[0]?.label ?? '',
      isReturn: false,
      qtyInput: '1',
      unitUsed: defaultUnit,
      packetCount: chosen?.quintalMode ? 1 : 0,
      weightKg: chosen?.quintalMode ? 100 : 0,
      rate: defaultRate,
      taxMode: 'exclusive',
      discountExpr: selectedParty?.defaultDiscountExpr ?? '',
    };
  }

  const [rows, setRows] = useState<DraftRow[]>(() =>
    billableItems.length > 0 ? [createDefaultRow(billableItems[0])] : []
  );

  useEffect(() => {
    if (rows.length === 0 && billableItems.length > 0) {
      setRows([createDefaultRow(billableItems[0])]);
      setActiveItemContextId(billableItems[0].id);
    }
  }, [billableItems]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const computedLines: InvoiceLine[] = useMemo(() => {
    return rows
      .map((row) => {
        const item = itemMap.get(row.itemId);
        if (!item) return null;
        return calculateInvoiceLine({
          lineId: row.lineId,
          item,
          godownId: row.godownId,
          variantLabel: row.variantLabel || undefined,
          isReturn: row.isReturn,
          qtyInput: row.qtyInput,
          unitUsed: row.unitUsed,
          packetCount: row.packetCount,
          weightKg: row.weightKg,
          rate: Number(row.rate) || 0,
          taxMode: row.taxMode,
          discountExpr: row.discountExpr,
          isInterState,
        });
      })
      .filter((x): x is InvoiceLine => x !== null);
  }, [rows, itemMap, isInterState]);

  const totals = useMemo(
    () => calculateInvoiceTotals(computedLines, addLess),
    [computedLines, addLess]
  );

  const cashCalc = useMemo(
    () => calculateCashReturn(totals.grandTotal, Number(cashTendered) || 0),
    [totals.grandTotal, cashTendered]
  );

  const currentPartyBalance = selectedParty ? (partyBalances[selectedParty.id] ?? 0) : 0;
  const projectedBalance =
    docType === 'sale'
      ? currentPartyBalance +
        totals.grandTotal -
        (paymentMode === 'credit' ? 0 : Number(amountReceived) || totals.grandTotal)
      : currentPartyBalance;
  const creditLimitExceeded = Boolean(
    selectedParty &&
      docType === 'sale' &&
      selectedParty.creditLimitAmount > 0 &&
      projectedBalance > selectedParty.creditLimitAmount
  );

  const focusedItem = itemMap.get(activeItemContextId) ?? billableItems[0];
  const focusedItemTotalStock = focusedItem
    ? Object.values(focusedItem.godownStock).reduce((s, q) => s + q, 0)
    : 0;

  const recentRates = useMemo(
    () =>
      activeItemContextId
        ? getRecentItemRates(
            activeItemContextId,
            partyId,
            docType === 'stock_only' ? 'purchase' : docType,
            invoices
          )
        : [],
    [activeItemContextId, partyId, docType, invoices]
  );

  const openChallans = useMemo(
    () =>
      invoices.filter(
        (i) => !i.is_deleted && i.type === 'challan' && !i.convertedToInvoiceId
      ),
    [invoices]
  );

  // Ctrl+S keyboard shortcut to Save & Print active bill
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveBill(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function updateRow(lineId: string, patch: Partial<DraftRow>) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.lineId !== lineId) return r;
        const next = { ...r, ...patch };
        if (patch.itemId && patch.itemId !== r.itemId) {
          const item = itemMap.get(patch.itemId);
          if (item) {
            setActiveItemContextId(item.id);
            const special = selectedParty?.specialRates?.find((sr) => sr.itemId === item.id);
            next.unitUsed = item.talpatiMode
              ? 'secondary'
              : item.quintalMode
                ? 'quintal'
                : 'primary';
            next.rate =
              special?.rate ??
              (docType === 'purchase'
                ? item.costPrice
                : priceTier === 'retail'
                  ? item.retailRate
                  : item.wholesaleRate);
            next.variantLabel = item.variants?.[0]?.label ?? '';
            if (item.quintalMode) {
              next.packetCount = 2;
              next.weightKg = 98.5;
            }
          }
        }
        return next;
      })
    );
  }

  function handleAddRow() {
    const nextItem = billableItems[rows.length % billableItems.length];
    const row = createDefaultRow(nextItem);
    setRows((prev) => [...prev, row]);
    if (nextItem) setActiveItemContextId(nextItem.id);
  }

  function handleRemoveRow(lineId: string) {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.lineId !== lineId) : prev));
  }

  function handleLoadChallan(challan: Invoice) {
    setDocType('sale');
    setPartyId(challan.partyId);
    setConvertedFromChallanId(challan.id);
    setAddLess(challan.addLess);
    setNotes(`Converted from Delivery Challan ${challan.invoiceNo}`);
    setRows(
      challan.lines.map((l) => ({
        lineId: generateId('ln'),
        itemId: l.itemId,
        godownId: l.godownId,
        variantLabel: l.variantLabel ?? '',
        isReturn: l.isReturn,
        qtyInput: l.qtyInput,
        unitUsed: l.unitUsed,
        packetCount: l.packetCount ?? 0,
        weightKg: l.weightKg ?? 0,
        rate: l.rate,
        taxMode: l.taxMode,
        discountExpr: l.discountExpr,
      }))
    );
    setSaveMessage(`Loaded Challan ${challan.invoiceNo} into Sales Invoice.`);
  }

  function buildInvoiceObject(): Invoice | null {
    if (!selectedParty || computedLines.length === 0) return null;
    const paidNow =
      paymentMode === 'credit'
        ? 0
        : amountReceived !== ''
          ? Number(amountReceived)
          : totals.grandTotal;
    return {
      id: generateId('inv'),
      invoiceNo: invoiceNo.trim() || nextInvoiceNo,
      type: docType,
      date,
      partyId: selectedParty.id,
      partyName: selectedParty.name,
      partyNameHi: selectedParty.nameHi,
      partyGstin: selectedParty.gstin,
      partyStateCode: selectedParty.stateCode,
      isInterState,
      isRcm,
      priceTier,
      lines: computedLines,
      addLess: { ...addLess, roundOffAmount: totals.roundOffAmount },
      subTotalTaxable: totals.subTotalTaxable,
      totalDiscount: totals.totalDiscount,
      totalCgst: totals.totalCgst,
      totalSgst: totals.totalSgst,
      totalIgst: totals.totalIgst,
      totalCess: totals.totalCess,
      grandTotal: totals.grandTotal,
      paymentMode,
      amountReceived: paidNow,
      cashTendered: Number(cashTendered) || 0,
      cashChange: cashCalc.changeToReturn,
      convertedFromChallanId,
      vehicleNo: vehicleNo.trim() || undefined,
      attachments: attachments.length > 0 ? attachments : undefined,
      notes: notes.trim(),
      updated_at: Date.now(),
    };
  }

  async function handleSaveBill(openPrintAfter: boolean) {
    setErrorMessage('');
    if (!activeUser.canCreate) {
      setErrorMessage(`Role "${activeUser.role}" does not have permission to create vouchers.`);
      return;
    }
    const invoice = buildInvoiceObject();
    if (!invoice) {
      setErrorMessage('Select a party and at least one valid item row.');
      return;
    }
    try {
      await saveInvoiceWithStockAndRokad(invoice);
      setSaveMessage(
        `${invoice.invoiceNo} saved (${formatINR(invoice.grandTotal)}). Stock & ledgers updated.`
      );
      setConvertedFromChallanId(undefined);
      setCashTendered('');
      setAmountReceived('');
      setAttachments([]);
      if (openPrintAfter) {
        setPrintInvoice(invoice);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save bill.');
    }
  }

  function handleExportEwayBillJson() {
    const inv = buildInvoiceObject();
    if (!inv) return;
    const payload = generateEwayBillJson(inv, settings);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `EWayBill_${inv.invoiceNo.replace(/[^\w-]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setSaveMessage(`NIC E-Way Bill JSON generated for ${inv.invoiceNo}.`);
  }

  /** Purchase Bill Import from Vendor JSON / CSV */
  async function handleImportPurchaseFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setDocType('purchase');
      if (file.name.endsWith('.json')) {
        const data = JSON.parse(text) as {
          invoiceNo?: string;
          lines?: Array<{ name?: string; qty?: number; rate?: number }>;
        };
        if (data.invoiceNo) setInvoiceNo(data.invoiceNo);
        if (Array.isArray(data.lines) && data.lines.length > 0) {
          setRows(
            data.lines.map((l) => {
              const matched =
                billableItems.find((i) =>
                  i.name.toLowerCase().includes((l.name ?? '').toLowerCase())
                ) ?? billableItems[0];
              return {
                ...createDefaultRow(matched),
                qtyInput: String(l.qty ?? 1),
                rate: Number(l.rate) || matched.costPrice,
              };
            })
          );
        }
        setSaveMessage(`Imported purchase bill lines from ${file.name}.`);
      } else {
        // CSV: itemName,qty,rate
        const csvLines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(1);
        const importedRows: DraftRow[] = csvLines.map((line) => {
          const [nm, qty, rt] = line.split(',').map((c) => c.trim());
          const matched =
            billableItems.find((i) => i.name.toLowerCase().includes((nm ?? '').toLowerCase())) ??
            billableItems[0];
          return {
            ...createDefaultRow(matched),
            qtyInput: qty || '1',
            rate: Number(rt) || matched.costPrice,
          };
        });
        if (importedRows.length > 0) setRows(importedRows);
        setSaveMessage(`Imported ${importedRows.length} purchase lines from CSV.`);
      }
    } catch {
      setErrorMessage('Invalid vendor purchase JSON/CSV file.');
    }
    e.target.value = '';
  }

  const recentBills = useMemo(
    () =>
      [...invoices]
        .filter((i) => !i.is_deleted)
        .sort((a, b) => b.updated_at - a.updated_at)
        .slice(0, 6),
    [invoices]
  );

  return (
    <div className="space-y-2.5">
      {/* Header Strip: Bill Type, Bill No, Date, Party (with live Due & Credit Limit), Place of Supply */}
      <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div className="inline-flex flex-wrap border border-[#CBD5E1] rounded overflow-hidden bg-slate-100" role="tablist">
            {(
              [
                ['sale', 'Tax Invoice (Sale)'],
                ['purchase', 'Purchase Bill'],
                ['estimate', 'Estimate'],
                ['challan', 'Challan'],
                ['stock_only', 'Inventory-Only'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={docType === k}
                onClick={() => setDocType(k)}
                className={`h-[30px] px-2.5 text-xs font-semibold border-r last:border-r-0 border-[#CBD5E1] whitespace-nowrap transition-colors ${
                  docType === k ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden">
              <button
                type="button"
                onClick={() => setPriceTier('wholesale')}
                className={`h-[28px] px-2 font-medium ${priceTier === 'wholesale' ? 'bg-[#0F172A] text-white' : 'bg-white text-slate-600'}`}
              >
                Wholesale
              </button>
              <button
                type="button"
                onClick={() => setPriceTier('retail')}
                className={`h-[28px] px-2 font-medium ${priceTier === 'retail' ? 'bg-[#0F172A] text-white' : 'bg-white text-slate-600'}`}
              >
                Retail
              </button>
            </div>

            {docType === 'purchase' && (
              <>
                <label className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRcm}
                    onChange={(e) => setIsRcm(e.target.checked)}
                    className="rounded border-slate-400"
                  />
                  RCM
                </label>
                <label className="h-[28px] inline-flex items-center gap-1 px-2 border border-[#CBD5E1] rounded bg-white hover:bg-slate-50 cursor-pointer font-medium">
                  <Upload className="w-3 h-3" />
                  Import Vendor Bill
                  <input type="file" accept=".json,.csv" onChange={handleImportPurchaseFile} className="hidden" />
                </label>
              </>
            )}

            {openChallans.length > 0 && (
              <select
                aria-label="Convert Delivery Challan"
                defaultValue=""
                onChange={(e) => {
                  const ch = openChallans.find((c) => c.id === e.target.value);
                  if (ch) handleLoadChallan(ch);
                  e.target.value = '';
                }}
                className="h-[28px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              >
                <option value="">Convert Challan ({openChallans.length})</option>
                {openChallans.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.invoiceNo} · {ch.partyName}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Core Header Inputs (34px dense) */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          <div className="md:col-span-4">
            <label htmlFor="bill-party" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Party Name
            </label>
            <select
              id="bill-party"
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              {activeParties.filter((p) => p.role !== 'expense_ledger').length === 0 ? (
                <option value="">-- No parties yet (Add in Parties · F5) --</option>
              ) : (
                activeParties
                  .filter((p) => p.role !== 'expense_ledger')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {lang === 'hi' ? p.nameHi : p.name}
                      {p.alias ? ` (${p.alias})` : ''}
                    </option>
                  ))
              )}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="bill-no" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Bill No
            </label>
            <input
              id="bill-no"
              value={invoiceNo}
              onChange={(e) => setInvoiceNo(e.target.value)}
              className="w-full h-[34px] px-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="bill-date" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Date
            </label>
            <input
              id="bill-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-[34px] px-2 text-xs font-mono tabular-nums bg-white border border-[#CBD5E1] rounded"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="bill-paymode" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Payment Mode
            </label>
            <select
              id="bill-paymode"
              value={paymentMode}
              onChange={(e) =>
                setPaymentMode(e.target.value as 'credit' | 'cash' | 'upi' | 'bank')
              }
              className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              <option value="credit">Credit (Udhar)</option>
              <option value="cash">Cash Counter</option>
              <option value="upi">UPI</option>
              <option value="bank">Bank / NEFT</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="bill-vehicle" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Place of Supply / Vehicle
            </label>
            <input
              id="bill-vehicle"
              value={vehicleNo}
              onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
              placeholder={`${selectedParty?.stateName ?? 'Rajasthan'} · RJ14...`}
              className="w-full h-[34px] px-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded"
            />
          </div>
        </div>

        {/* Inline Live Context Bar: Current Due, Credit Limit, Place of Supply */}
        {selectedParty && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Pending Balance:{' '}
                <strong
                  className={`font-mono tabular-nums ${
                    currentPartyBalance > 0
                      ? 'text-[#047857]'
                      : currentPartyBalance < 0
                        ? 'text-[#B91C1C]'
                        : 'text-slate-800'
                  }`}
                >
                  {formatINR(Math.abs(currentPartyBalance))}{' '}
                  {currentPartyBalance > 0 ? 'Lena' : currentPartyBalance < 0 ? 'Dena' : 'Settled'}
                </strong>
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-mono tabular-nums text-slate-600">
                Credit Limit: {selectedParty.creditLimitAmount > 0 ? formatINR(selectedParty.creditLimitAmount) : 'None'}
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-700">
                Place of Supply:{' '}
                <strong className="font-mono">
                  {selectedParty.stateCode} - {selectedParty.stateName} ({isInterState ? 'IGST' : 'CGST+SGST'})
                </strong>
              </span>
            </div>
            {creditLimitExceeded && (
              <span role="alert" className="inline-flex items-center gap-1 font-semibold text-[#B91C1C]">
                <AlertTriangle className="w-3.5 h-3.5" />
                Credit Limit Exceeded (Projected {formatINR(projectedBalance)})
              </span>
            )}
          </div>
        )}
      </div>

      {/* Spreadsheet Line-Item Grid with 1px #CBD5E1 Gridlines */}
      <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs min-w-[1000px]">
            <thead>
              <tr className="bg-[#0F172A] text-slate-100 h-[34px] text-[11px] font-semibold">
                <th className="px-2 w-[34px] text-center border-r border-slate-700">#</th>
                <th className="px-2 w-[255px] border-r border-slate-700">Item Name / Barcode / Godown</th>
                <th className="px-2 w-[74px] border-r border-slate-700">HSN</th>
                <th className="px-2 w-[180px] border-r border-slate-700">Talpati / Qty</th>
                <th className="px-2 w-[92px] border-r border-slate-700">Unit</th>
                <th className="px-2 w-[96px] text-right border-r border-slate-700">Rate (₹)</th>
                <th className="px-2 w-[78px] border-r border-slate-700">Disc %</th>
                <th className="px-2 w-[88px] border-r border-slate-700">Tax % / Mode</th>
                <th className="px-2 w-[112px] text-right border-r border-slate-700">Total (₹)</th>
                <th className="px-1 w-[36px]" aria-label="Remove row" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD5E1]">
              {rows.map((row, idx) => {
                const item = itemMap.get(row.itemId);
                const computed = computedLines[idx];
                const parsedExpr = parseTalpatiExpression(row.qtyInput);
                const avail = item?.godownStock[row.godownId] ?? 0;
                const negWarn =
                  docType !== 'purchase' &&
                  docType !== 'estimate' &&
                  docType !== 'stock_only' &&
                  computed &&
                  avail - computed.baseUnitDelta < 0;

                return (
                  <tr
                    key={row.lineId}
                    onFocus={() => setActiveItemContextId(row.itemId)}
                    className={row.isReturn ? 'bg-amber-50/50' : 'hover:bg-slate-50/60'}
                  >
                    <td className="px-1.5 text-center font-mono text-slate-500 border-r border-[#CBD5E1] align-top pt-2.5">
                      {idx + 1}
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top space-y-1">
                      <select
                        aria-label={`Row ${idx + 1} Item`}
                        value={row.itemId}
                        onChange={(e) => updateRow(row.lineId, { itemId: e.target.value })}
                        className="w-full h-[34px] px-1.5 text-xs font-medium bg-white border border-[#CBD5E1] rounded"
                      >
                        {billableItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {lang === 'hi' ? it.nameHi : it.name} [{it.barcode}]
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center justify-between gap-1">
                        <select
                          aria-label={`Row ${idx + 1} Godown`}
                          value={row.godownId}
                          onChange={(e) => updateRow(row.lineId, { godownId: e.target.value })}
                          className="h-[24px] px-1 text-[10.5px] bg-slate-50 border border-slate-200 rounded text-slate-600"
                        >
                          {activeGodowns.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name} ({item?.godownStock[g.id] ?? 0})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => updateRow(row.lineId, { isReturn: !row.isReturn })}
                          className={`h-[24px] px-1.5 rounded text-[10.5px] font-semibold inline-flex items-center gap-0.5 ${
                            row.isReturn
                              ? 'bg-[#B91C1C] text-white'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          {row.isReturn ? 'Return (-)' : 'Sale (+)'}
                        </button>
                      </div>
                      {negWarn && (
                        <div className="text-[10.5px] font-semibold text-[#B91C1C]">
                          Negative stock (Avail: {avail})
                        </div>
                      )}
                    </td>

                    <td className="px-2 pt-2.5 font-mono text-[11px] text-slate-600 border-r border-[#CBD5E1] align-top">
                      {item?.hsnCode ?? '—'}
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top">
                      {row.unitUsed === 'quintal' ? (
                        <div className="space-y-0.5">
                          <div className="grid grid-cols-2 gap-1">
                            <input
                              type="number"
                              aria-label={`Row ${idx + 1} Packets`}
                              value={row.packetCount}
                              onChange={(e) =>
                                updateRow(row.lineId, { packetCount: Number(e.target.value) || 0 })
                              }
                              placeholder="Pkt"
                              className="h-[34px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
                            />
                            <input
                              type="number"
                              step="0.1"
                              aria-label={`Row ${idx + 1} Weight Kg`}
                              value={row.weightKg}
                              onChange={(e) =>
                                updateRow(row.lineId, { weightKg: Number(e.target.value) || 0 })
                              }
                              placeholder="Kg"
                              className="h-[34px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
                            />
                          </div>
                          <div className="text-[10.5px] font-mono text-slate-500 px-0.5">
                            {row.packetCount} pkt · {row.weightKg} kg ={' '}
                            <strong className="text-slate-800">{computed?.netQty ?? 0} QTL</strong>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Quantity or Talpati Expression`}
                            value={row.qtyInput}
                            onChange={(e) => updateRow(row.lineId, { qtyInput: e.target.value })}
                            placeholder="49.5+48.5+50.5"
                            className={`w-full h-[34px] px-1.5 text-xs font-mono tabular-nums border rounded ${
                              parsedExpr.isValid ? 'border-[#CBD5E1]' : 'border-[#B91C1C] bg-red-50'
                            }`}
                          />
                          <div className="text-[10.5px] font-mono text-slate-500 px-0.5">
                            {parsedExpr.isValid
                              ? parsedExpr.isExpression
                                ? `${parsedExpr.pieces} pcs · Net ${parsedExpr.totalQty} ${item?.secondaryUnit ?? ''}`
                                : `Net ${computed?.netQty ?? 0} ${computed?.unitLabel ?? ''}`
                              : parsedExpr.error}
                          </div>
                        </div>
                      )}
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top">
                      <select
                        aria-label={`Row ${idx + 1} Unit`}
                        value={row.unitUsed}
                        onChange={(e) => {
                          const nextUnit = e.target.value as 'primary' | 'secondary' | 'quintal';
                          let nextRate = row.rate;
                          if (item) {
                            if (nextUnit === 'secondary') nextRate = item.retailRate;
                            else if (nextUnit === 'primary') {
                              nextRate =
                                item.conversionFactor > 1 && item.quintalMode
                                  ? Math.round((item.wholesaleRate * item.conversionFactor) / 100)
                                  : item.wholesaleRate;
                            } else nextRate = item.wholesaleRate;
                          }
                          updateRow(row.lineId, { unitUsed: nextUnit, rate: nextRate });
                        }}
                        className="w-full h-[34px] px-1 text-xs bg-white border border-[#CBD5E1] rounded"
                      >
                        <option value="primary">{item?.primaryUnit}</option>
                        <option value="secondary">{item?.secondaryUnit}</option>
                        <option value="quintal">QTL</option>
                      </select>
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top">
                      <input
                        type="number"
                        step="0.01"
                        aria-label={`Row ${idx + 1} Rate`}
                        value={row.rate}
                        onChange={(e) => updateRow(row.lineId, { rate: Number(e.target.value) || 0 })}
                        className="w-full h-[34px] px-1.5 text-xs font-mono tabular-nums text-right border border-[#CBD5E1] rounded"
                      />
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top">
                      <input
                        type="text"
                        aria-label={`Row ${idx + 1} Cascading Discount`}
                        value={row.discountExpr}
                        onChange={(e) => updateRow(row.lineId, { discountExpr: e.target.value })}
                        placeholder="5+3+1"
                        className="w-full h-[34px] px-1.5 text-xs font-mono border border-[#CBD5E1] rounded"
                      />
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top space-y-0.5">
                      <select
                        aria-label={`Row ${idx + 1} Tax Mode`}
                        value={row.taxMode}
                        onChange={(e) => updateRow(row.lineId, { taxMode: e.target.value as TaxMode })}
                        className="w-full h-[34px] px-1 text-[11px] bg-white border border-[#CBD5E1] rounded"
                      >
                        <option value="exclusive">{computed?.gstPercent ?? 0}% Excl</option>
                        <option value="inclusive">{computed?.gstPercent ?? 0}% Incl</option>
                      </select>
                    </td>

                    <td className="px-2 pt-2.5 text-right font-mono font-bold tabular-nums text-slate-900 border-r border-[#CBD5E1] align-top">
                      <span className={row.isReturn ? 'text-[#B91C1C]' : 'text-slate-900'}>
                        {formatINR(computed?.lineTotal ?? 0, false)}
                      </span>
                    </td>

                    <td className="p-1 text-center align-top pt-2">
                      <button
                        type="button"
                        onClick={() => handleRemoveRow(row.lineId)}
                        aria-label={`Remove line ${idx + 1}`}
                        className="p-1 text-slate-400 hover:text-[#B91C1C]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="px-3 py-1.5 bg-slate-50 border-t border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddRow}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-slate-800 bg-white border border-[#CBD5E1] rounded hover:bg-slate-100"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Row
            </button>
            <button
              type="button"
              onClick={() => setShowScanModal(true)}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-100"
            >
              <Paperclip className="w-3.5 h-3.5" />
              Scan / Attach ({attachments.length})
            </button>
            <button
              type="button"
              onClick={handleExportEwayBillJson}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-100"
            >
              <Truck className="w-3.5 h-3.5" />
              E-Way Bill JSON
            </button>
          </div>

          <input
            type="text"
            aria-label="Bill Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Lorry No. / Transport / Dispatch remark..."
            className="h-[30px] w-72 px-2 text-xs bg-white border border-[#CBD5E1] rounded"
          />
        </div>
      </div>

      {/* Bottom Dock: Left = Last 3 Rates + Available Stock + Cash Return; Right = Tax Breakup + Add/Less + Grand Total + Save & Print (Ctrl+S) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch">
        {/* Left Context & Cash Return Dock */}
        <div className="lg:col-span-6 bg-white border border-[#CBD5E1] rounded p-3 flex flex-col justify-between space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <span className="text-xs font-bold text-slate-800">
                Focused Item Intelligence · {focusedItem?.name ?? '—'}
              </span>
              <span className="text-xs font-mono font-bold tabular-nums text-[#047857]">
                Available Stock: {focusedItemTotalStock} {focusedItem?.secondaryUnit ?? ''}
              </span>
            </div>

            <div className="text-xs">
              <div className="text-[11px] font-semibold text-slate-500 mb-1">
                Last 3 Rates Sold / Purchased ({selectedParty?.name})
              </div>
              {recentRates.length === 0 ? (
                <div className="text-slate-400">No prior rate history for this item yet.</div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                  {recentRates.slice(0, 3).map((r, i) => (
                    <div key={`${r.invoiceNo}-${i}`} className="px-2.5 py-1 flex items-center justify-between font-mono text-[11px]">
                      <span className="font-sans text-slate-700">
                        {r.partyName} {r.sameParty ? '(This Party)' : ''}
                      </span>
                      <span className="text-slate-500">{formatDisplayDate(r.date)}</span>
                      <span className="font-bold text-slate-900">
                        {formatINR(r.rate)} / {r.unitLabel}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Cash Tendered / Change Return */}
          <div className="border-t border-slate-200 pt-2.5 grid grid-cols-3 gap-2 items-end">
            <div>
              <label htmlFor="cash-tendered" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                Cash Given by Customer
              </label>
              <input
                id="cash-tendered"
                type="number"
                value={cashTendered}
                onChange={(e) => {
                  setCashTendered(e.target.value);
                  if (Number(e.target.value) > 0 && paymentMode === 'credit') {
                    setPaymentMode('cash');
                  }
                }}
                placeholder="e.g. 4000"
                className="w-full h-[34px] px-2 text-xs font-mono tabular-nums text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="amount-received" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                Settled Now ₹
              </label>
              <input
                id="amount-received"
                type="number"
                disabled={paymentMode === 'credit'}
                value={paymentMode === 'credit' ? '0' : amountReceived || String(totals.grandTotal)}
                onChange={(e) => setAmountReceived(e.target.value)}
                className="w-full h-[34px] px-2 text-xs font-mono tabular-nums text-right border border-[#CBD5E1] rounded disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
            <div className="h-[34px] px-2.5 bg-[#ECFDF5] border border-emerald-200 rounded flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#047857]">Change:</span>
              <span
                data-testid="cash-return-change"
                className="text-xs font-mono font-bold tabular-nums text-[#047857]"
              >
                {formatINR(cashCalc.changeToReturn)}
              </span>
            </div>
          </div>
        </div>

        {/* Right Tax Breakup, Add/Less & Save Dock */}
        <div className="lg:col-span-6 bg-white border border-[#CBD5E1] rounded p-3 space-y-2.5">
          {/* Add/Less Compact Row */}
          <div className="grid grid-cols-4 gap-2 items-end pb-2 border-b border-slate-200">
            <div>
              <label htmlFor="add-freight" className="block text-[11px] text-slate-600 mb-0.5">
                Freight (Bhada) ₹
              </label>
              <input
                id="add-freight"
                type="number"
                value={addLess.freight || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, freight: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[32px] px-2 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="add-hamali" className="block text-[11px] text-slate-600 mb-0.5">
                Hamali ₹
              </label>
              <input
                id="add-hamali"
                type="number"
                value={addLess.hamali || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, hamali: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[32px] px-2 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="add-packing" className="block text-[11px] text-slate-600 mb-0.5">
                Packing ₹
              </label>
              <input
                id="add-packing"
                type="number"
                value={addLess.packing || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, packing: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[32px] px-2 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <label className="h-[32px] inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={addLess.autoRoundOff}
                onChange={(e) => setAddLess((a) => ({ ...a, autoRoundOff: e.target.checked }))}
              />
              Round-off
            </label>
          </div>

          {/* Tax Breakup & Grand Total */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs font-mono">
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">Taxable Value</span>
              <span className="tabular-nums">{formatINR(totals.subTotalTaxable)}</span>
            </div>
            {!isInterState ? (
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">CGST + SGST</span>
                <span className="tabular-nums">
                  {formatINR(totals.totalCgst)} + {formatINR(totals.totalSgst)}
                </span>
              </div>
            ) : (
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">IGST</span>
                <span className="tabular-nums">{formatINR(totals.totalIgst)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">Discount</span>
              <span className="tabular-nums text-[#047857]">-{formatINR(Math.abs(totals.totalDiscount))}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">Add/Less + Round-off</span>
              <span className="tabular-nums">
                {formatINR(totals.addLessTotal + totals.roundOffAmount)}
              </span>
            </div>
          </div>

          <div className="border-t border-[#CBD5E1] pt-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-slate-500">GRAND TOTAL</div>
              <div
                data-testid="billing-grand-total"
                className="text-xl font-bold font-mono tabular-nums text-[#0F172A]"
              >
                {formatINR(totals.grandTotal)}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSaveBill(false)}
                className="h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-semibold text-slate-800 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                Save Bill
              </button>
              <button
                type="button"
                onClick={() => void handleSaveBill(true)}
                className="h-[36px] inline-flex items-center gap-1.5 px-4 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Save & Print (Ctrl+S)
              </button>
            </div>
          </div>

          {saveMessage && (
            <div className="text-xs font-medium text-[#047857] bg-[#ECFDF5] border border-emerald-200 rounded px-2.5 py-1.5">
              {saveMessage}
            </div>
          )}
          {errorMessage && (
            <div role="alert" className="text-xs font-medium text-[#B91C1C] bg-[#FEF2F2] border border-red-200 rounded px-2.5 py-1.5">
              {errorMessage}
            </div>
          )}
        </div>
      </div>

      {/* Dense Recent Vouchers Register with In-Place Print / E-Way / Delete */}
      <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
        <div className="px-3 py-2 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between text-xs">
          <span className="font-bold text-slate-900">Recent Bills, Purchases & Delivery Challans</span>
          <span className="text-slate-500">In-place Print · E-Way JSON · Convert Challan · Delete</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[30px] text-slate-600 font-semibold">
                <th className="px-3">Vch No.</th>
                <th className="px-2">Date</th>
                <th className="px-2">Type</th>
                <th className="px-2">Party</th>
                <th className="px-2 text-right">Taxable</th>
                <th className="px-2 text-right">GST</th>
                <th className="px-2 text-right">Grand Total</th>
                <th className="px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {recentBills.map((inv) => (
                <tr key={inv.id} className="h-[34px] hover:bg-amber-50/30">
                  <td className="px-3 font-mono font-semibold text-slate-900">{inv.invoiceNo}</td>
                  <td className="px-2 font-mono text-slate-600">{formatDisplayDate(inv.date)}</td>
                  <td className="px-2 capitalize text-slate-700">{inv.type}</td>
                  <td className="px-2 font-medium text-slate-900">{inv.partyName}</td>
                  <td className="px-2 text-right font-mono tabular-nums">{formatINR(inv.subTotalTaxable)}</td>
                  <td className="px-2 text-right font-mono tabular-nums text-slate-600">
                    {formatINR(inv.totalCgst + inv.totalSgst + inv.totalIgst + inv.totalCess)}
                  </td>
                  <td className="px-2 text-right font-mono font-bold tabular-nums">{formatINR(inv.grandTotal)}</td>
                  <td className="px-3 text-right whitespace-nowrap space-x-2">
                    {inv.type === 'challan' && !inv.convertedToInvoiceId && (
                      <button
                        type="button"
                        onClick={() => handleLoadChallan(inv)}
                        className="inline-flex items-center gap-0.5 text-amber-700 hover:underline font-medium"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        Convert
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const payload = generateEwayBillJson(inv, settings);
                        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `EWayBill_${inv.invoiceNo.replace(/[^\w-]/g, '_')}.json`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="inline-flex items-center gap-0.5 text-slate-600 hover:text-slate-900"
                    >
                      <FileJson className="w-3 h-3" />
                      EWB
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintInvoice(inv)}
                      className="inline-flex items-center gap-0.5 text-slate-700 hover:text-[#0F172A] font-medium"
                    >
                      <Printer className="w-3 h-3" />
                      Print
                    </button>
                    {activeUser.canDelete && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await deleteInvoice(inv);
                          } catch (err) {
                            setErrorMessage(err instanceof Error ? err.message : 'Cannot delete.');
                          }
                        }}
                        aria-label={`Delete invoice ${inv.invoiceNo}`}
                        className="inline-flex items-center text-slate-400 hover:text-[#B91C1C]"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {printInvoice && (
        <InvoicePrintModal
          invoice={printInvoice}
          settings={settings}
          defaultLang={lang}
          onClose={() => setPrintInvoice(null)}
        />
      )}

      {showScanModal && (
        <ScanAttachModal
          title={invoiceNo}
          attachments={attachments}
          onAdd={(att) => setAttachments((prev) => [...prev, att])}
          onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
          onClose={() => setShowScanModal(false)}
        />
      )}
    </div>
  );
};
