import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  ArrowRightLeft,
  Barcode,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileJson,
  History,
  MessageCircle,
  PackagePlus,
  Paperclip,
  PauseCircle,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Scale,
  ShieldCheck,
  Trash2,
  Truck,
  Upload,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import type {
  CompanySettings,
  Godown,
  HoldBillCart,
  HoldBillRow,
  InventoryItem,
  Invoice,
  InvoiceAddLess,
  InvoiceLine,
  InvoiceType,
  Language,
  Party,
  ShopMemberPermissions,
  ShopRole,
  TaxMode,
  UserRoleProfile,
  VoucherAttachment,
} from '../types/models';
import {
  calculateCashReturn,
  calculateInvoiceLine,
  calculateInvoiceTotals,
  computeTotalTransportWeightKg,
} from '../engine/billingMath';
import {
  getLastPurchaseRate,
  getRecentItemRates,
  getRecentPurchaseRates,
} from '../engine/accounting';
import { generateEwayBillJson } from '../engine/erpEngines';
import {
  buildHoldBillLabel,
  buildTalpatiMarka,
  findNextHoldBillSlot,
  MAX_HOLD_BILLS,
} from '../engine/ezyParity';
import { buildPrefixedVoucherNo } from '../engine/rbac';
import { parseTalpatiExpression } from '../engine/talpati';
import {
  db,
  deleteHoldBillCart,
  deleteInvoice,
  generateId,
  markInvoicePrinted,
  saveHoldBillCart,
  saveInvoiceWithStockAndRokad,
} from '../db/database';
import {
  formatDisplayDate,
  formatINR,
  todayISO,
} from '../i18n/translations';
import { InvoicePrintModal, type PrintFormat } from './InvoicePrintModal';
import { ScanAttachModal } from './ScanAttachModal';
import { QuickItemModal, QuickPartyModal } from './InlineMasterModals';
import {
  buildUpiPaymentUri,
  buildWhatsAppShareUrl,
  handleCounterKeyboardNav,
} from '../utils/keyboardNav';

interface FastBillingViewProps {
  lang: Language;
  initialType: InvoiceType;
  settings: CompanySettings;
  activeUser: UserRoleProfile;
  shopRole?: ShopRole;
  permissions?: ShopMemberPermissions;
  actorEmail?: string;
  deviceVoucherPrefix?: string;
  parties: Party[];
  items: InventoryItem[];
  godowns: Godown[];
  invoices: Invoice[];
  partyBalances: Record<string, number>;
}

type DraftRow = HoldBillRow;

