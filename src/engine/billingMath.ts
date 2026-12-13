import type {
  InventoryItem,
  InvoiceAddLess,
  InvoiceLine,
  TaxMode,
  TaxSlab,
} from '../types/models';
import {
  calculateQuintalBillingQty,
  convertToBaseStockUnits,
  parseTalpatiExpression,
  round2,
} from './talpati';
import { buildTalpatiMarka } from './ezyParity';
import { FOOTWEAR_GST_SLABS } from './footwearEngine';

/**
 * Parses and applies cascading multi-tier discounts like "5+3+1" or "10 + 2.5".
 * Returns total discount amount and effective combined percentage.
 */
export function computeCascadingDiscount(
  grossAmount: number,
  discountExpr: string
): { discountAmount: number; effectivePercent: number; tiers: number[] } {
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    return { discountAmount: 0, effectivePercent: 0, tiers: [] };
  }
  const cleaned = (discountExpr ?? '').trim();
  if (!cleaned) {
    return { discountAmount: 0, effectivePercent: 0, tiers: [] };
  }

  const tiers = cleaned
    .split(/[+,/]/)
    .map((part) => Number(part.replace(/%/g, '').trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 100);

  if (tiers.length === 0) {
    return { discountAmount: 0, effectivePercent: 0, tiers: [] };
  }

  let running = grossAmount;
  for (const pct of tiers) {
    running = running * (1 - pct / 100);
  }
  const discountAmount = round2(grossAmount - running);
  const effectivePercent = round2((discountAmount / grossAmount) * 100);
  return { discountAmount, effectivePercent, tiers };
}

/**
 * Resolves GST percentage using optional slab rules (e.g. apparel/textiles <= ₹1000 = 5%, > ₹1000 = 12%).
 */
export function resolveSlabGstPercent(
  unitRate: number,
  defaultGstPercent: number,
  slabs?: TaxSlab[]
): number {
  if (!slabs || slabs.length === 0) return defaultGstPercent;
  for (const slab of slabs) {
    if (unitRate >= slab.minRate && unitRate <= slab.maxRate) {
      return slab.gstPercent;
    }
  }
  return defaultGstPercent;
}

export interface LineCalcInput {
  lineId: string;
  item: InventoryItem;
  godownId: string;
  batchNo?: string;
  serialNumbers?: string[];
  variantLabel?: string;
  footwearSize?: string;
  sizeBreakdown?: Record<string, number>;
  cartonCount?: number;
  sizeRatioExpr?: string;
  isReturn: boolean;
  qtyInput: string;
  marka?: string;
  unitUsed: 'primary' | 'secondary' | 'quintal';
  packetCount?: number;
  weightKg?: number;
  rate: number;
  taxMode: TaxMode;
  discountExpr: string;
  isInterState: boolean;
  overrideGstPercent?: number;
}

/**
 * Computes a complete InvoiceLine with Talpati, Multi-unit / Quintal,
 * cascading discounts, Tax-Inclusive / Tax-Exclusive, CGST/SGST vs IGST, Cess,
 * Service/Fixed-Asset flags, IMEI/Serial tracking, and Return/Exchange sign inversion in a single bill.
 */
export function calculateInvoiceLine(input: LineCalcInput): InvoiceLine {
  const { item, unitUsed, isReturn, taxMode, isInterState } = input;
  const parsed = parseTalpatiExpression(input.qtyInput);

  let netQty = parsed.isValid ? parsed.totalQty : 0;
  let piecesCount = parsed.isValid ? parsed.pieces : 0;
  let unitLabel = item.isServiceItem ? (item.primaryUnit || 'SRV') : item.primaryUnit;

  if (item.isServiceItem) {
    if (netQty <= 0 && (!input.qtyInput || input.qtyInput.trim() === '')) {
      netQty = 1;
      piecesCount = 1;
    }
  } else if (unitUsed === 'secondary') {
    unitLabel = item.secondaryUnit;
  } else if (unitUsed === 'quintal') {
    unitLabel = 'QTL';
    netQty = calculateQuintalBillingQty(input.weightKg ?? 0);
    piecesCount = input.packetCount ?? 0;
  }

  const effectiveSlabs =
    item.taxSlabs && item.taxSlabs.length > 0
      ? item.taxSlabs
      : item.footwearGstSlab
        ? FOOTWEAR_GST_SLABS
        : undefined;
  const gstPercent =
    input.overrideGstPercent !== undefined
      ? input.overrideGstPercent
      : resolveSlabGstPercent(input.rate, item.gstPercent, effectiveSlabs);
  const cessPercent = item.cessPercent ?? 0;
  const totalTaxRate = gstPercent + cessPercent;

  const sign = isReturn ? -1 : 1;
  const rawGross = round2(netQty * input.rate);
  const { discountAmount: absDiscount } = computeCascadingDiscount(rawGross, input.discountExpr);
  const afterDiscount = round2(rawGross - absDiscount);

  let absTaxable = 0;
  let absGst = 0;
  let absCess = 0;
  let absLineTotal = 0;

  if (taxMode === 'inclusive') {
    // Rate already includes GST + Cess
    const divisor = 1 + totalTaxRate / 100;
    absTaxable = divisor > 0 ? round2(afterDiscount / divisor) : afterDiscount;
    absGst = round2((absTaxable * gstPercent) / 100);
    absCess = round2((absTaxable * cessPercent) / 100);
    // Keep line total exact to afterDiscount
    absLineTotal = afterDiscount;
    // Absorb 0.01 rounding diff into taxable so taxable + gst + cess === lineTotal
    const diff = round2(absLineTotal - (absTaxable + absGst + absCess));
    absTaxable = round2(absTaxable + diff);
  } else {
    // Tax-Exclusive
    absTaxable = afterDiscount;
    absGst = round2((absTaxable * gstPercent) / 100);
    absCess = round2((absTaxable * cessPercent) / 100);
    absLineTotal = round2(absTaxable + absGst + absCess);
  }

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (isInterState) {
    igstAmount = round2(absGst * sign);
  } else {
    const half = round2(absGst / 2);
    cgstAmount = round2(half * sign);
    sgstAmount = round2((absGst - half) * sign);
  }

  const baseUnitDelta =
    item.isServiceItem || item.isFixedAsset
      ? 0
      : convertToBaseStockUnits(
          unitUsed,
          netQty,
          item.conversionFactor,
          input.weightKg
        ) * sign;

  const cleanedSerials = (input.serialNumbers ?? [])
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    lineId: input.lineId,
    itemId: item.id,
    itemName: item.name,
    itemNameHi: item.nameHi,
    hsnCode: item.hsnCode,
    godownId: input.godownId,
    batchNo: input.batchNo,
    serialNumbers: cleanedSerials.length > 0 ? cleanedSerials : undefined,
    variantLabel: input.variantLabel,
    footwearSize: input.footwearSize,
    sizeBreakdown: input.sizeBreakdown,
    cartonCount: input.cartonCount,
    sizeRatioExpr: input.sizeRatioExpr,
    isServiceItem: Boolean(item.isServiceItem),
    isFixedAsset: Boolean(item.isFixedAsset),
    isReturn,
    qtyInput: input.qtyInput,
    marka: buildTalpatiMarka(input.qtyInput, input.marka),
    piecesCount,
    unitUsed,
    unitLabel,
    packetCount: input.packetCount,
    weightKg: input.weightKg,
    netQty,
    baseUnitDelta,
    rate: input.rate,
    taxMode,
    discountExpr: input.discountExpr,
    gstPercent,
    cessPercent,
    grossAmount: round2(rawGross * sign),
    discountAmount: round2(absDiscount * sign),
    taxableValue: round2(absTaxable * sign),
    cgstAmount,
    sgstAmount,
    igstAmount,
    cessAmount: round2(absCess * sign),
    lineTotal: round2(absLineTotal * sign),
  };
}

