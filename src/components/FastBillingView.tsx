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
import {
  FOOTWEAR_SIZE_PRESETS,
  formatSizeBreakdownSummary,
  getSortedSizesForItem,
  isFootwearItem,
  matchFootwearScanCode,
  parseSizeRatioExpression,
  translateFootwearGroup,
} from '../engine/footwearEngine';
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
  t,
  todayISO,
  tr,
  translateFirmName,
  translateRoleName,
  translateStateName,
  translateUnit,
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
  const [footwearGstSlabMode, setFootwearGstSlabMode] = useState<boolean>(true);
  const [exchangeRowId, setExchangeRowId] = useState<string | null>(null);
  const [exchangeReturnSize, setExchangeReturnSize] = useState<string>('8');
  const [exchangeNewSize, setExchangeNewSize] = useState<string>('9');
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const [activeItemContextId, setActiveItemContextId] = useState<string>(billableItems[0]?.id ?? '');
  const [saveMessage, setSaveMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);
  const [printFormat, setPrintFormat] = useState<PrintFormat>('a4');
  const [activeHoldCartId, setActiveHoldCartId] = useState<string | null>(null);
  const hasFootwearCatalog = useMemo(() => billableItems.some((it) => isFootwearItem(it)), [billableItems]);
  const isPurchaseDoc = docType === 'purchase' || docType === 'purchase_order' || docType === 'stock_only';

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

  function createDefaultRow(item?: InventoryItem, forcedSize?: string): DraftRow {
    const chosen = item ?? billableItems[0];
    const resolved = resolveTierRate(chosen, priceTier);
    const isFw = isFootwearItem(chosen);
    const defaultUnit: 'primary' | 'secondary' | 'quintal' =
      chosen?.talpatiMode || isFw
        ? 'secondary'
        : chosen?.quintalMode
          ? 'quintal'
          : 'primary';
    let defaultSize: string | undefined = forcedSize;
    if (!defaultSize && isFw && !isPurchaseDoc) {
      const sizes = getSortedSizesForItem(chosen);
      defaultSize = sizes.find((sz) => (chosen?.sizeStock?.[sz] ?? 0) > 0) ?? sizes[0];
    }
    const defaultMarka =
      isFw && defaultSize && !isPurchaseDoc
        ? `${t(lang, 'fwSize')} ${defaultSize}`
        : '';

    return {
      lineId: generateId('ln'),
      itemId: chosen?.id ?? '',
      godownId: defaultGodownId,
      variantLabel: chosen?.variants?.[0]?.label ?? '',
      footwearSize: defaultSize,
      isReturn: false,
      qtyInput: '1',
      marka: defaultMarka,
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
        const effectiveItem =
          isFootwearItem(item) && row.overrideGstPercent === undefined
            ? { ...item, footwearGstSlab: footwearGstSlabMode }
            : item;
        return calculateInvoiceLine({
          lineId: row.lineId,
          item: effectiveItem,
          godownId: row.godownId,
          serialNumbers: row.serialNumbers,
          variantLabel: row.variantLabel || undefined,
          footwearSize: row.footwearSize,
          sizeBreakdown: row.sizeBreakdown,
          cartonCount: row.cartonCount,
          sizeRatioExpr: row.sizeRatioExpr,
          overrideGstPercent: row.overrideGstPercent,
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
  }, [rows, itemMap, isInterState, footwearGstSlabMode]);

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

  const partyCreditDaysLimit = selectedParty
    ? selectedParty.creditDays ?? selectedParty.creditLimitDays ?? 0
    : 0;

  const partyOverdueDays = useMemo(() => {
    if (!selectedParty || currentPartyBalance <= 0 || partyCreditDaysLimit <= 0) return 0;
    const todayMs = new Date(`${todayISO()}T00:00:00`).getTime();
    let oldestAge = 0;
    for (const inv of invoices) {
      if (inv.is_deleted || inv.partyId !== selectedParty.id) continue;
      if (inv.type !== 'sale' && inv.type !== 'vikray_parchi') continue;
      const invMs = new Date(`${inv.date}T00:00:00`).getTime();
      const age = Math.max(0, Math.floor((todayMs - invMs) / 86_400_000));
      if (age > oldestAge) oldestAge = age;
    }
    return oldestAge > partyCreditDaysLimit ? oldestAge - partyCreditDaysLimit : 0;
  }, [selectedParty, currentPartyBalance, partyCreditDaysLimit, invoices]);

  const creditDaysExceeded = Boolean(
    selectedParty && docType === 'sale' && partyOverdueDays > 0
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
        ? tr(lang, `Copied from Purchase #${inv.invoiceNo}`, `खरीद बिल #${inv.invoiceNo} से प्रतिलिपि`)
        : mode === 'clone'
          ? tr(lang, `Cloned from #${inv.invoiceNo}`, `#${inv.invoiceNo} की प्रतिलिपि`)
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
          footwearSize: l.footwearSize,
          sizeBreakdown: l.sizeBreakdown ? { ...l.sizeBreakdown } : undefined,
          cartonCount: l.cartonCount,
          sizeRatioExpr: l.sizeRatioExpr,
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
        ? tr(
            lang,
            `Loaded ${inv.invoiceNo} for viewing/editing. Use Alt+←/→ to step bills or click + New Bill.`,
            `बिल ${inv.invoiceNo} देखने/संपादित करने हेतु लोड हुआ। पिछले/अगले बिल के लिए Alt+←/→ दबाएँ।`
          )
        : mode === 'copy_to_sale'
          ? tr(
              lang,
              `Copied Purchase ${inv.invoiceNo} into a new Tax Invoice with selling rates.`,
              `खरीद बिल ${inv.invoiceNo} को बिक्री दरों के साथ नए कर बीजक में कॉपी किया गया।`
            )
          : tr(
              lang,
              `Cloned ${inv.invoiceNo} into a fresh voucher draft.`,
              `बिल ${inv.invoiceNo} की नई प्रतिलिपि तैयार हुई।`
            )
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
      setSaveMessage(tr(lang, 'Returned to new voucher entry.', 'नए वाउचर फॉर्म पर वापस आ गए।'));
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
            const isFw = isFootwearItem(item);
            next.unitUsed =
              item.talpatiMode || isFw
                ? 'secondary'
                : item.quintalMode
                  ? 'quintal'
                  : 'primary';
            next.rate = resolved.rate;
            if (resolved.discountExpr) next.discountExpr = resolved.discountExpr;
            next.variantLabel = item.variants?.[0]?.label ?? '';
            next.overrideGstPercent = undefined;
            if (isFw) {
              if (!isPurchaseDoc) {
                const sizes = getSortedSizesForItem(item);
                const firstAvail = sizes.find((sz) => (item.sizeStock?.[sz] ?? 0) > 0) ?? sizes[0];
                next.footwearSize = firstAvail;
                next.sizeBreakdown = undefined;
                next.cartonCount = undefined;
                next.sizeRatioExpr = undefined;
                next.marka = firstAvail ? `${t(lang, 'fwSize')} ${firstAvail}` : '';
              } else {
                next.footwearSize = undefined;
                next.cartonCount = 1;
                next.sizeRatioExpr = '';
                next.sizeBreakdown = undefined;
              }
            } else {
              next.footwearSize = undefined;
              next.sizeBreakdown = undefined;
              next.cartonCount = undefined;
              next.sizeRatioExpr = undefined;
            }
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

  function handleApplyCartonRatio(
    lineId: string,
    cartons: number,
    ratioExpr: string
  ) {
    const safeCartons = Math.max(1, Number(cartons) || 1);
    const parsed = parseSizeRatioExpression(ratioExpr, safeCartons);
    setRows((prev) =>
      prev.map((r) => {
        if (r.lineId !== lineId) return r;
        if (!parsed.isValid) {
          return {
            ...r,
            cartonCount: safeCartons,
            sizeRatioExpr: ratioExpr,
          };
        }
        const summary = formatSizeBreakdownSummary(parsed.totalBySize);
        return {
          ...r,
          cartonCount: safeCartons,
          sizeRatioExpr: ratioExpr,
          sizeBreakdown: parsed.totalBySize,
          qtyInput: String(parsed.totalPairs),
          unitUsed: 'secondary',
          marka: `${safeCartons} ${t(lang, 'fwCartonPetti')} · ${summary}`,
        };
      })
    );
  }

  function handleApplyDirectPurchaseSize(
    lineId: string,
    size: string,
    qtyVal: number
  ) {
    const safeQty = Math.max(0, Number(qtyVal) || 0);
    setRows((prev) =>
      prev.map((r) => {
        if (r.lineId !== lineId) return r;
        const nextBreakdown: Record<string, number> = { ...(r.sizeBreakdown ?? {}) };
        if (safeQty > 0) {
          nextBreakdown[size] = safeQty;
        } else {
          delete nextBreakdown[size];
        }
        const totalPairs = Object.values(nextBreakdown).reduce((s, q) => s + (Number(q) || 0), 0);
        const summary = formatSizeBreakdownSummary(nextBreakdown);
        return {
          ...r,
          sizeBreakdown: nextBreakdown,
          sizeRatioExpr: summary,
          cartonCount: undefined,
          qtyInput: totalPairs > 0 ? String(totalPairs) : '1',
          unitUsed: 'secondary',
          marka: summary ? `${t(lang, 'fwSize')}: ${summary}` : r.marka,
        };
      })
    );
  }

  function handleOpenSizeExchange(row: DraftRow, item: InventoryItem) {
    const sizes = getSortedSizesForItem(item);
    const cur = row.footwearSize || sizes[0] || '8';
    const alt =
      sizes.find((sz) => sz !== cur && (item.sizeStock?.[sz] ?? 0) > 0) ??
      sizes.find((sz) => sz !== cur) ??
      cur;
    setExchangeRowId(row.lineId);
    setExchangeReturnSize(cur);
    setExchangeNewSize(alt);
  }

  function handleConfirmSizeExchange(row: DraftRow, item: InventoryItem) {
    if (!exchangeReturnSize || !exchangeNewSize) return;
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.lineId === row.lineId);
      if (idx < 0) return prev;
      const returnRow: DraftRow = {
        ...row,
        isReturn: true,
        qtyInput: '1',
        unitUsed: 'secondary',
        footwearSize: exchangeReturnSize,
        marka: `${t(lang, 'fwSizeExchange')}: ${t(lang, 'fwSize')} ${exchangeReturnSize} (-)`,
      };
      const replacementRow: DraftRow = {
        ...row,
        lineId: generateId('ln'),
        isReturn: false,
        qtyInput: '1',
        unitUsed: 'secondary',
        footwearSize: exchangeNewSize,
        marka: `${t(lang, 'fwSizeExchange')}: ${t(lang, 'fwSize')} ${exchangeNewSize} (+)`,
      };
      const copy = [...prev];
      copy.splice(idx, 1, returnRow, replacementRow);
      return copy;
    });
    setExchangeRowId(null);
    setSaveMessage(
      tr(
        lang,
        `Size exchange added for "${item.name}": Returned Size ${exchangeReturnSize} (-1 Pair) → Issued Size ${exchangeNewSize} (+1 Pair).`,
        `"${item.nameHi || item.name}" की साइज अदला-बदली जोड़ी गई: वापसी साइज ${exchangeReturnSize} (-1 जोड़ी) → नया साइज ${exchangeNewSize} (+1 जोड़ी)।`
      )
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
    const scanResult = matchFootwearScanCode(raw, billableItems);
    const matched = scanResult?.item;
    const matchedSize = scanResult?.matchedSize;
    if (!matched) {
      setErrorMessage(
        tr(
          lang,
          `No active item matches barcode/article "${raw}".`,
          `बारकोड/आर्टिकल "${raw}" से कोई सक्रिय आइटम नहीं मिला।`
        )
      );
      return;
    }
    setActiveItemContextId(matched.id);
    setRows((prev) => {
      const existingIdx = prev.findIndex(
        (r) =>
          r.itemId === matched.id &&
          !r.isReturn &&
          (!matchedSize || r.footwearSize === matchedSize)
      );
      if (existingIdx >= 0) {
        return prev.map((r, idx) => {
          if (idx !== existingIdx) return r;
          const currentQty = Number(r.qtyInput);
          const nextQty = Number.isFinite(currentQty) ? currentQty + 1 : 1;
          return { ...r, qtyInput: String(nextQty) };
        });
      }
      const nextRow = createDefaultRow(matched, matchedSize);
      nextRow.qtyInput = '1';
      return [...prev, nextRow];
    });
    setSaveMessage(
      matchedSize
        ? tr(
            lang,
            `Scanned "${matched.name}" (${matched.articleNo || matched.barcode || raw} · Size ${matchedSize}) — +1 Pair.`,
            `"${matched.nameHi || matched.name}" (${matched.articleNo || matched.barcode || raw} · साइज ${matchedSize}) स्कैन हुआ — +1 जोड़ी।`
          )
        : tr(
            lang,
            `Scanned "${matched.name}" (${matched.articleNo || matched.barcode || raw}) — Qty +1.`,
            `"${matched.nameHi || matched.name}" (${matched.articleNo || matched.barcode || raw}) स्कैन हुआ — मात्रा +1।`
          )
    );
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
        tr(
          lang,
          `Maximum ${MAX_HOLD_BILLS} Hold Bills active. Resume or close one before holding another.`,
          `अधिकतम ${MAX_HOLD_BILLS} बिल रोके जा सकते हैं। नया बिल रोकने से पहले कोई एक खोलें या बंद करें।`
        )
      );
      return;
    }
    const partyName =
      (lang === 'hi' ? selectedParty?.nameHi || selectedParty?.name : selectedParty?.name) ||
      tr(lang, 'Walk-in Customer', 'नकद ग्राहक');
    const cartId = existingCart?.id ?? generateId('hold');
    const draftCart: HoldBillCart = {
      id: cartId,
      slotIndex,
      label: buildHoldBillLabel({ slotIndex, partyName, rows }, lang),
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
        tr(
          lang,
          `Bill held in Slot #${slotIndex + 1} (${draftCart.label} · ${formatINR(totals.grandTotal)}). Ready for next customer.`,
          `बिल स्लॉट #${slotIndex + 1} में रोका गया (${draftCart.label} · ${formatINR(totals.grandTotal)})। अगले ग्राहक के लिए तैयार।`
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : tr(lang, 'Unable to hold bill.', 'बिल रोकने में समस्या आई।')
      );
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
    setSaveMessage(tr(lang, `Resumed held bill: ${cart.label}`, `रोका गया बिल पुनः खुला: ${cart.label}`));
  }

  async function handleDiscardHoldBill(cart: HoldBillCart) {
    await deleteHoldBillCart(cart.id);
    if (activeHoldCartId === cart.id) {
      setActiveHoldCartId(null);
    }
    setSaveMessage(tr(lang, `Closed Hold Bill tab "${cart.label}".`, `रोका गया बिल "${cart.label}" बंद किया गया।`));
  }

  function docTypeLabel(type: InvoiceType): string {
    if (lang !== 'hi') {
      switch (type) {
        case 'sale': return 'Tax Invoice';
        case 'purchase': return 'Purchase Bill';
        case 'vikray_parchi': return 'Vikray Parchi';
        case 'sale_order': return 'Sale Order';
        case 'purchase_order': return 'Purchase Order';
        case 'estimate': return 'Estimate';
        case 'challan': return 'Delivery Challan';
        case 'stock_only': return 'Stock-Only';
      }
    }
    switch (type) {
      case 'sale': return 'कर बीजक';
      case 'purchase': return 'खरीद बिल';
      case 'vikray_parchi': return 'विक्रय पर्ची';
      case 'sale_order': return 'बिक्री ऑर्डर';
      case 'purchase_order': return 'खरीद ऑर्डर';
      case 'estimate': return 'अनुमान';
      case 'challan': return 'चालान';
      case 'stock_only': return 'केवल स्टॉक';
    }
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
    const srcLabel = docTypeLabel(sourceDoc.type);
    setNotes(
      tr(
        lang,
        `Converted from ${srcLabel} ${sourceDoc.invoiceNo}`,
        `${srcLabel} ${sourceDoc.invoiceNo} से परिवर्तित`
      )
    );
    setRows(
      sourceDoc.lines.map((l) => ({
        lineId: generateId('ln'),
        itemId: l.itemId,
        godownId: l.godownId,
        variantLabel: l.variantLabel ?? '',
        footwearSize: l.footwearSize,
        sizeBreakdown: l.sizeBreakdown ? { ...l.sizeBreakdown } : undefined,
        cartonCount: l.cartonCount,
        sizeRatioExpr: l.sizeRatioExpr,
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
      tr(
        lang,
        `Loaded ${srcLabel} ${sourceDoc.invoiceNo} into ${targetType === 'purchase' ? 'Purchase Bill' : 'GST Tax Invoice'}. Click Save & Print to issue.`,
        `${srcLabel} ${sourceDoc.invoiceNo} को ${targetType === 'purchase' ? 'खरीद बिल' : 'जीएसटी कर बीजक'} में लोड किया गया। जारी करने हेतु सहेजें।`
      )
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
      setErrorMessage(
        tr(
          lang,
          `Role "${activeUser.role}" does not have permission to create vouchers.`,
          `आपकी भूमिका को नया वाउचर बनाने की अनुमति नहीं है।`
        )
      );
      return;
    }
    const invoice = buildInvoiceObject();
    if (!invoice) {
      setErrorMessage(
        tr(
          lang,
          'Select a party and at least one valid item row.',
          'कृपया पार्टी और कम से कम एक आइटम चुनें।'
        )
      );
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
        tr(
          lang,
          `${invoice.invoiceNo} saved (${formatINR(invoice.grandTotal)}). ${
            invoice.type === 'sale_order' ||
            invoice.type === 'purchase_order' ||
            invoice.type === 'estimate' ||
            invoice.type === 'vikray_parchi'
              ? 'Saved as non-GST slip/order (GST untouched until converted).'
              : 'Stock & ledgers updated.'
          }`,
          `${invoice.invoiceNo} सहेजा गया (${formatINR(invoice.grandTotal)})। ${
            invoice.type === 'sale_order' ||
            invoice.type === 'purchase_order' ||
            invoice.type === 'estimate' ||
            invoice.type === 'vikray_parchi'
              ? 'गैर-जीएसटी पर्ची/ऑर्डर के रूप में सहेजा गया।'
              : 'स्टॉक व बही-खाते अद्यतन हो गए।'
          }`
        )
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
      setErrorMessage(
        err instanceof Error ? err.message : tr(lang, 'Unable to save bill.', 'बिल सहेजने में समस्या आई।')
      );
    }
  }

  function handleOpenEwayBillModal(target?: Invoice) {
    const inv = target ?? buildInvoiceObject();
    if (!inv) {
      setErrorMessage(
        tr(
          lang,
          'Add a party and at least one item before generating an E-Way Bill JSON.',
          'ई-वे बिल फ़ाइल बनाने से पहले पार्टी और कम से कम एक आइटम जोड़ें।'
        )
      );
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
      transporterName: transporterName.trim() || tr(lang, 'Self / Local Transport', 'स्वयं / स्थानीय परिवहन'),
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
      tr(
        lang,
        `NIC E-Way Bill JSON generated for ${enriched.invoiceNo} (Vehicle ${enriched.vehicleNo}, ${enriched.distanceKm} km).`,
        `${enriched.invoiceNo} के लिए ई-वे बिल फ़ाइल तैयार हुई (वाहन ${enriched.vehicleNo}, ${enriched.distanceKm} किमी)।`
      )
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
        setSaveMessage(
          tr(lang, `Imported purchase bill lines from ${file.name}.`, `${file.name} से खरीद बिल पंक्तियाँ आयात हुईं।`)
        );
      } else {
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
        setSaveMessage(
          tr(
            lang,
            `Imported ${importedRows.length} purchase lines from CSV.`,
            `फ़ाइल से ${importedRows.length} खरीद पंक्तियाँ आयात हुईं।`
          )
        );
      }
    } catch {
      setErrorMessage(
        tr(lang, 'Invalid vendor purchase JSON/CSV file.', 'अमान्य सप्लायर खरीद फ़ाइल।')
      );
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
        aria-label={tr(lang, 'Hold Bill Counter Tabs', 'रोके गए बिल काउंटर टैब')}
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
            {tr(lang, '+ Active Bill', '+ सक्रिय बिल')}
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
                    {tr(lang, `H${cart.slotIndex + 1}`, `रोक ${cart.slotIndex + 1}`)}
                  </span>
                  <span>{cart.label}</span>
                  <span className="font-mono tabular-nums text-[11px] text-[#047857]">
                    {formatINR(cart.estimatedTotal, false)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDiscardHoldBill(cart)}
                  aria-label={tr(lang, `Close Hold Bill ${cart.label}`, `रोका गया बिल बंद करें`)}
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
            {tr(lang, 'Held:', 'रोके गए:')} {holdBills.length}/{MAX_HOLD_BILLS}
          </span>
          <button
            type="button"
            onClick={() => void handleHoldCurrentBill()}
            disabled={!activeHoldCartId && holdBills.length >= MAX_HOLD_BILLS}
            className="h-[28px] px-2.5 rounded border border-amber-400 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
          >
            <PauseCircle className="w-3.5 h-3.5" />
            {activeHoldCartId
              ? tr(lang, 'Update Hold Bill', 'रोका गया बिल अपडेट करें')
              : tr(lang, 'Hold Bill', 'बिल रोकें')}
          </button>
        </div>
      </div>

      {/* Header Strip: Bill Type, Bill No, Date, Party (with live Due & Credit Limit), Place of Supply */}
      <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <div className="inline-flex flex-wrap border border-[#CBD5E1] rounded overflow-hidden bg-slate-100" role="tablist">
            {(
              [
                ['sale', tr(lang, 'Tax Invoice', 'कर बीजक')],
                ['purchase', tr(lang, 'Purchase Bill', 'खरीद बिल')],
                ['vikray_parchi', tr(lang, 'Vikray Parchi', 'विक्रय पर्ची')],
                ['sale_order', tr(lang, 'Sale Order', 'बिक्री ऑर्डर')],
                ['purchase_order', tr(lang, 'Purchase Order', 'खरीद ऑर्डर')],
                ['estimate', tr(lang, 'Estimate', 'अनुमान')],
                ['challan', tr(lang, 'Challan', 'चालान')],
                ['stock_only', tr(lang, 'Stock-Only', 'केवल स्टॉक')],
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
                  title={
                    isLocked
                      ? tr(
                          lang,
                          'Purchase bills & purchase rate edits are restricted for Counter Operators',
                          'काउंटर ऑपरेटर के लिए खरीद बिल व खरीद दर सीमित है'
                        )
                      : undefined
                  }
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
              <div className="inline-flex items-center border border-[#CBD5E1] rounded overflow-hidden bg-white" aria-label={tr(lang, 'Navigate Saved Bills', 'सहेजे गए बिल देखें')}>
                <button
                  type="button"
                  onClick={() => stepSavedBill(-1)}
                  title={tr(lang, 'Previous saved bill (Alt + Left Arrow)', 'पिछला सहेजा गया बिल')}
                  aria-label={tr(lang, 'Previous saved bill', 'पिछला बिल')}
                  className="h-[28px] px-1.5 text-slate-600 hover:bg-slate-100 border-r border-[#CBD5E1]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <select
                  aria-label={tr(lang, 'Jump to Saved Bill Number', 'सहेजे गए बिल पर जाएँ')}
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
                  <option value="">
                    {tr(lang, 'New', 'नया')} ({nextInvoiceNo})
                  </option>
                  {[...sameTypeBills].reverse().map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.invoiceNo} · {formatINR(b.grandTotal, false)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => stepSavedBill(1)}
                  title={tr(lang, 'Next saved bill (Alt + Right Arrow)', 'अगला सहेजा गया बिल')}
                  aria-label={tr(lang, 'Next saved bill', 'अगला बिल')}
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
                {tr(lang, 'Clone Bill', 'बिल प्रतिलिपि')}
              </button>
            )}

            <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden" aria-label={tr(lang, 'Multi-Rate Tier Matrix', 'भाव श्रेणी चयन')}>
              {(
                [
                  ['wholesale', tr(lang, 'Wholesale', 'थोक')],
                  ['semi_wholesale', tr(lang, 'Semi-Whsl', 'अर्ध-थोक')],
                  ['retail', tr(lang, 'Retail', 'खुदरा')],
                  ['mrp', tr(lang, 'MRP', 'एमआरपी')],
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
                  {tr(lang, 'RCM', 'आरसीएम')}
                </label>
                <label className="h-[28px] inline-flex items-center gap-1 px-2 border border-[#CBD5E1] rounded bg-white hover:bg-slate-50 cursor-pointer font-medium">
                  <Upload className="w-3 h-3" />
                  {tr(lang, 'Import Vendor Bill', 'सप्लायर बिल आयात')}
                  <input type="file" accept=".json,.csv" onChange={handleImportPurchaseFile} className="hidden" />
                </label>
              </>
            )}

            {openConvertibles.length > 0 && (
              <select
                aria-label={tr(lang, 'Convert Order, Vikray Parchi, Estimate or Challan to GST Bill', 'पर्ची / ऑर्डर को जीएसटी बिल में बदलें')}
                defaultValue=""
                onChange={(e) => {
                  const doc = openConvertibles.find((c) => c.id === e.target.value);
                  if (doc) handleConvertToGstBill(doc);
                  e.target.value = '';
                }}
                className="h-[28px] px-2 text-xs bg-amber-50 border border-amber-400 text-amber-950 font-medium rounded"
              >
                <option value="">
                  {tr(lang, 'Convert Slip / Order', 'पर्ची / ऑर्डर बदलें')} ({openConvertibles.length})
                </option>
                {openConvertibles.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    [{docTypeLabel(doc.type)}] {doc.invoiceNo} ·{' '}
                    {lang === 'hi' ? doc.partyNameHi || doc.partyName : doc.partyName}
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
                {tr(lang, 'Party Name', 'पार्टी का नाम')}
              </label>
              <button
                type="button"
                onClick={() => setShowQuickParty(true)}
                className="text-[10.5px] font-semibold text-[#047857] hover:underline inline-flex items-center gap-0.5"
              >
                <UserPlus className="w-3 h-3" />
                {tr(lang, '+ New (Alt+C)', '+ नया खाता')}
              </button>
            </div>
            <select
              id="bill-party"
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              {activeParties.filter((p) => p.role !== 'expense_ledger').length === 0 ? (
                <option value="">
                  {tr(lang, '-- Click + New (Alt+C) to create Party --', '-- नया खाता बनाने हेतु + नया खाता दबाएँ --')}
                </option>
              ) : (
                activeParties
                  .filter((p) => p.role !== 'expense_ledger')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {lang === 'hi' ? p.nameHi || p.name : p.name}
                      {p.alias ? ` (${p.alias})` : ''}
                    </option>
                  ))
              )}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="bill-no" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              {tr(lang, 'Bill No', 'बिल संख्या')}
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
              {tr(lang, 'Date', 'तिथि')}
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
              {tr(lang, 'Payment Mode', 'भुगतान माध्यम')}
            </label>
            <select
              id="bill-paymode"
              value={paymentMode}
              onChange={(e) =>
                setPaymentMode(e.target.value as 'credit' | 'cash' | 'upi' | 'bank')
              }
              className="w-full h-[34px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
            >
              <option value="credit">{tr(lang, 'Credit', 'उधार')}</option>
              <option value="cash">{tr(lang, 'Cash Counter', 'नकद काउंटर')}</option>
              <option value="upi">{tr(lang, 'UPI', 'यूपीआई')}</option>
              <option value="bank">{tr(lang, 'Bank / NEFT', 'बैंक / एनईएफटी')}</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="bill-vehicle" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              {tr(lang, 'Place of Supply / Vehicle', 'आपूर्ति स्थान / वाहन')}
            </label>
            <input
              id="bill-vehicle"
              value={vehicleNo}
              onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
              placeholder={`${translateStateName(lang, selectedParty?.stateName ?? 'Rajasthan')} · ${tr(lang, 'Vehicle No.', 'वाहन संख्या')}`}
              className="w-full h-[34px] px-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded"
            />
          </div>
        </div>

        {/* Inline Live Context Bar: Current Due, Credit Limit, Place of Supply */}
        {selectedParty && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                {tr(lang, 'Pending Balance:', 'बकाया शेष:')}{' '}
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
                  {currentPartyBalance > 0
                    ? tr(lang, 'Lena', 'लेना')
                    : currentPartyBalance < 0
                      ? tr(lang, 'Dena', 'देना')
                      : tr(lang, 'Settled', 'चुकता')}
                </strong>
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-mono tabular-nums text-slate-600">
                {tr(lang, 'Credit Limit:', 'उधार सीमा:')}{' '}
                {selectedParty.creditLimitAmount > 0
                  ? formatINR(selectedParty.creditLimitAmount)
                  : tr(lang, 'None', 'कोई नहीं')}
                {partyCreditDaysLimit > 0
                  ? ` · ${partyCreditDaysLimit} ${tr(lang, 'days', 'दिन')}`
                  : ''}
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-700">
                {tr(lang, 'Place of Supply:', 'आपूर्ति राज्य:')}{' '}
                <strong className="font-mono">
                  {selectedParty.stateCode} - {translateStateName(lang, selectedParty.stateName)} (
                  {isInterState
                    ? tr(lang, 'IGST', 'आईजीएसटी')
                    : tr(lang, 'CGST+SGST', 'सीजीएसटी+एसजीएसटी')}
                  )
                </strong>
              </span>
            </div>
            {(creditLimitExceeded || creditDaysExceeded) && (
              <div className="flex flex-wrap items-center gap-2">
                {creditLimitExceeded && (
                  <span role="alert" className="inline-flex items-center gap-1 font-semibold text-[#B91C1C]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {tr(
                      lang,
                      `Credit Limit Exceeded (Projected ${formatINR(projectedBalance)})`,
                      `उधार सीमा पार हुई (अनुमानित ${formatINR(projectedBalance)})`
                    )}
                  </span>
                )}
                {creditDaysExceeded && (
                  <span role="alert" className="inline-flex items-center gap-1 font-semibold text-[#B91C1C]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {tr(
                      lang,
                      `Credit Days Breached (+${partyOverdueDays}d overdue)`,
                      `उधार अवधि पार (+${partyOverdueDays} दिन अतिदेय)`
                    )}
                  </span>
                )}
              </div>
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
              {tr(lang, 'Audit Info', 'ऑडिट विवरण')} ({translateRoleName(lang, shopRole)})
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[10.5px]">
              <span>
                {tr(lang, 'Created:', 'निर्मित:')}{' '}
                {loadedAuditMeta.createdAt
                  ? new Date(loadedAuditMeta.createdAt).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN')
                  : '—'}
              </span>
              <span>
                {tr(lang, 'Last Edited:', 'अंतिम संपादन:')}{' '}
                {loadedAuditMeta.lastEditedAt
                  ? new Date(loadedAuditMeta.lastEditedAt).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN')
                  : tr(lang, 'Never', 'कभी नहीं')}
              </span>
              <span>
                {tr(lang, 'Printed:', 'प्रिंट किया:')}{' '}
                {loadedAuditMeta.printedAt
                  ? new Date(loadedAuditMeta.printedAt).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN')
                  : tr(lang, 'Not yet', 'अभी नहीं')}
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
              aria-label={tr(lang, 'Scan Barcode or Enter Item Code', 'बारकोड स्कैन करें या आइटम कोड दर्ज करें')}
              value={barcodeScanInput}
              onChange={(e) => setBarcodeScanInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleBarcodeScanSubmit();
                }
              }}
              placeholder={tr(
                lang,
                'Scan Barcode / Article No. / Brand & press Enter...',
                'बारकोड / आर्टिकल नं. / ब्रांड स्कैन कर एंटर दबाएँ...'
              )}
              className="w-full h-[30px] pl-8 pr-2 font-mono text-xs bg-amber-50/40 border border-amber-400 rounded focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <button
            type="submit"
            className="h-[30px] px-2.5 bg-[#0F172A] hover:bg-slate-800 text-white font-semibold rounded whitespace-nowrap"
          >
            {tr(lang, 'Add Scan', 'स्कैन जोड़ें')}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-3">
          {hasFootwearCatalog && (
            <label
              className="inline-flex items-center gap-1.5 font-semibold text-sky-900 bg-sky-50 border border-sky-200 px-2 h-[28px] rounded cursor-pointer"
              title={tr(
                lang,
                'Auto-apply 5% GST up to ₹1,000/pair and 18% GST above ₹1,000/pair',
                '₹1,000/जोड़ी तक 5% और ₹1,000 से अधिक पर 18% जीएसटी स्वतः लागू करें'
              )}
            >
              <input
                type="checkbox"
                aria-label={t(lang, 'fwGstSlab')}
                checked={footwearGstSlabMode}
                onChange={(e) => setFootwearGstSlabMode(e.target.checked)}
              />
              <span>
                {t(lang, 'fwGstSlab')} (5%/18%)
              </span>
            </label>
          )}
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={oneEnterFastMode}
              onChange={(e) => setOneEnterFastMode(e.target.checked)}
            />
            <Zap className="w-3.5 h-3.5 text-amber-600" />
            {tr(lang, '1-Enter Fast Billing', '1-एंटर तेज़ बिलिंग')}
          </label>
          <span className="hidden md:inline text-[11px] font-mono text-slate-400">
            {tr(
              lang,
              'Alt+←/→ Browse Bills · Alt+H Hold · Alt+1–5 Slot · Ctrl+S Save & Print',
              'ऑल्ट+←/→ बिल बदलें · ऑल्ट+एच रोकें · कंट्रोल+एस सहेजें व प्रिंट'
            )}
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
                <th className="px-2 w-[255px] border-r border-slate-700">
                  {tr(lang, 'Item Name / Barcode / Godown', 'आइटम / बारकोड / गोदाम')}
                </th>
                <th className="px-2 w-[74px] border-r border-slate-700">{tr(lang, 'HSN', 'एचएसएन')}</th>
                <th className="px-2 w-[180px] border-r border-slate-700">
                  {tr(lang, 'Talpati / Qty', 'तलपट्टी / मात्रा')}
                </th>
                <th className="px-2 w-[92px] border-r border-slate-700">{tr(lang, 'Unit', 'इकाई')}</th>
                <th className="px-2 w-[96px] text-right border-r border-slate-700">
                  {tr(lang, 'Rate (₹)', 'दर (₹)')}
                </th>
                <th className="px-2 w-[78px] border-r border-slate-700">{tr(lang, 'Disc %', 'छूट %')}</th>
                <th className="px-2 w-[88px] border-r border-slate-700">
                  {tr(lang, 'Tax % / Mode', 'कर % / प्रकार')}
                </th>
                <th className="px-2 w-[112px] text-right border-r border-slate-700">
                  {tr(lang, 'Total (₹)', 'कुल (₹)')}
                </th>
                <th className="px-1 w-[36px]" aria-label={tr(lang, 'Remove row', 'पंक्ति हटाएँ')} />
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

                const isFwRow = isFootwearItem(item);
                const fwSizes = isFwRow ? getSortedSizesForItem(item) : [];
                const displaySizes = fwSizes.length > 0 ? fwSizes : ['6', '7', '8', '9', '10'];

                return (
                  <React.Fragment key={row.lineId}>
                    <tr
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
                            aria-label={tr(lang, `Row ${idx + 1} Item`, `पंक्ति ${idx + 1} आइटम`)}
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
                              <option value="">
                                {tr(lang, '-- Click + Item --', '-- + नया माल दबाएँ --')}
                              </option>
                            ) : (
                              billableItems.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.articleNo ? `[${it.articleNo}] ` : ''}
                                  {lang === 'hi' ? it.nameHi || it.name : it.name}
                                  {it.brand ? ` · ${it.brand}` : ''}
                                  {!it.articleNo && it.barcode ? ` [${it.barcode}]` : ''}
                                </option>
                              ))
                            )}
                          </select>
                          <button
                            type="button"
                            title={tr(lang, 'Create New Item inline', 'यहीं नया माल बनाएँ')}
                            aria-label={tr(lang, `New Item for Row ${idx + 1}`, `पंक्ति ${idx + 1} के लिए नया माल`)}
                            onClick={() => setQuickItemRowId(row.lineId)}
                            className="h-[34px] px-1.5 shrink-0 border border-[#CBD5E1] rounded bg-white hover:bg-amber-50 text-slate-700"
                          >
                            <PackagePlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          {item?.isServiceItem ? (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-300 rounded">
                              {tr(lang, 'SERVICE · No Stock', 'सेवा · बिना स्टॉक')}
                            </span>
                          ) : (
                            <select
                              aria-label={tr(lang, `Row ${idx + 1} Godown`, `पंक्ति ${idx + 1} गोदाम`)}
                              value={row.godownId}
                              onChange={(e) => updateRow(row.lineId, { godownId: e.target.value })}
                              className="h-[24px] px-1 text-[10.5px] bg-slate-50 border border-slate-200 rounded text-slate-600"
                            >
                              {activeGodowns.map((g) => (
                                <option key={g.id} value={g.id}>
                                  {lang === 'hi'
                                    ? g.nameHi && !/^[A-Za-z0-9\s/._-]+$/.test(g.nameHi)
                                      ? g.nameHi
                                      : g.name.toLowerCase().includes('main')
                                        ? 'मुख्य दुकान / गोदाम'
                                        : g.name
                                    : g.name}{' '}
                                  ({item?.godownStock[g.id] ?? 0})
                                </option>
                              ))}
                            </select>
                          )}
                          <div className="flex items-center gap-1">
                            {item?.isFixedAsset && (
                              <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-50 text-amber-900 border border-amber-300 rounded">
                                {tr(lang, 'FIXED ASSET', 'स्थायी संपत्ति')}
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
                              {row.isReturn
                                ? tr(lang, 'Return (-)', 'वापसी (-)')
                                : tr(lang, 'Sale (+)', 'बिक्री (+)')}
                            </button>
                          </div>
                        </div>
                        {item?.trackSerials && (
                          <input
                            type="text"
                            aria-label={tr(lang, `Row ${idx + 1} IMEI or Serial Numbers`, `पंक्ति ${idx + 1} सीरियल नंबर`)}
                            value={(row.serialNumbers ?? []).join(', ')}
                            onChange={(e) =>
                              updateRow(row.lineId, {
                                serialNumbers: e.target.value
                                  .split(/[,\n]+/)
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder={tr(lang, 'IMEI / Serial Nos (comma-separated)...', 'सीरियल / आईएमईआई नंबर (कॉमा से अलग)...')}
                            className="w-full h-[24px] px-1.5 text-[10.5px] font-mono bg-amber-50/50 border border-amber-300 rounded text-slate-800 placeholder:text-slate-400"
                          />
                        )}
                        {negWarn && (
                          <div className="text-[10.5px] font-semibold text-[#B91C1C]">
                            {tr(lang, `Negative stock (Avail: ${avail})`, `स्टॉक कम है (उपलब्ध: ${avail})`)}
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
                                aria-label={tr(lang, `Row ${idx + 1} Packets`, `पंक्ति ${idx + 1} पैकेट`)}
                                value={row.packetCount}
                                onChange={(e) =>
                                  updateRow(row.lineId, { packetCount: Number(e.target.value) || 0 })
                                }
                                placeholder={tr(lang, 'Pkt', 'पैकेट')}
                                className="h-[34px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
                              />
                              <input
                                type="number"
                                step="0.1"
                                aria-label={tr(lang, `Row ${idx + 1} Weight Kg`, `पंक्ति ${idx + 1} वज़न किग्रा`)}
                                value={row.weightKg}
                                onChange={(e) =>
                                  updateRow(row.lineId, { weightKg: Number(e.target.value) || 0 })
                                }
                                placeholder={tr(lang, 'Kg', 'किग्रा')}
                                className="h-[34px] px-1.5 text-xs font-mono text-right border border-[#CBD5E1] rounded"
                              />
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-500 px-0.5">
                              {row.packetCount} {tr(lang, 'pkt', 'पैकेट')} · {row.weightKg}{' '}
                              {tr(lang, 'kg', 'किग्रा')} ={' '}
                              <strong className="text-slate-800">
                                {computed?.netQty ?? 0} {tr(lang, 'QTL', 'क्विंटल')}
                              </strong>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <input
                              type="text"
                              aria-label={tr(lang, `Row ${idx + 1} Quantity or Talpati Expression`, `पंक्ति ${idx + 1} मात्रा या तलपट्टी`)}
                              value={row.qtyInput}
                              onChange={(e) => updateRow(row.lineId, { qtyInput: e.target.value })}
                              placeholder={tr(lang, '49.5+48.5+50.0 or 5*48.5', '49.5+48.5+50.0 या 5*48.5')}
                              className={`w-full h-[34px] px-1.5 text-xs font-mono tabular-nums border rounded ${
                                parsedExpr.isValid ? 'border-[#CBD5E1]' : 'border-[#B91C1C] bg-red-50'
                              }`}
                            />
                            <div className="text-[10.5px] font-mono text-slate-600 px-0.5">
                              {parsedExpr.isValid
                                ? parsedExpr.isExpression
                                  ? `${parsedExpr.pieces} ${tr(lang, 'pcs', 'नग')} · ${tr(lang, 'Net', 'कुल')} ${parsedExpr.totalQty} ${translateUnit(lang, computed?.unitLabel)}`
                                  : `${tr(lang, 'Net', 'कुल')} ${computed?.netQty ?? 0} ${translateUnit(lang, computed?.unitLabel)}`
                                : tr(lang, parsedExpr.error ?? 'Invalid', 'अमान्य मात्रा')}
                            </div>
                            <input
                              type="text"
                              aria-label={tr(lang, `Row ${idx + 1} Marka or Remark`, `पंक्ति ${idx + 1} मार्का या टिप्पणी`)}
                              value={row.marka ?? ''}
                              onChange={(e) => updateRow(row.lineId, { marka: e.target.value })}
                              placeholder={
                                buildTalpatiMarka(row.qtyInput) ||
                                tr(lang, 'Marka / Remark (auto-saves Talpati)', 'मार्का / टिप्पणी (तलपट्टी स्वतः सहेजेगा)')
                              }
                              className="w-full h-[24px] px-1.5 text-[10.5px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-700 placeholder:text-slate-400"
                            />
                          </div>
                        )}
                      </td>

                      <td className="p-1 border-r border-[#CBD5E1] align-top">
                        <select
                          aria-label={tr(lang, `Row ${idx + 1} Unit`, `पंक्ति ${idx + 1} इकाई`)}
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
                          <option value="primary">{translateUnit(lang, item?.primaryUnit)}</option>
                          <option value="secondary">{translateUnit(lang, item?.secondaryUnit)}</option>
                          <option value="quintal">{tr(lang, 'QTL', 'क्विंटल')}</option>
                        </select>
                      </td>

                      <td className="p-1 border-r border-[#CBD5E1] align-top">
                        <input
                          type="number"
                          step="0.01"
                          aria-label={tr(lang, `Row ${idx + 1} Rate`, `पंक्ति ${idx + 1} दर`)}
                          value={row.rate}
                          onChange={(e) => updateRow(row.lineId, { rate: Number(e.target.value) || 0 })}
                          className="w-full h-[34px] px-1.5 text-xs font-mono tabular-nums text-right border border-[#CBD5E1] rounded"
                        />
                      </td>

                      <td className="p-1 border-r border-[#CBD5E1] align-top">
                        <input
                          type="text"
                          aria-label={tr(lang, `Row ${idx + 1} Cascading Discount`, `पंक्ति ${idx + 1} क्रमिक छूट`)}
                          value={canGiveDiscount ? row.discountExpr : '0'}
                          disabled={!canGiveDiscount}
                          title={
                            canGiveDiscount
                              ? tr(lang, 'Cascading discount e.g. 5+3+1', 'क्रमिक छूट उदा. 5+3+1')
                              : tr(lang, 'Discount locked by Shop Owner', 'दुकान मालिक द्वारा छूट लॉक है')
                          }
                          onChange={(e) => {
                            if (!canGiveDiscount) return;
                            updateRow(row.lineId, { discountExpr: e.target.value });
                          }}
                          placeholder={canGiveDiscount ? '5+3+1' : tr(lang, 'Locked', 'लॉक')}
                          className="w-full h-[34px] px-1.5 text-xs font-mono border border-[#CBD5E1] rounded disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </td>

                      <td className="p-1 border-r border-[#CBD5E1] align-top space-y-0.5">
                        <select
                          aria-label={tr(lang, `Row ${idx + 1} Tax Mode`, `पंक्ति ${idx + 1} कर प्रकार`)}
                          value={row.taxMode}
                          onChange={(e) => updateRow(row.lineId, { taxMode: e.target.value as TaxMode })}
                          className="w-full h-[34px] px-1 text-[11px] bg-white border border-[#CBD5E1] rounded"
                        >
                          <option value="exclusive">
                            {computed?.gstPercent ?? 0}% {tr(lang, 'Excl', 'अतिरिक्त')}
                          </option>
                          <option value="inclusive">
                            {computed?.gstPercent ?? 0}% {tr(lang, 'Incl', 'सहित')}
                          </option>
                        </select>
                        {isFwRow && (
                          <select
                            aria-label={tr(lang, `Row ${idx + 1} GST Override`, `पंक्ति ${idx + 1} जीएसटी चयन`)}
                            value={row.overrideGstPercent === undefined ? 'auto' : String(row.overrideGstPercent)}
                            onChange={(e) =>
                              updateRow(row.lineId, {
                                overrideGstPercent:
                                  e.target.value === 'auto' ? undefined : Number(e.target.value),
                              })
                            }
                            className="w-full h-[22px] px-1 text-[10px] font-mono bg-sky-50 border border-sky-200 rounded text-sky-900"
                          >
                            <option value="auto">
                              {tr(lang, 'Auto', 'स्वतः')} ({computed?.gstPercent ?? 5}%)
                            </option>
                            <option value="0">0%</option>
                            <option value="5">5%</option>
                            <option value="12">12%</option>
                            <option value="18">18%</option>
                            <option value="28">28%</option>
                          </select>
                        )}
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
                          aria-label={tr(lang, `Remove line ${idx + 1}`, `पंक्ति ${idx + 1} हटाएँ`)}
                          className="p-1 text-slate-400 hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>

                    {/* Additive Inline Footwear Bar: Size Selector & Exchange (Sales) OR Carton/Set-Run Size Entry (Purchase) */}
                    {isFwRow && item && (
                      <tr className="bg-sky-50/60 border-b border-sky-200">
                        <td colSpan={10} className="px-3 py-1.5">
                          {isPurchaseDoc ? (
                            <div className="space-y-1.5 text-[11px]">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-slate-900">
                                    {t(lang, 'fwCartonPetti')} / {t(lang, 'fwSize')}
                                  </span>
                                  {item.articleNo && (
                                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-white border border-sky-300 text-sky-950 font-bold">
                                      {item.articleNo}
                                    </span>
                                  )}
                                  <label className="inline-flex items-center gap-1 text-slate-700">
                                    <span>{t(lang, 'fwCartonPetti')}:</span>
                                    <input
                                      aria-label={tr(lang, `Row ${idx + 1} Cartons`, `पंक्ति ${idx + 1} पेटी`)}
                                      type="number"
                                      min="1"
                                      value={row.cartonCount ?? 1}
                                      onChange={(e) =>
                                        handleApplyCartonRatio(
                                          row.lineId,
                                          Number(e.target.value) || 1,
                                          row.sizeRatioExpr || ''
                                        )
                                      }
                                      className="w-14 h-[26px] px-1.5 font-mono text-right bg-white border border-[#CBD5E1] rounded"
                                    />
                                  </label>
                                  <label className="inline-flex items-center gap-1 text-slate-700">
                                    <span>{tr(lang, 'Ratio:', 'अनुपात:')}</span>
                                    <input
                                      aria-label={tr(lang, `Row ${idx + 1} Size Ratio`, `पंक्ति ${idx + 1} साइज अनुपात`)}
                                      type="text"
                                      value={row.sizeRatioExpr ?? ''}
                                      onChange={(e) =>
                                        handleApplyCartonRatio(
                                          row.lineId,
                                          row.cartonCount ?? 1,
                                          e.target.value
                                        )
                                      }
                                      placeholder="6:2, 7:3, 8:4, 9:2, 10:1"
                                      className="w-52 h-[26px] px-1.5 font-mono bg-white border border-[#CBD5E1] rounded"
                                    />
                                  </label>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {FOOTWEAR_SIZE_PRESETS.map((preset) => (
                                      <button
                                        key={preset.id}
                                        type="button"
                                        onClick={() =>
                                          handleApplyCartonRatio(
                                            row.lineId,
                                            row.cartonCount ?? 1,
                                            preset.defaultRatio
                                          )
                                        }
                                        className="h-[24px] px-2 rounded border border-sky-300 bg-white hover:bg-sky-100 text-[10px] font-semibold text-slate-800"
                                      >
                                        {lang === 'hi' ? preset.labelHi : preset.labelEn}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <span className="font-mono font-bold text-[#047857]">
                                  {tr(lang, 'Total:', 'कुल:')} {computed?.netQty ?? 0} {t(lang, 'fwPairs')}
                                </span>
                              </div>

                              {/* Direct per-size pair entry */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10.5px] text-slate-600">
                                  {tr(lang, 'Or direct pairs/size:', 'या सीधे साइज-वार जोड़ी:')}
                                </span>
                                {displaySizes.map((sz) => (
                                  <label
                                    key={sz}
                                    className="inline-flex items-center gap-1 bg-white border border-sky-200 rounded px-1.5 py-0.5 text-[10.5px]"
                                  >
                                    <span className="font-bold text-slate-700">{sz}:</span>
                                    <input
                                      aria-label={`${tr(lang, 'Row', 'पंक्ति')} ${idx + 1} ${t(lang, 'fwSize')} ${sz}`}
                                      type="number"
                                      min="0"
                                      value={row.sizeBreakdown?.[sz] ?? ''}
                                      onChange={(e) =>
                                        handleApplyDirectPurchaseSize(
                                          row.lineId,
                                          sz,
                                          Number(e.target.value) || 0
                                        )
                                      }
                                      className="w-11 h-[22px] px-1 font-mono text-center border border-slate-200 rounded"
                                    />
                                  </label>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-800 mr-0.5">
                                  {t(lang, 'fwSize')}:
                                </span>
                                {displaySizes.map((sz) => {
                                  const stockCount = item.sizeStock?.[sz] ?? 0;
                                  const isSelected = row.footwearSize === sz;
                                  const isOut = stockCount <= 0;
                                  return (
                                    <button
                                      key={sz}
                                      type="button"
                                      onClick={() =>
                                        updateRow(row.lineId, {
                                          footwearSize: sz,
                                          unitUsed: 'secondary',
                                          marka: `${t(lang, 'fwSize')} ${sz}`,
                                        })
                                      }
                                      className={`h-[26px] px-2 rounded font-mono text-[11px] font-bold border transition-colors ${
                                        isSelected
                                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                          : isOut
                                            ? 'bg-red-50 text-[#B91C1C] border-red-200 hover:bg-red-100'
                                            : 'bg-white text-slate-800 border-sky-300 hover:bg-sky-100'
                                      }`}
                                    >
                                      {sz}{' '}
                                      <span className={isSelected ? 'text-amber-300' : isOut ? 'text-[#B91C1C]' : 'text-[#047857]'}>
                                        [{isOut ? `0 ${t(lang, 'fwOut')}` : stockCount}]
                                      </span>
                                    </button>
                                  );
                                })}
                                {(item.brand || item.color || item.footwearGroup) && (
                                  <span className="text-[10.5px] text-slate-600 ml-1">
                                    {[
                                      item.brand,
                                      item.color,
                                      item.footwearGroup
                                        ? translateFootwearGroup(lang, item.footwearGroup)
                                        : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {exchangeRowId === row.lineId ? (
                                  <div className="inline-flex flex-wrap items-center gap-1.5 bg-white border border-amber-400 rounded px-2 py-0.5">
                                    <span className="font-semibold text-amber-950">
                                      {tr(lang, 'Return:', 'वापसी:')}
                                    </span>
                                    <select
                                      aria-label={tr(lang, 'Returned Size', 'वापस साइज')}
                                      value={exchangeReturnSize}
                                      onChange={(e) => setExchangeReturnSize(e.target.value)}
                                      className="h-[24px] px-1 font-mono border border-[#CBD5E1] rounded bg-white"
                                    >
                                      {displaySizes.map((sz) => (
                                        <option key={sz} value={sz}>
                                          {t(lang, 'fwSize')} {sz}
                                        </option>
                                      ))}
                                    </select>
                                    <span className="font-semibold text-[#047857]">
                                      → {tr(lang, 'New:', 'नया:')}
                                    </span>
                                    <select
                                      aria-label={tr(lang, 'Replacement Size', 'नया साइज')}
                                      value={exchangeNewSize}
                                      onChange={(e) => setExchangeNewSize(e.target.value)}
                                      className="h-[24px] px-1 font-mono border border-[#CBD5E1] rounded bg-white"
                                    >
                                      {displaySizes.map((sz) => (
                                        <option key={sz} value={sz}>
                                          {t(lang, 'fwSize')} {sz} ({item.sizeStock?.[sz] ?? 0})
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => handleConfirmSizeExchange(row, item)}
                                      className="h-[24px] px-2 bg-[#047857] text-white font-semibold rounded"
                                    >
                                      {tr(lang, 'Apply Swap', 'लागू करें')}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setExchangeRowId(null)}
                                      className="h-[24px] px-1.5 border border-slate-300 rounded text-slate-600"
                                    >
                                      {tr(lang, 'Cancel', 'रद्द')}
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenSizeExchange(row, item)}
                                    className="h-[26px] inline-flex items-center gap-1 px-2 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 rounded font-semibold"
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                    {t(lang, 'fwSizeExchange')}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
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
              {tr(lang, 'Add Row', 'पंक्ति जोड़ें')}
            </button>
            <button
              type="button"
              onClick={() => setQuickItemRowId('__append__')}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold text-[#047857] bg-[#ECFDF5] border border-emerald-300 rounded hover:bg-emerald-100"
            >
              <PackagePlus className="w-3.5 h-3.5" />
              {tr(lang, '+ New Item', '+ नया माल')}
            </button>
            <button
              type="button"
              onClick={() => setShowScanModal(true)}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-100"
            >
              <Paperclip className="w-3.5 h-3.5" />
              {tr(lang, 'Scan / Attach', 'स्कैन / संलग्न')} ({attachments.length})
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
              {tr(lang, 'E-Way Bill JSON', 'ई-वे बिल फ़ाइल')}
              {totals.grandTotal >= 50000 ? tr(lang, ' (Required ≥₹50k)', ' (₹50 हजार+ अनिवार्य)') : ''}
            </button>
            {totalTransportWeightKg > 0 && (
              <span
                data-testid="transport-weight-summary"
                className="h-[30px] inline-flex items-center gap-1 px-2.5 text-xs font-mono font-semibold text-slate-800 bg-white border border-[#CBD5E1] rounded"
              >
                <Scale className="w-3.5 h-3.5 text-slate-500" />
                {tr(lang, 'Weight:', 'वज़न:')} {totalTransportWeightKg.toFixed(2)}{' '}
                {tr(lang, 'kg', 'किग्रा')}
                {totalTransportWeightKg >= 100
                  ? ` (${(totalTransportWeightKg / 100).toFixed(2)} ${tr(lang, 'QTL', 'क्विंटल')})`
                  : ''}
              </span>
            )}
          </div>

          <input
            type="text"
            aria-label={tr(lang, 'Bill Notes', 'बिल टिप्पणी')}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={tr(lang, 'Lorry No. / Transport / Dispatch remark...', 'लॉरी नं. / ट्रांसपोर्ट / बिल्टी विवरण...')}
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
                {tr(lang, 'Focused Item Intelligence', 'चयनित माल विवरण')} ·{' '}
                {focusedItem ? (lang === 'hi' ? focusedItem.nameHi || focusedItem.name : focusedItem.name) : '—'}
              </span>
              <span className="text-xs font-mono font-bold tabular-nums text-[#047857]">
                {tr(lang, 'Available Stock:', 'उपलब्ध स्टॉक:')} {focusedItemTotalStock}{' '}
                {translateUnit(lang, focusedItem?.secondaryUnit)}
              </span>
            </div>

            <div className="text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-slate-500 mb-1">
                <span>
                  {tr(lang, 'Last 3 Deals', 'पिछले 3 सौदे')} (
                  {selectedParty
                    ? lang === 'hi'
                      ? selectedParty.nameHi || selectedParty.name
                      : selectedParty.name
                    : tr(lang, 'Select Party', 'पार्टी चुनें')}
                  )
                  {lastPurchaseDeal ? (
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10.5px] text-slate-800">
                      {tr(lang, 'Last Purchase:', 'अंतिम खरीद:')} {formatINR(lastPurchaseDeal.rate)} (
                      {formatDisplayDate(lastPurchaseDeal.date)})
                    </span>
                  ) : focusedItem && focusedItem.costPrice > 0 ? (
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10.5px] text-slate-700">
                      {tr(lang, 'Cost:', 'लागत:')} {formatINR(focusedItem.costPrice)}
                    </span>
                  ) : null}
                </span>
                {focusedItem && (
                  <span className="font-mono text-[10.5px] text-slate-600">
                    {tr(lang, 'W', 'थोक')}:{formatINR(focusedItem.wholesaleRate, false)} ·{' '}
                    {tr(lang, 'SW', 'अर्ध')}:
                    {formatINR(focusedItem.semiWholesaleRate ?? focusedItem.wholesaleRate, false)} ·{' '}
                    {tr(lang, 'R', 'खुदरा')}:{formatINR(focusedItem.retailRate, false)} ·{' '}
                    {tr(lang, 'MRP', 'एमआरपी')}:{formatINR(focusedItem.mrp, false)}
                  </span>
                )}
              </div>
              {recentRates.length === 0 ? (
                <div className="text-slate-400">
                  {tr(
                    lang,
                    'No prior deals for this item yet. Special party rates & 4-tier rates auto-fill above.',
                    'इस आइटम का कोई पिछला सौदा नहीं है। पार्टी के विशेष भाव व 4-स्तरीय भाव ऊपर स्वतः भरते हैं।'
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded">
                  {recentRates.slice(0, 3).map((r, i) => (
                    <button
                      key={`${r.invoiceNo}-${i}`}
                      type="button"
                      title={tr(lang, 'Click to apply this deal rate & discount to active row', 'सक्रिय पंक्ति में यह दर व छूट लागू करें')}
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
                          <strong className="ml-1 text-[#047857]">
                            ({tr(lang, 'Same Party', 'यही पार्टी')})
                          </strong>
                        ) : null}
                      </span>
                      <span className="text-slate-600 shrink-0">
                        {tr(lang, 'Qty', 'मात्रा')} {r.qty} {translateUnit(lang, r.unitLabel)}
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
                    {tr(lang, 'Last 5 Purchase Rates (Click to apply)', 'पिछली 5 खरीद दरें (लागू करने हेतु दबाएँ)')}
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
                        title={`${pr.partyName} · ${pr.invoiceNo} · ${tr(lang, 'Qty', 'मात्रा')} ${pr.qty} ${translateUnit(lang, pr.unitLabel)}`}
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
                {tr(lang, 'Cash Given by Customer', 'ग्राहक से प्राप्त नकद')}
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
                placeholder={tr(lang, 'e.g. 4000', 'उदा. 4000')}
                className="w-full h-[34px] px-2 text-xs font-mono tabular-nums text-right border border-[#CBD5E1] rounded"
              />
            </div>
            <div>
              <label htmlFor="amount-received" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {tr(lang, 'Settled Now ₹', 'अभी जमा ₹')}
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
              <span className="text-[11px] font-semibold text-[#047857]">
                {tr(lang, 'Change:', 'वापस छुट्टे:')}
              </span>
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
                {tr(lang, 'Freight ₹', 'भाड़ा ₹')}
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
                {tr(lang, 'Hamali ₹', 'हमाली ₹')}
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
                {tr(lang, 'Packing ₹', 'पैकिंग ₹')}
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
                {tr(lang, 'Mandi Tax ₹', 'मंडी शुल्क ₹')}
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
                {tr(lang, 'Brokerage ₹', 'दलाली ₹')}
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
              {tr(lang, 'Round-off', 'राउंड-ऑफ')}
            </label>
          </div>

          {/* Tax Breakup & Grand Total */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs font-mono">
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">{tr(lang, 'Taxable Value', 'कर योग्य मूल्य')}</span>
              <span className="tabular-nums">{formatINR(totals.subTotalTaxable)}</span>
            </div>
            {!isInterState ? (
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">{tr(lang, 'CGST + SGST', 'सीजीएसटी + एसजीएसटी')}</span>
                <span className="tabular-nums">
                  {formatINR(totals.totalCgst)} + {formatINR(totals.totalSgst)}
                </span>
              </div>
            ) : (
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">{tr(lang, 'IGST', 'आईजीएसटी')}</span>
                <span className="tabular-nums">{formatINR(totals.totalIgst)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">{tr(lang, 'Discount', 'छूट')}</span>
              <span className="tabular-nums text-[#047857]">-{formatINR(Math.abs(totals.totalDiscount))}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span className="font-sans">{tr(lang, 'Add/Less + Round-off', 'अतिरिक्त खर्च + राउंड-ऑफ')}</span>
              <span className="tabular-nums">
                {formatINR(totals.addLessTotal + totals.roundOffAmount)}
              </span>
            </div>
          </div>

          <div className="border-t border-[#CBD5E1] pt-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-slate-500">
                {tr(lang, 'GRAND TOTAL', 'कुल देय राशि')}
              </div>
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
                {tr(lang, 'Save Bill', 'बिल सहेजें')}
              </button>
              <div
                className="inline-flex border border-[#0F172A] rounded overflow-hidden"
                role="group"
                aria-label={tr(lang, 'Save and Print in 4 paper sizes', '4 कागज़ आकार में सहेजें व प्रिंट करें')}
              >
                {(
                  [
                    ['a4', tr(lang, 'A4', 'ए4')],
                    ['a5', tr(lang, 'A5', 'ए5')],
                    ['thermal', tr(lang, '80mm Thermal', '80 मिमी थर्मल')],
                    ['mini', tr(lang, '58mm Mini', '58 मिमी पर्ची')],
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
          <span className="font-bold text-slate-900">
            {tr(lang, 'Recent Bills, Purchases & Delivery Challans', 'हालिया बिक्री, खरीद व डिलीवरी चालान')}
          </span>
          <span className="text-slate-500">
            {tr(
              lang,
              'In-place Print · E-Way JSON · Convert Challan · Delete',
              'तुरंत प्रिंट · ई-वे बिल · चालान रूपांतरण · हटाएँ'
            )}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-[#CBD5E1] h-[30px] text-slate-600 font-semibold">
                <th className="px-3">{tr(lang, 'Vch No.', 'वाउचर क्र.')}</th>
                <th className="px-2">{tr(lang, 'Date', 'तिथि')}</th>
                <th className="px-2">{tr(lang, 'Type', 'प्रकार')}</th>
                <th className="px-2">{tr(lang, 'Party', 'पार्टी')}</th>
                <th className="px-2 text-right">{tr(lang, 'Taxable', 'कर योग्य')}</th>
                <th className="px-2 text-right">{tr(lang, 'GST', 'जीएसटी')}</th>
                <th className="px-2 text-right">{tr(lang, 'Grand Total', 'कुल योग')}</th>
                <th className="px-3 text-right">{tr(lang, 'Actions', 'कार्य')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {recentBills.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                    {tr(lang, 'No bills recorded yet.', 'अभी तक कोई बिल दर्ज नहीं है।')}
                  </td>
                </tr>
              ) : (
                recentBills.map((inv) => (
                  <tr key={inv.id} className="h-[34px] hover:bg-amber-50/30">
                    <td className="px-3 font-mono font-semibold text-slate-900">
                      <div>{inv.invoiceNo}</div>
                      {inv.actor_email && (
                        <div className="text-[10px] font-sans font-normal text-slate-400 truncate max-w-[140px]">
                          {inv.actor_role
                            ? translateRoleName(lang, inv.actor_role)
                            : tr(lang, 'STAFF', 'स्टाफ')}{' '}
                          · {inv.actor_email}
                        </div>
                      )}
                    </td>
                    <td className="px-2 font-mono text-slate-600">{formatDisplayDate(inv.date)}</td>
                    <td className="px-2 text-slate-700">{docTypeLabel(inv.type)}</td>
                    <td className="px-2 font-medium text-slate-900">
                      {lang === 'hi' ? inv.partyNameHi || inv.partyName : inv.partyName}
                    </td>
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
                          {tr(lang, 'Convert to GST Bill', 'जीएसटी बिल बनाएँ')}
                        </button>
                      )}
                      {inv.type === 'purchase' && (
                        <button
                          type="button"
                          onClick={() => loadSavedInvoice(inv, 'copy_to_sale')}
                          className="inline-flex items-center gap-0.5 text-[#047857] bg-[#ECFDF5] border border-emerald-300 px-1.5 py-0.5 rounded hover:bg-emerald-100 font-semibold text-[11px]"
                        >
                          <Copy className="w-3 h-3" />
                          {tr(lang, 'Copy → Sale', 'बिक्री में कॉपी')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => loadSavedInvoice(inv, 'clone')}
                        title={tr(lang, 'Duplicate / Clone Bill', 'बिल की प्रतिलिपि बनाएँ')}
                        className="inline-flex items-center gap-0.5 text-slate-600 hover:text-[#0F172A] text-[11px]"
                      >
                        <Copy className="w-3 h-3" />
                        {tr(lang, 'Clone', 'प्रतिलिपि')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEwayBillModal(inv)}
                        className="inline-flex items-center gap-0.5 text-slate-600 hover:text-slate-900"
                      >
                        <FileJson className="w-3 h-3" />
                        {tr(lang, 'EWB', 'ई-वे')}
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
                        {tr(lang, 'A4', 'ए4')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPrintFormat('thermal');
                          setPrintInvoice(inv);
                        }}
                        className="inline-flex items-center gap-0.5 text-slate-600 hover:text-[#0F172A] font-mono text-[11px]"
                      >
                        {tr(lang, '80mm', '80मिमी')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPrintFormat('mini');
                          setPrintInvoice(inv);
                        }}
                        className="inline-flex items-center gap-0.5 text-slate-600 hover:text-[#0F172A] font-mono text-[11px]"
                      >
                        {tr(lang, '58mm', '58मिमी')}
                      </button>
                      {(() => {
                        const p = activeParties.find((x) => x.id === inv.partyId);
                        const firmDisp = translateFirmName(lang, settings.firmName, settings.firmNameHi);
                        const pDisp = lang === 'hi' ? inv.partyNameHi || inv.partyName : inv.partyName;
                        const upi = settings.upiId
                          ? buildUpiPaymentUri({
                              upiId: settings.upiId,
                              payeeName: settings.upiPayeeName || firmDisp,
                              amount: inv.grandTotal,
                              note: `${tr(lang, 'Bill', 'बिल')} ${inv.invoiceNo}`,
                            })
                          : '';
                        const msg =
                          lang === 'hi'
                            ? `नमस्ते ${pDisp} जी,\n${docTypeLabel(inv.type)} #${inv.invoiceNo} (${formatDisplayDate(inv.date)})\nकुल देय राशि: ${formatINR(inv.grandTotal)}${upi ? `\nयूपीआई से भुगतान करें: ${upi}` : ''}\n— ${firmDisp}`
                            : `Namaste ${inv.partyName},\n${inv.type.toUpperCase()} #${inv.invoiceNo} (${formatDisplayDate(inv.date)})\nGrand Total: ${formatINR(inv.grandTotal)}${upi ? `\nPay via UPI: ${upi}` : ''}\n— ${settings.firmName}`;
                        return (
                          <a
                            href={buildWhatsAppShareUrl(p?.whatsapp || p?.phone || '', msg)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[#047857] hover:underline font-medium"
                          >
                            <MessageCircle className="w-3 h-3" />
                            {tr(lang, 'WA', 'व्हाट्सएप')}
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
                              setErrorMessage(
                                err instanceof Error
                                  ? err.message
                                  : tr(lang, 'Cannot delete.', 'हटाया नहीं जा सका।')
                              );
                            }
                          }}
                          aria-label={tr(lang, `Delete invoice ${inv.invoiceNo}`, `बिल ${inv.invoiceNo} हटाएँ`)}
                          className="inline-flex items-center text-slate-400 hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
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
                {tr(lang, 'E-Way Bill NIC JSON', 'ई-वे बिल फ़ाइल')} · {ewayModalTarget.invoiceNo}
              </h3>
              <button
                type="button"
                onClick={() => setEwayModalTarget(null)}
                aria-label={tr(lang, 'Close E-Way Bill dialog', 'ई-वे बिल विंडो बंद करें')}
                className="text-slate-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 flex justify-between font-mono text-[11px]">
                <span>
                  {tr(lang, 'Bill Value:', 'बिल राशि:')} {formatINR(ewayModalTarget.grandTotal)}
                </span>
                <span>
                  {tr(lang, 'Weight:', 'वज़न:')}{' '}
                  {(
                    ewayModalTarget.totalTransportWeightKg ??
                    computeTotalTransportWeightKg(ewayModalTarget.lines)
                  ).toFixed(2)}{' '}
                  {tr(lang, 'kg', 'किग्रा')}
                </span>
              </div>
              <div>
                <label htmlFor="ewb-transporter-name" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                  {tr(lang, 'Transporter Name', 'ट्रांसपोर्टर का नाम')}
                </label>
                <input
                  id="ewb-transporter-name"
                  value={transporterName}
                  onChange={(e) => setTransporterName(e.target.value)}
                  placeholder={tr(lang, 'e.g. Jaipur Golden Transport', 'उदा. जयपुर गोल्डन ट्रांसपोर्ट')}
                  className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="ewb-transporter-id" className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                    {tr(lang, 'Transporter ID (GSTIN)', 'ट्रांसपोर्टर जीएसटी नंबर')}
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
                    {tr(lang, 'Vehicle Number *', 'वाहन संख्या *')}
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
                  {tr(lang, 'Approximate Distance (km) *', 'अनुमानित दूरी (किमी) *')}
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
                  {tr(lang, 'Cancel', 'रद्द करें')}
                </button>
                <button
                  type="submit"
                  className="h-[34px] px-4 bg-[#0F172A] hover:bg-slate-800 text-white rounded font-semibold inline-flex items-center gap-1.5"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  {tr(lang, 'Download NIC E-Way JSON', 'ई-वे बिल फ़ाइल डाउनलोड करें')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {showScanModal && (
        <ScanAttachModal
          lang={lang}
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
            setSaveMessage(
              tr(
                lang,
                `Created party "${party.name}" without losing current bill.`,
                `नया खाता "${party.nameHi || party.name}" जोड़ा गया (वर्तमान बिल सुरक्षित है)।`
              )
            );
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
            setSaveMessage(
              tr(
                lang,
                `Created item "${item.name}" and added to bill.`,
                `नया माल "${item.nameHi || item.name}" बनाया गया और बिल में जोड़ा गया।`
              )
            );
          }}
        />
      )}
    </div>
  );
};