export const FastBillingView: React.FC<FastBillingViewProps> = ({
  lang,
  initialType,
  settings,
  activeUser,
  shopRole = 'OWNER',
  permissions,
  actorEmail,
  deviceVoucherPrefix = 'OWN-',
  parties,
  items,
  godowns,
  invoices,
  partyBalances,
}) => {
  const canGiveDiscount = permissions?.canGiveDiscount !== false;
  const activeParties = useMemo(() => parties.filter((p) => !p.is_deleted), [parties]);
  // Respect "Hide Unseasonable / Dead Stock" flag in active billing dropdowns
  const billableItems = useMemo(
    () => items.filter((i) => !i.is_deleted && !i.isHiddenUnseasonable),
    [items]
  );
  const activeGodowns = useMemo(() => godowns.filter((g) => !g.is_deleted), [godowns]);
  const defaultGodownId =
    activeGodowns.find((g) => g.isDefault)?.id ?? activeGodowns[0]?.id ?? 'gdw_main';

  const formContainerRef = useRef<HTMLDivElement>(null);
  const [docType, setDocType] = useState<InvoiceType>(initialType);
  const [date, setDate] = useState<string>(todayISO());
  const [partyId, setPartyId] = useState<string>(activeParties[1]?.id ?? activeParties[0]?.id ?? '');
  const [priceTier, setPriceTier] = useState<'wholesale' | 'semi_wholesale' | 'retail' | 'mrp'>('wholesale');
  const [paymentMode, setPaymentMode] = useState<'credit' | 'cash' | 'upi' | 'bank'>('credit');
  const [isRcm, setIsRcm] = useState<boolean>(false);
  const [vehicleNo, setVehicleNo] = useState<string>('');
  const [transporterName, setTransporterName] = useState<string>('');
  const [transporterId, setTransporterId] = useState<string>('');
  const [distanceKm, setDistanceKm] = useState<string>('50');
  const [ewayModalTarget, setEwayModalTarget] = useState<Invoice | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [loadedAuditMeta, setLoadedAuditMeta] = useState<{
    createdAt?: number;
    lastEditedAt?: number;
    printedAt?: number;
  } | null>(null);
  const [amountReceived, setAmountReceived] = useState<string>('');
  const [cashTendered, setCashTendered] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [attachments, setAttachments] = useState<VoucherAttachment[]>([]);
  const [showScanModal, setShowScanModal] = useState(false);
  const [showQuickParty, setShowQuickParty] = useState(false);
  const [quickItemRowId, setQuickItemRowId] = useState<string | null>(null);
  const [activeRowLineId, setActiveRowLineId] = useState<string>('');
  const [convertedFromChallanId, setConvertedFromChallanId] = useState<string | undefined>(undefined);
  const [convertedFromEstimateId, setConvertedFromEstimateId] = useState<string | undefined>(undefined);
  const [convertedFromOrderId, setConvertedFromOrderId] = useState<string | undefined>(undefined);
  const [barcodeScanInput, setBarcodeScanInput] = useState<string>('');
  const [oneEnterFastMode, setOneEnterFastMode] = useState<boolean>(false);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const [activeItemContextId, setActiveItemContextId] = useState<string>(billableItems[0]?.id ?? '');
  const [saveMessage, setSaveMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);
  const [printFormat, setPrintFormat] = useState<PrintFormat>('a4');
  const [activeHoldCartId, setActiveHoldCartId] = useState<string | null>(null);

  const canViewAuditInfo = shopRole === 'OWNER' || shopRole === 'ACCOUNTANT';

  const holdBills = useLiveQuery(
    () => db.draft_bills.orderBy('slotIndex').toArray(),
    [],
    [] as HoldBillCart[]
  );

  const [addLess, setAddLess] = useState<InvoiceAddLess>({
    freight: 0,
    hamali: 0,
    packing: 0,
    mandiTax: 0,
    brokerage: 0,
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
    const docPrefix =
      docType === 'sale'
        ? settings.salePrefix
        : docType === 'purchase'
          ? settings.purchasePrefix
          : docType === 'vikray_parchi'
            ? 'VP/'
            : docType === 'sale_order'
              ? 'SO/'
              : docType === 'purchase_order'
                ? 'PO/'
                : docType === 'challan'
                  ? settings.challanPrefix
                  : docType === 'stock_only'
                    ? 'STK/'
                    : settings.estimatePrefix;
    const sameTypeNos = invoices
      .filter((i) => !i.is_deleted && i.type === docType)
      .map((i) => i.invoiceNo);
    return buildPrefixedVoucherNo(deviceVoucherPrefix, docPrefix, sameTypeNos);
  }, [docType, invoices, settings, deviceVoucherPrefix]);

  const [invoiceNo, setInvoiceNo] = useState<string>(nextInvoiceNo);
  useEffect(() => {
    if (!editingInvoiceId) {
      setInvoiceNo(nextInvoiceNo);
    }
  }, [nextInvoiceNo, editingInvoiceId]);

  const selectedParty = useMemo(
    () => activeParties.find((p) => p.id === partyId) ?? activeParties[0],
    [activeParties, partyId]
  );

  const isInterState = Boolean(
    selectedParty && selectedParty.stateCode && selectedParty.stateCode !== settings.stateCode
  );

  function resolveTierRate(
    chosen: InventoryItem | undefined,
    tier: 'wholesale' | 'semi_wholesale' | 'retail' | 'mrp'
  ): { rate: number; discountExpr?: string; isSpecial: boolean } {
    if (!chosen) return { rate: 0, isSpecial: false };
    const special = selectedParty?.specialRates?.find((r) => r.itemId === chosen.id);
    if (special) {
      return { rate: special.rate, discountExpr: special.discountExpr, isSpecial: true };
    }
    if (docType === 'purchase' || docType === 'purchase_order') {
      return { rate: chosen.costPrice ?? 0, isSpecial: false };
    }
    if (tier === 'mrp') return { rate: chosen.mrp || chosen.retailRate || 0, isSpecial: false };
    if (tier === 'retail') return { rate: chosen.retailRate || chosen.wholesaleRate || 0, isSpecial: false };
    if (tier === 'semi_wholesale') {
      return {
        rate: chosen.semiWholesaleRate ?? chosen.wholesaleRate ?? chosen.retailRate ?? 0,
        isSpecial: false,
      };
    }
    return { rate: chosen.wholesaleRate ?? 0, isSpecial: false };
  }

  function handleChangePriceTier(nextTier: 'wholesale' | 'semi_wholesale' | 'retail' | 'mrp') {
    setPriceTier(nextTier);
    setRows((prev) =>
      prev.map((r) => {
        const item = itemMap.get(r.itemId);
        if (!item) return r;
        const resolved = resolveTierRate(item, nextTier);
        return { ...r, rate: resolved.rate };
      })
    );
  }

  function createDefaultRow(item?: InventoryItem): DraftRow {
    const chosen = item ?? billableItems[0];
    const resolved = resolveTierRate(chosen, priceTier);
    const defaultUnit: 'primary' | 'secondary' | 'quintal' = chosen?.talpatiMode
      ? 'secondary'
      : chosen?.quintalMode
        ? 'quintal'
        : 'primary';

    return {
      lineId: generateId('ln'),
      itemId: chosen?.id ?? '',
      godownId: defaultGodownId,
      variantLabel: chosen?.variants?.[0]?.label ?? '',
      isReturn: false,
      qtyInput: '1',
      marka: '',
      unitUsed: defaultUnit,
      packetCount: chosen?.quintalMode ? 1 : 0,
      weightKg: chosen?.quintalMode ? 100 : 0,
      rate: resolved.rate,
      taxMode: 'exclusive',
      discountExpr: resolved.discountExpr ?? selectedParty?.defaultDiscountExpr ?? '',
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
          serialNumbers: row.serialNumbers,
          variantLabel: row.variantLabel || undefined,
          isReturn: row.isReturn,
          qtyInput: row.qtyInput,
          marka: row.marka,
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

  const totalTransportWeightKg = useMemo(
    () => computeTotalTransportWeightKg(computedLines),
    [computedLines]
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

  const recentPurchaseRates = useMemo(
    () => (activeItemContextId ? getRecentPurchaseRates(activeItemContextId, invoices, 5) : []),
    [activeItemContextId, invoices]
  );

  const lastPurchaseDeal = useMemo(
    () => (activeItemContextId ? getLastPurchaseRate(activeItemContextId, invoices) : null),
    [activeItemContextId, invoices]
  );

  const openConvertibles = useMemo(
    () =>
      invoices.filter(
        (i) =>
          !i.is_deleted &&
          (i.type === 'challan' ||
            i.type === 'estimate' ||
            i.type === 'vikray_parchi' ||
            i.type === 'sale_order' ||
            i.type === 'purchase_order') &&
          !i.convertedToInvoiceId
      ),
    [invoices]
  );

  const sameTypeBills = useMemo(
    () =>
      invoices
        .filter((i) => !i.is_deleted && i.type === docType)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt ?? a.updated_at) - (b.createdAt ?? b.updated_at)),
    [invoices, docType]
  );

  function loadSavedInvoice(inv: Invoice, mode: 'edit' | 'clone' | 'copy_to_sale' = 'edit') {
    setErrorMessage('');
    if (mode === 'edit') {
      setEditingInvoiceId(inv.id);
      setDocType(inv.type);
      setInvoiceNo(inv.invoiceNo);
      setDate(inv.date);
      setLoadedAuditMeta({
        createdAt: inv.createdAt ?? inv.updated_at,
        lastEditedAt: inv.lastEditedAt,
        printedAt: inv.printedAt,
      });
    } else {
      setEditingInvoiceId(null);
      setLoadedAuditMeta(null);
      setDate(todayISO());
      setDocType(mode === 'copy_to_sale' ? 'sale' : inv.type);
    }
    setPartyId(inv.partyId);
    setPriceTier(inv.priceTier);
    setPaymentMode(inv.paymentMode);
    setIsRcm(Boolean(inv.isRcm));
    setVehicleNo(inv.vehicleNo ?? '');
    setTransporterName(inv.transporterName ?? '');
    setTransporterId(inv.transporterId ?? '');
    setDistanceKm(String(inv.distanceKm ?? 50));
    setAmountReceived(inv.amountReceived > 0 ? String(inv.amountReceived) : '');
    setCashTendered(inv.cashTendered > 0 ? String(inv.cashTendered) : '');
    setNotes(
      mode === 'copy_to_sale'
        ? `Copied from Purchase #${inv.invoiceNo}`
        : mode === 'clone'
          ? `Cloned from #${inv.invoiceNo}`
          : inv.notes ?? ''
    );
    setAddLess({
      freight: inv.addLess.freight || 0,
      hamali: inv.addLess.hamali || 0,
      packing: inv.addLess.packing || 0,
      mandiTax: inv.addLess.mandiTax || 0,
      brokerage: inv.addLess.brokerage || 0,
      autoRoundOff: inv.addLess.autoRoundOff,
      roundOffAmount: inv.addLess.roundOffAmount || 0,
    });
    setRows(
      inv.lines.map((l) => {
        const masterItem = itemMap.get(l.itemId);
        const saleRate =
          mode === 'copy_to_sale' && masterItem
            ? masterItem.wholesaleRate || masterItem.retailRate || l.rate
            : l.rate;
        return {
          lineId: generateId('ln'),
          itemId: l.itemId,
          godownId: l.godownId,
          variantLabel: l.variantLabel ?? '',
          serialNumbers: l.serialNumbers ? [...l.serialNumbers] : undefined,
          isReturn: l.isReturn,
          qtyInput: l.qtyInput,
          marka: l.marka ?? '',
          unitUsed: l.unitUsed,
          packetCount: l.packetCount ?? 0,
          weightKg: l.weightKg ?? 0,
          rate: saleRate,
          taxMode: l.taxMode,
          discountExpr: l.discountExpr,
        };
      })
    );
    if (inv.lines[0]?.itemId) {
      setActiveItemContextId(inv.lines[0].itemId);
    }
    setSaveMessage(
      mode === 'edit'
        ? `Loaded ${inv.invoiceNo} for viewing/editing. Use Alt+←/→ to step bills or click + New Bill.`
        : mode === 'copy_to_sale'
          ? `Copied Purchase ${inv.invoiceNo} into a new Tax Invoice with selling rates.`
          : `Cloned ${inv.invoiceNo} into a fresh voucher draft.`
    );
  }

  function stepSavedBill(direction: -1 | 1) {
    if (sameTypeBills.length === 0) return;
    if (!editingInvoiceId) {
      const target = direction === -1 ? sameTypeBills[sameTypeBills.length - 1] : sameTypeBills[0];
      loadSavedInvoice(target, 'edit');
      return;
    }
    const idx = sameTypeBills.findIndex((b) => b.id === editingInvoiceId);
    if (idx < 0) {
      loadSavedInvoice(sameTypeBills[sameTypeBills.length - 1], 'edit');
      return;
    }
    const nextIdx = idx + direction;
    if (nextIdx >= 0 && nextIdx < sameTypeBills.length) {
      loadSavedInvoice(sameTypeBills[nextIdx], 'edit');
    } else if (nextIdx >= sameTypeBills.length) {
      resetBillFormForNextCustomer();
      setSaveMessage('Returned to new voucher entry.');
    }
  }

  // Ctrl+S to Save & Print, Alt+H to Hold Bill, Alt+1..5 to jump to Hold slots, Alt+ArrowLeft/Right to navigate saved bills
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveBill(true);
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        stepSavedBill(-1);
        return;
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        stepSavedBill(1);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        void handleHoldCurrentBill();
        return;
      }
      if (e.altKey && e.key >= '1' && e.key <= '5') {
        const slotIdx = Number(e.key) - 1;
        const target = holdBills.find((c) => c.slotIndex === slotIdx);
        if (target) {
          e.preventDefault();
          handleResumeHoldBill(target);
        }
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
            const resolved = resolveTierRate(item, priceTier);
            next.unitUsed = item.talpatiMode
              ? 'secondary'
              : item.quintalMode
                ? 'quintal'
                : 'primary';
            next.rate = resolved.rate;
            if (resolved.discountExpr) next.discountExpr = resolved.discountExpr;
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

  function handleBarcodeScanSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const raw = barcodeScanInput.trim();
    if (!raw) return;
    setErrorMessage('');
    const lower = raw.toLowerCase();
    const matched =
      billableItems.find((it) => it.barcode && it.barcode.trim().toLowerCase() === lower) ??
      billableItems.find((it) => it.hsnCode && it.hsnCode.trim().toLowerCase() === lower) ??
      billableItems.find((it) => it.name.toLowerCase() === lower);
    if (!matched) {
      setErrorMessage(`No active item matches barcode/code "${raw}".`);
      return;
    }
    setActiveItemContextId(matched.id);
    setRows((prev) => {
      // If first row is an untouched blank/default row with same item? Increment existing non-return row
      const existingIdx = prev.findIndex((r) => r.itemId === matched.id && !r.isReturn);
      if (existingIdx >= 0) {
        return prev.map((r, idx) => {
          if (idx !== existingIdx) return r;
          const currentQty = Number(r.qtyInput);
          const nextQty = Number.isFinite(currentQty) ? currentQty + 1 : 1;
          return { ...r, qtyInput: String(nextQty) };
        });
      }
      const nextRow = createDefaultRow(matched);
      nextRow.qtyInput = '1';
      return [...prev, nextRow];
    });
    setSaveMessage(`Scanned "${matched.name}" (${matched.barcode || raw}) — Qty +1.`);
    setBarcodeScanInput('');
    barcodeInputRef.current?.focus();
  }

  function resetBillFormForNextCustomer() {
    setActiveHoldCartId(null);
    setEditingInvoiceId(null);
    setLoadedAuditMeta(null);
    setConvertedFromChallanId(undefined);
    setConvertedFromEstimateId(undefined);
    setConvertedFromOrderId(undefined);
    setPaymentMode('credit');
    setIsRcm(false);
    setVehicleNo('');
    setTransporterName('');
    setTransporterId('');
    setDistanceKm('50');
    setAmountReceived('');
    setCashTendered('');
    setNotes('');
    setAttachments([]);
    setAddLess({
      freight: 0,
      hamali: 0,
      packing: 0,
      mandiTax: 0,
      brokerage: 0,
      autoRoundOff: true,
      roundOffAmount: 0,
    });
    setRows(billableItems.length > 0 ? [createDefaultRow(billableItems[0])] : []);
  }

  async function handleHoldCurrentBill() {
    setErrorMessage('');
    const existingCart = activeHoldCartId
      ? holdBills.find((c) => c.id === activeHoldCartId)
      : undefined;
    const slotIndex = existingCart ? existingCart.slotIndex : findNextHoldBillSlot(holdBills);
    if (slotIndex < 0) {
      setErrorMessage(
        `Maximum ${MAX_HOLD_BILLS} Hold Bills active. Resume or close one before holding another.`
      );
      return;
    }
    const partyName = selectedParty?.name || 'Walk-in Customer';
    const cartId = existingCart?.id ?? generateId('hold');
    const draftCart: HoldBillCart = {
      id: cartId,
      slotIndex,
      label: buildHoldBillLabel({ slotIndex, partyName, rows }),
      docType,
      partyId,
      partyName,
      date,
      priceTier,
      paymentMode,
      isRcm,
      vehicleNo,
      amountReceived,
      cashTendered,
      notes,
      addLess,
      rows,
      estimatedTotal: totals.grandTotal,
      convertedFromChallanId,
      convertedFromEstimateId,
      updated_at: Date.now(),
    };
    try {
      await saveHoldBillCart(draftCart);
      resetBillFormForNextCustomer();
      setSaveMessage(
        `Bill held in Slot #${slotIndex + 1} (${draftCart.label} · ${formatINR(totals.grandTotal)}). Ready for next customer.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to hold bill.');
    }
  }

  function handleResumeHoldBill(cart: HoldBillCart) {
    setErrorMessage('');
    setActiveHoldCartId(cart.id);
    setDocType(cart.docType);
    setPartyId(cart.partyId);
    setDate(cart.date);
    setPriceTier(cart.priceTier);
    setPaymentMode(cart.paymentMode);
    setIsRcm(cart.isRcm);
    setVehicleNo(cart.vehicleNo);
    setAmountReceived(cart.amountReceived);
    setCashTendered(cart.cashTendered);
    setNotes(cart.notes);
    setAddLess(cart.addLess);
    setConvertedFromChallanId(cart.convertedFromChallanId);
    setConvertedFromEstimateId(cart.convertedFromEstimateId);
    setRows(cart.rows.length > 0 ? cart.rows : billableItems.length > 0 ? [createDefaultRow(billableItems[0])] : []);
    if (cart.rows[0]?.itemId) {
      setActiveItemContextId(cart.rows[0].itemId);
    }
    setSaveMessage(`Resumed held bill: ${cart.label}`);
  }

  async function handleDiscardHoldBill(cart: HoldBillCart) {
    await deleteHoldBillCart(cart.id);
    if (activeHoldCartId === cart.id) {
      setActiveHoldCartId(null);
    }
    setSaveMessage(`Closed Hold Bill tab "${cart.label}".`);
  }

  function handleConvertToGstBill(sourceDoc: Invoice) {
    setEditingInvoiceId(null);
    setLoadedAuditMeta(null);
    const targetType: InvoiceType = sourceDoc.type === 'purchase_order' ? 'purchase' : 'sale';
    setDocType(targetType);
    setPartyId(sourceDoc.partyId);
    if (sourceDoc.type === 'challan') {
      setConvertedFromChallanId(sourceDoc.id);
      setConvertedFromEstimateId(undefined);
      setConvertedFromOrderId(undefined);
    } else if (sourceDoc.type === 'estimate') {
      setConvertedFromEstimateId(sourceDoc.id);
      setConvertedFromChallanId(undefined);
      setConvertedFromOrderId(undefined);
    } else {
      setConvertedFromOrderId(sourceDoc.id);
      setConvertedFromChallanId(undefined);
      setConvertedFromEstimateId(undefined);
    }
    setAddLess({
      freight: sourceDoc.addLess.freight || 0,
      hamali: sourceDoc.addLess.hamali || 0,
      packing: sourceDoc.addLess.packing || 0,
      mandiTax: sourceDoc.addLess.mandiTax || 0,
      brokerage: sourceDoc.addLess.brokerage || 0,
      autoRoundOff: sourceDoc.addLess.autoRoundOff,
      roundOffAmount: sourceDoc.addLess.roundOffAmount || 0,
    });
    const srcLabel =
      sourceDoc.type === 'challan'
        ? 'Delivery Challan'
        : sourceDoc.type === 'vikray_parchi'
          ? 'Vikray Parchi'
          : sourceDoc.type === 'estimate'
            ? 'Estimate'
            : sourceDoc.type === 'sale_order'
              ? 'Sale Order'
              : 'Purchase Order';
    setNotes(`Converted from ${srcLabel} ${sourceDoc.invoiceNo}`);
    setRows(
      sourceDoc.lines.map((l) => ({
        lineId: generateId('ln'),
        itemId: l.itemId,
        godownId: l.godownId,
        variantLabel: l.variantLabel ?? '',
        serialNumbers: l.serialNumbers ? [...l.serialNumbers] : undefined,
        isReturn: l.isReturn,
        qtyInput: l.qtyInput,
        marka: l.marka ?? '',
        unitUsed: l.unitUsed,
        packetCount: l.packetCount ?? 0,
        weightKg: l.weightKg ?? 0,
        rate: l.rate,
        taxMode: l.taxMode,
        discountExpr: l.discountExpr,
      }))
    );
    setSaveMessage(
      `Loaded ${srcLabel} ${sourceDoc.invoiceNo} into ${targetType === 'purchase' ? 'Purchase Bill' : 'GST Tax Invoice'}. Click Save & Print to issue.`
    );
  }

  function buildInvoiceObject(): Invoice | null {
    if (!selectedParty || computedLines.length === 0) return null;
    const paidNow =
      paymentMode === 'credit'
        ? 0
        : amountReceived !== ''
          ? Number(amountReceived)
          : totals.grandTotal;
    const now = Date.now();
    return {
      id: editingInvoiceId ?? generateId('inv'),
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
      convertedFromEstimateId,
      convertedFromOrderId,
      vehicleNo: vehicleNo.trim() || undefined,
      transporterName: transporterName.trim() || undefined,
      transporterId: transporterId.trim() || undefined,
      distanceKm: Number(distanceKm) || 50,
      totalTransportWeightKg,
      attachments: attachments.length > 0 ? attachments : undefined,
      notes: notes.trim(),
      createdAt: loadedAuditMeta?.createdAt ?? now,
      lastEditedAt: editingInvoiceId ? now : undefined,
      printedAt: loadedAuditMeta?.printedAt,
      actor_email: actorEmail || activeUser.email || undefined,
      actor_role: shopRole,
      device_prefix: deviceVoucherPrefix,
      updated_at: now,
    };
  }

  async function handleSaveBill(openPrintAfter: boolean, preferredFormat: PrintFormat = 'a4') {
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
      if (activeHoldCartId) {
        await deleteHoldBillCart(activeHoldCartId);
        setActiveHoldCartId(null);
      }
      setLoadedAuditMeta({
        createdAt: invoice.createdAt,
        lastEditedAt: invoice.lastEditedAt,
        printedAt: invoice.printedAt,
      });
      setSaveMessage(
        `${invoice.invoiceNo} saved (${formatINR(invoice.grandTotal)}). ${
          invoice.type === 'sale_order' ||
          invoice.type === 'purchase_order' ||
          invoice.type === 'estimate' ||
          invoice.type === 'vikray_parchi'
            ? 'Saved as non-GST slip/order (GST untouched until converted).'
            : 'Stock & ledgers updated.'
        }`
      );
      setEditingInvoiceId(null);
      setConvertedFromChallanId(undefined);
      setConvertedFromEstimateId(undefined);
      setConvertedFromOrderId(undefined);
      setCashTendered('');
      setAmountReceived('');
      setAttachments([]);
      if (openPrintAfter) {
        setPrintFormat(preferredFormat);
        setPrintInvoice(invoice);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save bill.');
    }
  }

  function handleOpenEwayBillModal(target?: Invoice) {
    const inv = target ?? buildInvoiceObject();
    if (!inv) {
      setErrorMessage('Add a party and at least one item before generating an E-Way Bill JSON.');
      return;
    }
    setTransporterName(inv.transporterName || transporterName || '');
    setTransporterId(inv.transporterId || transporterId || '');
    setVehicleNo(inv.vehicleNo || vehicleNo || '');
    setDistanceKm(String(inv.distanceKm ?? (Number(distanceKm) || 50)));
    setEwayModalTarget(inv);
  }

  function handleDownloadEwayBillFromModal(e: React.FormEvent) {
    e.preventDefault();
    if (!ewayModalTarget) return;
    const enriched: Invoice = {
      ...ewayModalTarget,
      transporterName: transporterName.trim() || 'Self / Local Transport',
      transporterId: transporterId.trim() || '',
      vehicleNo: vehicleNo.trim().toUpperCase() || 'RJ14GA0001',
      distanceKm: Math.max(1, Number(distanceKm) || 50),
    };
    const payload = generateEwayBillJson(enriched, settings);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `EWayBill_${enriched.invoiceNo.replace(/[^\w-]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setEwayModalTarget(null);
    setSaveMessage(
      `NIC E-Way Bill JSON generated for ${enriched.invoiceNo} (Vehicle ${enriched.vehicleNo}, ${enriched.distanceKm} km).`
    );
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
    <div
      ref={formContainerRef}
      onKeyDown={(e) => {
        if (e.altKey && e.key.toLowerCase() === 'c') {
          e.preventDefault();
          setShowQuickParty(true);
          return;
        }
        handleCounterKeyboardNav(e, formContainerRef.current);
      }}
      className="space-y-2.5"
    >
      {/* Multi-Customer Hold Bill Tabs Strip (Up to 5 Active Draft Carts in Dexie.js) */}
      <div
        className="bg-white border border-[#CBD5E1] rounded px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
        aria-label="Hold Bill Counter Tabs"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (activeHoldCartId) {
                resetBillFormForNextCustomer();
              }
            }}
            className={`h-[28px] px-2.5 rounded text-xs font-semibold border transition-colors ${
              !activeHoldCartId
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-slate-50 text-slate-700 border-[#CBD5E1] hover:bg-slate-100'
            }`}
          >
            + Active Bill
          </button>

          {holdBills.map((cart) => {
            const isActive = activeHoldCartId === cart.id;
            return (
              <div
                key={cart.id}
                className={`inline-flex items-center rounded border text-xs overflow-hidden ${
                  isActive
                    ? 'bg-amber-50 border-amber-500 text-amber-950 font-semibold'
                    : 'bg-slate-50 border-[#CBD5E1] text-slate-700 hover:bg-slate-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleResumeHoldBill(cart)}
                  className="h-[28px] px-2 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span className="font-mono text-[10px] px-1 rounded bg-slate-200 text-slate-800">
                    H{cart.slotIndex + 1}
                  </span>
                  <span>{cart.label}</span>
                  <span className="font-mono tabular-nums text-[11px] text-[#047857]">
                    {formatINR(cart.estimatedTotal, false)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDiscardHoldBill(cart)}
                  aria-label={`Close Hold Bill ${cart.label}`}
                  className="h-[28px] px-1.5 border-l border-slate-200 text-slate-400 hover:text-[#B91C1C] hover:bg-red-50"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-500">
            Held: {holdBills.length}/{MAX_HOLD_BILLS}
          </span>
          <button
            type="button"
            onClick={() => void handleHoldCurrentBill()}
            disabled={!activeHoldCartId && holdBills.length >= MAX_HOLD_BILLS}
            className="h-[28px] px-2.5 rounded border border-amber-400 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
          >
            <PauseCircle className="w-3.5 h-3.5" />
            {activeHoldCartId ? 'Update Hold Bill' : 'Hold Bill'}
          </button>
        </div>
      </div>

      {/* Header Strip: Bill Type, Bill No, Date, Party (with live Due & Credit Limit), Place of Supply */}
      <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div className="inline-flex flex-wrap border border-[#CBD5E1] rounded overflow-hidden bg-slate-100" role="tablist">
            {(
              [
                ['sale', 'Tax Invoice'],
                ['purchase', 'Purchase Bill'],
                ['vikray_parchi', 'Vikray Parchi'],
                ['sale_order', 'Sale Order'],
                ['purchase_order', 'Purchase Order'],
                ['estimate', 'Estimate'],
                ['challan', 'Challan'],
                ['stock_only', 'Stock-Only'],
              ] as const
            ).map(([k, lbl]) => {
              const isLocked =
                (k === 'purchase' || k === 'purchase_order') &&
                permissions?.canEditPurchaseRate === false;
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={docType === k}
                  disabled={isLocked}
                  title={isLocked ? 'Purchase bills & purchase rate edits are restricted for Counter Operators' : undefined}
                  onClick={() => {
                    if (isLocked) return;
                    setEditingInvoiceId(null);
                    setLoadedAuditMeta(null);
                    setDocType(k);
                  }}
                  className={`h-[30px] px-2.5 text-xs font-semibold border-r last:border-r-0 border-[#CBD5E1] whitespace-nowrap transition-colors ${
                    isLocked
                      ? 'text-slate-400 bg-slate-100 cursor-not-allowed'
                      : docType === k
                      ? 'bg-[#0F172A] text-white'
                      : 'text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Saved Bill Stepper (Alt + Left/Right) + Quick Jump + Clone */}
            {sameTypeBills.length > 0 && (
              <div className="inline-flex items-center border border-[#CBD5E1] rounded overflow-hidden bg-white" aria-label="Navigate Saved Bills">
                <button
                  type="button"
                  onClick={() => stepSavedBill(-1)}
                  title="Previous saved bill (Alt + Left Arrow)"
                  aria-label="Previous saved bill"
                  className="h-[28px] px-1.5 text-slate-600 hover:bg-slate-100 border-r border-[#CBD5E1]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <select
                  aria-label="Jump to Saved Bill Number"
                  value={editingInvoiceId ?? ''}
                  onChange={(e) => {
                    if (!e.target.value) {
                      resetBillFormForNextCustomer();
                      return;
                    }
                    const found = sameTypeBills.find((b) => b.id === e.target.value);
                    if (found) loadSavedInvoice(found, 'edit');
                  }}
                  className="h-[28px] px-1.5 text-[11px] font-mono bg-white text-slate-800 focus:outline-none max-w-[140px]"
                >
                  <option value="">New ({nextInvoiceNo})</option>
                  {[...sameTypeBills].reverse().map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.invoiceNo} · {formatINR(b.grandTotal, false)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => stepSavedBill(1)}
                  title="Next saved bill (Alt + Right Arrow)"
                  aria-label="Next saved bill"
                  className="h-[28px] px-1.5 text-slate-600 hover:bg-slate-100 border-l border-[#CBD5E1]"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {editingInvoiceId && (
              <button
                type="button"
                onClick={() => {
                  const current = sameTypeBills.find((b) => b.id === editingInvoiceId);
                  if (current) loadSavedInvoice(current, 'clone');
                }}
                className="h-[28px] px-2 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                Clone Bill
              </button>
            )}

            <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden" aria-label="Multi-Rate Tier Matrix">
              {(
                [
                  ['wholesale', 'Wholesale'],
                  ['semi_wholesale', 'Semi-Whsl'],
                  ['retail', 'Retail'],
                  ['mrp', 'MRP'],
                ] as const
              ).map(([tierKey, tierLbl]) => (
                <button
                  key={tierKey}
                  type="button"
                  onClick={() => handleChangePriceTier(tierKey)}
                  className={`h-[28px] px-2 font-medium border-r last:border-r-0 border-[#CBD5E1] ${
                    priceTier === tierKey ? 'bg-[#0F172A] text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {tierLbl}
                </button>
              ))}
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

            {openConvertibles.length > 0 && (
              <select
                aria-label="Convert Order, Vikray Parchi, Estimate or Challan to GST Bill"
                defaultValue=""
                onChange={(e) => {
                  const doc = openConvertibles.find((c) => c.id === e.target.value);
                  if (doc) handleConvertToGstBill(doc);
                  e.target.value = '';
                }}
                className="h-[28px] px-2 text-xs bg-amber-50 border border-amber-400 text-amber-950 font-medium rounded"
              >
                <option value="">Convert Slip / Order ({openConvertibles.length})</option>
                {openConvertibles.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    [
                    {doc.type === 'challan'
                      ? 'CHALLAN'
                      : doc.type === 'vikray_parchi'
                        ? 'VP'
                        : doc.type === 'sale_order'
                          ? 'SO'
                          : doc.type === 'purchase_order'
                            ? 'PO'
                            : 'EST'}
                    ] {doc.invoiceNo} · {doc.partyName}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Core Header Inputs (34px dense) */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          <div className="md:col-span-4">
            <div className="flex items-center justify-between mb-0.5">
              <label htmlFor="bill-party" className="block text-[11px] font-semibold text-slate-600">
                Party Name
              </label>
              <button
                type="button"
                onClick={() => setShowQuickParty(true)}
                className="text-[10.5px] font-semibold text-[#047857] hover:underline inline-flex items-center gap-0.5"
              >
                <UserPlus className="w-3 h-3" />
                + New (Alt+C)
              </button>
            </div>
            <select
              id="bill-party"
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              {activeParties.filter((p) => p.role !== 'expense_ledger').length === 0 ? (
                <option value="">-- Click + New (Alt+C) to create Naya Khata --</option>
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

        {/* Audit Trail Badge — Visible Strictly to OWNER & ACCOUNTANT */}
        {canViewAuditInfo && loadedAuditMeta && (
          <div
            data-testid="invoice-audit-badge"
            className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-900 text-slate-100 rounded px-2.5 py-1 font-mono"
          >
            <span className="inline-flex items-center gap-1.5 font-sans font-semibold text-amber-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              Audit Info ({shopRole})
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[10.5px]">
              <span>
                Created:{' '}
                {loadedAuditMeta.createdAt
                  ? new Date(loadedAuditMeta.createdAt).toLocaleString('en-IN')
                  : '—'}
              </span>
              <span>
                Last Edited:{' '}
                {loadedAuditMeta.lastEditedAt
                  ? new Date(loadedAuditMeta.lastEditedAt).toLocaleString('en-IN')
                  : 'Never'}
              </span>
              <span>
                Printed:{' '}
                {loadedAuditMeta.printedAt
                  ? new Date(loadedAuditMeta.printedAt).toLocaleString('en-IN')
                  : 'Not yet'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Rapid Barcode Scanner & 1-Enter Counter POS Strip */}
      <div className="bg-white border border-[#CBD5E1] rounded px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <form
          onSubmit={handleBarcodeScanSubmit}
          className="flex items-center gap-1.5 flex-1 min-w-[260px] max-w-md"
        >
          <div className="relative flex-1">
            <Barcode className="w-3.5 h-3.5 text-amber-600 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={barcodeInputRef}
              type="text"
              aria-label="Scan Barcode or Enter Item Code"
              value={barcodeScanInput}
              onChange={(e) => setBarcodeScanInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleBarcodeScanSubmit();
                }
              }}
              placeholder="Scan Barcode / HSN & press Enter (auto-adds Qty 1)..."
              className="w-full h-[30px] pl-8 pr-2 font-mono text-xs bg-amber-50/40 border border-amber-400 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <button
            type="submit"
            className="h-[30px] px-2.5 bg-[#0F172A] hover:bg-slate-800 text-white font-semibold rounded whitespace-nowrap"
          >
            Add Scan
          </button>
        </form>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={oneEnterFastMode}
              onChange={(e) => setOneEnterFastMode(e.target.checked)}
            />
            <Zap className="w-3.5 h-3.5 text-amber-600" />
            1-Enter Fast Billing
          </label>
          <span className="hidden md:inline text-[11px] font-mono text-slate-400">
            Alt+←/→ Browse Bills · Alt+H Hold · Alt+1–5 Slot · Ctrl+S Save &amp; Print
          </span>
        </div>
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
                  !item?.isServiceItem &&
                  !item?.isFixedAsset &&
                  docType !== 'purchase' &&
                  docType !== 'estimate' &&
                  docType !== 'vikray_parchi' &&
                  docType !== 'stock_only' &&
                  computed &&
                  avail - computed.baseUnitDelta < 0;

                return (
                  <tr
                    key={row.lineId}
                    onFocus={() => {
                      setActiveItemContextId(row.itemId);
                      setActiveRowLineId(row.lineId);
                    }}
                    className={row.isReturn ? 'bg-amber-50/50' : 'hover:bg-slate-50/60'}
                  >
                    <td className="px-1.5 text-center font-mono text-slate-500 border-r border-[#CBD5E1] align-top pt-2.5">
                      {idx + 1}
                    </td>

                    <td className="p-1 border-r border-[#CBD5E1] align-top space-y-1">
                      <div className="flex items-center gap-1">
                        <select
                          aria-label={`Row ${idx + 1} Item`}
                          value={row.itemId}
                          onChange={(e) => {
                            updateRow(row.lineId, {
                              itemId: e.target.value,
                              ...(oneEnterFastMode ? { qtyInput: '1' } : {}),
                            });
                          }}
                          onKeyDown={(e) => {
                            if (oneEnterFastMode && e.key === 'Enter' && idx === rows.length - 1) {
                              e.preventDefault();
                              e.stopPropagation();
                              handleAddRow();
                            }
                          }}
                          className="flex-1 min-w-0 h-[34px] px-1.5 text-xs font-medium bg-white border border-[#CBD5E1] rounded"
                        >
                          {billableItems.length === 0 ? (
                            <option value="">-- Click + Item --</option>
                          ) : (
                            billableItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {lang === 'hi' ? it.nameHi : it.name} {it.barcode ? `[${it.barcode}]` : ''}
                              </option>
                            ))
                          )}
                        </select>
                        <button
                          type="button"
                          title="Create Naya Maal inline"
                          aria-label={`New Item for Row ${idx + 1}`}
                          onClick={() => setQuickItemRowId(row.lineId)}
                          className="h-[34px] px-1.5 shrink-0 border border-[#CBD5E1] rounded bg-white hover:bg-amber-50 text-slate-700"
                        >
                          <PackagePlus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        {item?.isServiceItem ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-300 rounded">
                            SERVICE · No Stock
                          </span>
                        ) : (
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
                        )}
                        <div className="flex items-center gap-1">
                          {item?.isFixedAsset && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-50 text-amber-900 border border-amber-300 rounded">
                              FIXED ASSET
                            </span>
                          )}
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
                      </div>
                      {item?.trackSerials && (
                        <input
                          type="text"
                          aria-label={`Row ${idx + 1} IMEI or Serial Numbers`}
                          value={(row.serialNumbers ?? []).join(', ')}
                          onChange={(e) =>
                            updateRow(row.lineId, {
                              serialNumbers: e.target.value
                                .split(/[,\n]+/)
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder="IMEI / Serial Nos (comma-separated)..."
                          className="w-full h-[24px] px-1.5 text-[10.5px] font-mono bg-amber-50/50 border border-amber-300 rounded text-slate-800 placeholder:text-slate-400"
                        />
                      )}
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
                        <div className="space-y-1">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Quantity or Talpati Expression`}
                            value={row.qtyInput}
                            onChange={(e) => updateRow(row.lineId, { qtyInput: e.target.value })}
                            placeholder="49.5+48.5+50.0 or 5*48.5"
                            className={`w-full h-[34px] px-1.5 text-xs font-mono tabular-nums border rounded ${
                              parsedExpr.isValid ? 'border-[#CBD5E1]' : 'border-[#B91C1C] bg-red-50'
                            }`}
                          />
                          <div className="text-[10.5px] font-mono text-slate-600 px-0.5">
                            {parsedExpr.isValid
                              ? parsedExpr.isExpression
                                ? `${parsedExpr.pieces} pcs · Net ${parsedExpr.totalQty} ${computed?.unitLabel ?? ''}`
                                : `Net ${computed?.netQty ?? 0} ${computed?.unitLabel ?? ''}`
                              : parsedExpr.error}
                          </div>
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Marka or Remark`}
                            value={row.marka ?? ''}
                            onChange={(e) => updateRow(row.lineId, { marka: e.target.value })}
                            placeholder={
                              buildTalpatiMarka(row.qtyInput) || 'Marka / Remark (auto-saves Talpati)'
                            }
                            className="w-full h-[24px] px-1.5 text-[10.5px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-700 placeholder:text-slate-400"
                          />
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
                        value={canGiveDiscount ? row.discountExpr : '0'}
                        disabled={!canGiveDiscount}
                        title={
                          canGiveDiscount
                            ? 'Cascading discount e.g. 5+3+1'
                            : 'Discount locked by Shop Owner'
                        }
                        onChange={(e) => {
                          if (!canGiveDiscount) return;
                          updateRow(row.lineId, { discountExpr: e.target.value });
                        }}
                        placeholder={canGiveDiscount ? '5+3+1' : 'Locked'}
                        className="w-full h-[34px] px-1.5 text-xs font-mono border border-[#CBD5E1] rounded disabled:bg-slate-100 disabled:text-slate-400"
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
          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => setQuickItemRowId('__append__')}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-[#047857] bg-[#ECFDF5] border border-emerald-300 rounded hover:bg-emerald-100"
            >
              <PackagePlus className="w-3.5 h-3.5" />
              + Naya Maal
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
              onClick={() => handleOpenEwayBillModal()}
              className={`h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold border rounded ${
                totals.grandTotal >= 50000
                  ? 'bg-amber-100 border-amber-500 text-amber-950 hover:bg-amber-200'
                  : 'text-slate-700 bg-white border-[#CBD5E1] hover:bg-slate-100'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              E-Way Bill JSON{totals.grandTotal >= 50000 ? ' (Required ≥₹50k)' : ''}
            </button>
            {totalTransportWeightKg > 0 && (
              <span
                data-testid="transport-weight-summary"
                className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-mono font-semibold text-slate-800 bg-white border border-[#CBD5E1] rounded"
              >
                <Scale className="w-3.5 h-3.5 text-slate-500" />
                Weight: {totalTransportWeightKg.toFixed(2)} kg
                {totalTransportWeightKg >= 100
                  ? ` (${(totalTransportWeightKg / 100).toFixed(2)} QTL)`
                  : ''}
              </span>
            )}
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
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-slate-500 mb-1">
                <span>
                  Last 3 Deals ({selectedParty?.name ?? 'Select Party'})
                  {lastPurchaseDeal ? (
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10.5px] text-slate-800">
                      Last Purchase: {formatINR(lastPurchaseDeal.rate)} ({formatDisplayDate(lastPurchaseDeal.date)})
                    </span>
                  ) : focusedItem && focusedItem.costPrice > 0 ? (
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10.5px] text-slate-700">
                      Cost: {formatINR(focusedItem.costPrice)}
                    </span>
                  ) : null}
                </span>
                {focusedItem && (
                  <span className="font-mono text-[10.5px] text-slate-600">
                    W:{formatINR(focusedItem.wholesaleRate, false)} · SW:
                    {formatINR(focusedItem.semiWholesaleRate ?? focusedItem.wholesaleRate, false)} · R:
                    {formatINR(focusedItem.retailRate, false)} · MRP:{formatINR(focusedItem.mrp, false)}
                  </span>
                )}
              </div>
              {recentRates.length === 0 ? (
                <div className="text-slate-400">
                  No prior deals for this item yet. Special party rates &amp; 4-tier rates auto-fill above.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                  {recentRates.slice(0, 3).map((r, i) => (
                    <button
                      key={`${r.invoiceNo}-${i}`}
                      type="button"
                      title="Click to apply this deal's rate & discount to active row"
                      onClick={() => {
                        const targetRowId = activeRowLineId || rows[rows.length - 1]?.lineId;
                        if (targetRowId) {
                          updateRow(targetRowId, {
                            rate: r.rate,
                            discountExpr: r.discountExpr || '',
                          });
                        }
                      }}
                      className="w-full text-left px-2.5 py-1 flex items-center justify-between gap-2 hover:bg-amber-50 font-mono text-[11px]"
                    >
                      <span className="font-sans text-slate-700 truncate">
                        {formatDisplayDate(r.date)} · {r.partyName}
                        {r.sameParty ? (
                          <strong className="ml-1 text-[#047857]">(Same Party)</strong>
                        ) : null}
                      </span>
                      <span className="text-slate-600 shrink-0">
                        Qty {r.qty} {r.unitLabel}
                      </span>
                      <span className="font-bold text-slate-900 shrink-0">
                        {formatINR(r.rate)}
                        {r.discountExpr ? ` (${r.discountExpr}%)` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Last 5 Purchase Rates Strip */}
              {recentPurchaseRates.length > 0 && (
                <div className="mt-2 pt-1.5 border-t border-slate-100">
                  <div className="text-[10.5px] font-semibold text-slate-500 mb-1 flex items-center gap-1">
                    <History className="w-3 h-3" />
                    Last 5 Purchase Rates (Click to apply)
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {recentPurchaseRates.map((pr, idx) => (
                      <button
                        key={`${pr.invoiceNo}-${idx}`}
                        type="button"
                        onClick={() => {
                          const targetRowId = activeRowLineId || rows[rows.length - 1]?.lineId;
                          if (targetRowId) updateRow(targetRowId, { rate: pr.rate });
                        }}
                        title={`${pr.partyName} · ${pr.invoiceNo} · Qty ${pr.qty} ${pr.unitLabel}`}
                        className="px-1.5 py-0.5 text-[10.5px] font-mono bg-slate-50 hover:bg-amber-50 border border-slate-200 rounded text-slate-800"
                      >
                        {formatINR(pr.rate)} · {formatDisplayDate(pr.date)}
                      </button>
                    ))}
                  </div>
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
          {/* Add/Less Compact Row (+ or - allowed for Freight, Hamali, Packing, Mandi Tax, Brokerage) */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 items-end pb-2 border-b border-slate-200">
            <div>
              <label htmlFor="add-freight" className="block text-[10.5px] text-slate-600 mb-0.5">
                Bhada ₹
              </label>
              <input
                id="add-freight"
                type="number"
                value={addLess.freight || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, freight: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[30px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="add-hamali" className="block text-[10.5px] text-slate-600 mb-0.5">
                Hamali ₹
              </label>
              <input
                id="add-hamali"
                type="number"
                value={addLess.hamali || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, hamali: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[30px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="add-packing" className="block text-[10.5px] text-slate-600 mb-0.5">
                Packing ₹
              </label>
              <input
                id="add-packing"
                type="number"
                value={addLess.packing || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, packing: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[30px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="add-mandi-tax" className="block text-[10.5px] text-slate-600 mb-0.5">
                Mandi Tax ₹
              </label>
              <input
                id="add-mandi-tax"
                type="number"
                value={addLess.mandiTax || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, mandiTax: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[30px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="add-brokerage" className="block text-[10.5px] text-slate-600 mb-0.5">
                Brokerage ₹
              </label>
              <input
                id="add-brokerage"
                type="number"
                value={addLess.brokerage || ''}
                onChange={(e) => setAddLess((a) => ({ ...a, brokerage: Number(e.target.value) || 0 }))}
                placeholder="0"
                className="w-full h-[30px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <label className="h-[30px] inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 cursor-pointer">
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

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleSaveBill(false)}
                className="h-[34px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-slate-800 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                Save Bill
              </button>
              <div className="inline-flex border border-[#0F172A] rounded overflow-hidden" role="group" aria-label="Save and Print in 4 paper sizes">
                {(
                  [
                    ['a4', 'A4'],
                    ['a5', 'A5'],
                    ['thermal', '80mm Thermal'],
                    ['mini', '58mm Mini'],
                  ] as const
                ).map(([fmt, lbl], i) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => void handleSaveBill(true, fmt)}
                    className={`h-[34px] inline-flex items-center gap-1 px-2 text-[11.5px] font-semibold whitespace-nowrap border-r last:border-r-0 border-slate-700 ${
                      i === 0
                        ? 'bg-[#0F172A] text-white hover:bg-slate-800'
                        : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                    }`}
                  >
                    {i === 0 && <Printer className="w-3.5 h-3.5" />}
                    {lbl}
                  </button>
                ))}
              </div>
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
                  <td className="px-3 font-mono font-semibold text-slate-900">
                    <div>{inv.invoiceNo}</div>
                    {inv.actor_email && (
                      <div className="text-[10px] font-sans font-normal text-slate-400 truncate max-w-[140px]">
                        {inv.actor_role || 'STAFF'} · {inv.actor_email}
                      </div>
                    )}
                  </td>
                  <td className="px-2 font-mono text-slate-600">{formatDisplayDate(inv.date)}</td>
                  <td className="px-2 capitalize text-slate-700">{inv.type}</td>
                  <td className="px-2 font-medium text-slate-900">{inv.partyName}</td>
                  <td className="px-2 text-right font-mono tabular-nums">{formatINR(inv.subTotalTaxable)}</td>
                  <td className="px-2 text-right font-mono tabular-nums text-slate-600">
                    {formatINR(inv.totalCgst + inv.totalSgst + inv.totalIgst + inv.totalCess)}
                  </td>
                  <td className="px-2 text-right font-mono font-bold tabular-nums">{formatINR(inv.grandTotal)}</td>
                  <td className="px-3 text-right whitespace-nowrap space-x-2">
                    {(inv.type === 'challan' ||
                      inv.type === 'estimate' ||
                      inv.type === 'vikray_parchi' ||
                      inv.type === 'sale_order' ||
                      inv.type === 'purchase_order') &&
                      !inv.convertedToInvoiceId && (
                      <button
                        type="button"
                        onClick={() => handleConvertToGstBill(inv)}
                        className="inline-flex items-center gap-0.5 text-amber-800 bg-amber-50 border border-amber-300 px-1.5 py-0.5 rounded hover:bg-amber-100 font-semibold text-[11px]"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        Convert to GST Bill
                      </button>
                    )}
                    {inv.type === 'purchase' && (
                      <button
                        type="button"
                        onClick={() => loadSavedInvoice(inv, 'copy_to_sale')}
                        className="inline-flex items-center gap-0.5 text-[#047857] bg-[#ECFDF5] border border-emerald-300 px-1.5 py-0.5 rounded hover:bg-emerald-100 font-semibold text-[11px]"
                      >
                        <Copy className="w-3 h-3" />
                        Copy → Sale
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => loadSavedInvoice(inv, 'clone')}
                      title="Duplicate / Clone Bill"
                      className="inline-flex items-center gap-0.5 text-slate-600 hover:text-[#0F172A] text-[11px]"
                    >
                      <Copy className="w-3 h-3" />
                      Clone
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenEwayBillModal(inv)}
                      className="inline-flex items-center gap-0.5 text-slate-600 hover:text-slate-900"
                    >
                      <FileJson className="w-3 h-3" />
                      EWB
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrintFormat('a4');
                        setPrintInvoice(inv);
                      }}
                      className="inline-flex items-center gap-0.5 text-slate-700 hover:text-[#0F172A] font-medium"
                    >
                      <Printer className="w-3 h-3" />
                      A4
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrintFormat('thermal');
                        setPrintInvoice(inv);
                      }}
                      className="inline-flex items-center gap-0.5 text-slate-600 hover:text-[#0F172A] font-mono text-[11px]"
                    >
                      80mm
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrintFormat('mini');
                        setPrintInvoice(inv);
                      }}
                      className="inline-flex items-center gap-0.5 text-slate-600 hover:text-[#0F172A] font-mono text-[11px]"
                    >
                      58mm
                    </button>
                    {(() => {
                      const p = activeParties.find((x) => x.id === inv.partyId);
                      const upi = settings.upiId
                        ? buildUpiPaymentUri({
                            upiId: settings.upiId,
                            payeeName: settings.upiPayeeName || settings.firmName,
                            amount: inv.grandTotal,
                            note: `Bill ${inv.invoiceNo}`,
                          })
                        : '';
                      const msg = `Namaste ${inv.partyName},\n${inv.type.toUpperCase()} #${inv.invoiceNo} (${formatDisplayDate(inv.date)})\nGrand Total: ${formatINR(inv.grandTotal)}${upi ? `\nPay via UPI: ${upi}` : ''}\n— ${settings.firmName}`;
                      return (
                        <a
                          href={buildWhatsAppShareUrl(p?.whatsapp || p?.phone || '', msg)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-[#047857] hover:underline font-medium"
                        >
                          <MessageCircle className="w-3 h-3" />
                          WA
                        </a>
                      );
                    })()}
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
          initialFormat={printFormat}
          partyPhone={
            activeParties.find((x) => x.id === printInvoice.partyId)?.whatsapp ||
            activeParties.find((x) => x.id === printInvoice.partyId)?.phone ||
            ''
          }
          onPrinted={(id) => {
            void markInvoicePrinted(id);
            setLoadedAuditMeta((prev) => (prev ? { ...prev, printedAt: Date.now() } : prev));
          }}
          onClose={() => setPrintInvoice(null)}
        />
      )}

      {ewayModalTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="eway-modal-title"
        >
          <form
            onSubmit={handleDownloadEwayBillFromModal}
            className="bg-white border border-[#CBD5E1] rounded w-full max-w-md overflow-hidden"
          >
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between">
              <h3 id="eway-modal-title" className="text-xs font-bold flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-amber-400" />
                E-Way Bill NIC JSON · {ewayModalTarget.invoiceNo}
              </h3>
              <button
                type="button"
                onClick={() => setEwayModalTarget(null)}
                aria-label="Close E-Way Bill dialog"
                className="text-slate-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 flex justify-between font-mono text-[11px]">
                <span>Bill Value: {formatINR(ewayModalTarget.grandTotal)}</span>
                <span>
                  Weight:{' '}
                  {(
                    ewayModalTarget.totalTransportWeightKg ??
                    computeTotalTransportWeightKg(ewayModalTarget.lines)
                  ).toFixed(2)}{' '}
                  kg
                </span>
              </div>
              <div>
                <label htmlFor="ewb-transporter-name" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  Transporter Name
                </label>
                <input
                  id="ewb-transporter-name"
                  value={transporterName}
                  onChange={(e) => setTransporterName(e.target.value)}
                  placeholder="e.g. Jaipur Golden Transport"
                  className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="ewb-transporter-id" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Transporter ID (GSTIN)
                  </label>
                  <input
                    id="ewb-transporter-id"
                    value={transporterId}
                    onChange={(e) => setTransporterId(e.target.value.toUpperCase())}
                    placeholder="08AABCT1234A1Z5"
                    className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
                <div>
                  <label htmlFor="ewb-vehicle-no" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    Vehicle Number *
                  </label>
                  <input
                    id="ewb-vehicle-no"
                    required
                    value={vehicleNo}
                    onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                    placeholder="RJ14GA1234"
                    className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="ewb-distance-km" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  Approximate Distance (km) *
                </label>
                <input
                  id="ewb-distance-km"
                  type="number"
                  min={1}
                  required
                  value={distanceKm}
                  onChange={(e) => setDistanceKm(e.target.value)}
                  className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEwayModalTarget(null)}
                  className="h-[34px] px-3 border border-[#CBD5E1] rounded font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-[34px] px-4 bg-[#0F172A] hover:bg-slate-800 text-white rounded font-semibold inline-flex items-center gap-1.5"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  Download NIC E-Way JSON
                </button>
              </div>
            </div>
          </form>
        </div>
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

      {showQuickParty && (
        <QuickPartyModal
          lang={lang}
          defaultRole={docType === 'purchase' ? 'supplier' : 'customer'}
          defaultStateCode={settings.stateCode}
          onClose={() => setShowQuickParty(false)}
          onCreated={(party) => {
            setPartyId(party.id);
            setSaveMessage(`Created Naya Khata "${party.name}" without losing current bill.`);
          }}
        />
      )}

      {quickItemRowId && (
        <QuickItemModal
          lang={lang}
          godowns={activeGodowns}
          onClose={() => setQuickItemRowId(null)}
          onCreated={(item) => {
            setActiveItemContextId(item.id);
            if (quickItemRowId === '__append__' || rows.length === 0) {
              setRows((prev) => [...prev, createDefaultRow(item)]);
            } else {
              setRows((prev) =>
                prev.map((r) =>
                  r.lineId === quickItemRowId
                    ? {
                        ...r,
                        itemId: item.id,
                        rate:
                          docType === 'purchase'
                            ? item.costPrice
                            : priceTier === 'retail'
                              ? item.retailRate
                              : priceTier === 'semi_wholesale'
                                ? item.semiWholesaleRate ?? item.wholesaleRate
                                : priceTier === 'mrp'
                                  ? item.mrp
                                  : item.wholesaleRate,
                      }
                    : r
                )
              );
            }
            setSaveMessage(`Created Naya Maal "${item.name}" and added to bill.`);
          }}
        />
      )}
    </div>
  );
};