export interface InvoiceTotals {
  subTotalTaxable: number;
  totalDiscount: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalCess: number;
  addLessTotal: number;
  roundOffAmount: number;
  grandTotal: number;
}

export function calculateInvoiceTotals(
  lines: InvoiceLine[],
  addLess: InvoiceAddLess
): InvoiceTotals {
  let subTotalTaxable = 0;
  let totalDiscount = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalCess = 0;
  let linesSum = 0;

  for (const line of lines) {
    subTotalTaxable += line.taxableValue;
    totalDiscount += line.discountAmount;
    totalCgst += line.cgstAmount;
    totalSgst += line.sgstAmount;
    totalIgst += line.igstAmount;
    totalCess += line.cessAmount;
    linesSum += line.lineTotal;
  }

  const addLessTotal = round2(
    (addLess.freight || 0) +
      (addLess.hamali || 0) +
      (addLess.packing || 0) +
      (addLess.mandiTax || 0) +
      (addLess.brokerage || 0)
  );
  const rawGrand = round2(linesSum + addLessTotal);
  const roundedGrand = addLess.autoRoundOff ? Math.round(rawGrand) : rawGrand;
  const roundOffAmount = addLess.autoRoundOff ? round2(roundedGrand - rawGrand) : 0;

  return {
    subTotalTaxable: round2(subTotalTaxable),
    totalDiscount: round2(totalDiscount),
    totalCgst: round2(totalCgst),
    totalSgst: round2(totalSgst),
    totalIgst: round2(totalIgst),
    totalCess: round2(totalCess),
    addLessTotal,
    roundOffAmount,
    grandTotal: round2(roundedGrand),
  };
}

/**
 * Computes Total Transport Weight (in Kg) across invoice lines for transport slips & Mandi bills.
 */
export function computeTotalTransportWeightKg(lines: InvoiceLine[]): number {
  let totalKg = 0;
  for (const line of lines) {
    if (line.isServiceItem) continue;
    const sign = line.isReturn ? -1 : 1;
    if (line.weightKg && line.weightKg > 0) {
      totalKg += line.weightKg * sign;
      continue;
    }
    const unit = (line.unitLabel || '').trim().toUpperCase();
    if (unit === 'KG' || unit === 'KGS' || unit === 'KILO') {
      totalKg += line.netQty * sign;
    } else if (unit === 'QTL' || unit === 'QUINTAL') {
      totalKg += line.netQty * 100 * sign;
    } else if (unit === 'G' || unit === 'GM' || unit === 'GMS' || unit === 'GRAM') {
      totalKg += (line.netQty / 1000) * sign;
    } else if (unit === 'TON' || unit === 'MT' || unit === 'TONNE') {
      totalKg += line.netQty * 1000 * sign;
    }
  }
  return round2(Math.max(0, totalKg));
}

/**
 * Cash Return Calculator: Given bill total and cash tendered by customer,
 * returns exact change to return (or remaining shortage if negative).
 */
export function calculateCashReturn(grandTotal: number, cashTendered: number): {
  changeToReturn: number;
  shortage: number;
} {
  if (!Number.isFinite(cashTendered) || cashTendered <= 0) {
    return { changeToReturn: 0, shortage: Math.max(0, round2(grandTotal)) };
  }
  const diff = round2(cashTendered - grandTotal);
  if (diff >= 0) {
    return { changeToReturn: diff, shortage: 0 };
  }
  return { changeToReturn: 0, shortage: Math.abs(diff) };
}
