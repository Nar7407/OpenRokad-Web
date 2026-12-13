import type { FootwearGroup, InventoryItem, Language, TaxSlab } from '../types/models';

export const FOOTWEAR_ALL_SIZES = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
  '13',
] as const;

export interface FootwearSizePreset {
  id: '6x10' | '4x8' | '1x5' | '7x11';
  labelEn: string;
  labelHi: string;
  group: FootwearGroup;
  sizes: string[];
  defaultRatio: string;
}

export const FOOTWEAR_SIZE_PRESETS: FootwearSizePreset[] = [
  {
    id: '6x10',
    labelEn: 'Gents 6×10',
    labelHi: 'जेंट्स 6×10',
    group: 'Gents',
    sizes: ['6', '7', '8', '9', '10'],
    defaultRatio: '6:2, 7:3, 8:4, 9:2, 10:1',
  },
  {
    id: '7x11',
    labelEn: 'Gents 7×11',
    labelHi: 'जेंट्स 7×11',
    group: 'Gents',
    sizes: ['7', '8', '9', '10', '11'],
    defaultRatio: '7:2, 8:3, 9:4, 10:2, 11:1',
  },
  {
    id: '4x8',
    labelEn: 'Ladies 4×8',
    labelHi: 'लेडीज 4×8',
    group: 'Ladies',
    sizes: ['4', '5', '6', '7', '8'],
    defaultRatio: '4:2, 5:3, 6:4, 7:2, 8:1',
  },
  {
    id: '1x5',
    labelEn: 'Kids 1×5',
    labelHi: 'किड्स 1×5',
    group: 'Kids',
    sizes: ['1', '2', '3', '4', '5'],
    defaultRatio: '1:2, 2:3, 3:3, 4:2, 5:2',
  },
];

/**
 * Standard Indian Footwear GST Slab Rule:
 * - Net Rate <= ₹1,000 per pair -> 5% GST
 * - Net Rate >  ₹1,000 per pair -> 18% GST
 */
export const FOOTWEAR_GST_SLABS: TaxSlab[] = [
  { minRate: 0, maxRate: 1000, gstPercent: 5 },
  { minRate: 1000.01, maxRate: 99_999_999, gstPercent: 18 },
];

export function isFootwearItem(item?: InventoryItem | null): boolean {
  if (!item) return false;
  return Boolean(
    (item.sizeStock && Object.keys(item.sizeStock).length > 0) ||
      (item.articleNo && item.articleNo.trim().length > 0) ||
      (item.brand && item.brand.trim().length > 0) ||
      item.footwearGstSlab
  );
}

export function sumSizeStock(sizeStock?: Record<string, number>): number {
  if (!sizeStock) return 0;
  let total = 0;
  for (const qty of Object.values(sizeStock)) {
    total += Number(qty) || 0;
  }
  return Math.round(total * 1000) / 1000;
}

export function getSortedSizesForItem(item?: InventoryItem | null): string[] {
  if (!item?.sizeStock) return [];
  const keys = Object.keys(item.sizeStock);
  return keys.sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.localeCompare(b);
  });
}

/**
 * Parses a carton / set-run size ratio expression like "6:2, 7:3, 8:4, 9:2, 10:1"
 * and multiplies by `cartons` (default 1) to produce total pairs per size.
 */
export function parseSizeRatioExpression(
  expr: string,
  cartons = 1
): {
  perCarton: Record<string, number>;
  totalBySize: Record<string, number>;
  pairsPerCarton: number;
  totalPairs: number;
  isValid: boolean;
} {
  const perCarton: Record<string, number> = {};
  const totalBySize: Record<string, number> = {};
  const clean = (expr || '').trim();
  const safeCartons = Math.max(1, Number(cartons) || 1);

  if (!clean) {
    return { perCarton, totalBySize, pairsPerCarton: 0, totalPairs: 0, isValid: false };
  }

  const tokens = clean.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  let pairsPerCarton = 0;
  for (const tok of tokens) {
    const match = tok.match(/^([0-9]{1,2}|[A-Za-z0-9]+)\s*[:=x×-]\s*([0-9]+(?:\.[0-9]+)?)$/);
    if (!match) continue;
    const size = match[1].trim();
    const qty = Number(match[2]);
    if (!Number.isFinite(qty) || qty < 0) continue;
    perCarton[size] = (perCarton[size] ?? 0) + qty;
    pairsPerCarton += qty;
  }

  let totalPairs = 0;
  for (const [size, qty] of Object.entries(perCarton)) {
    const totalForSize = Math.round(qty * safeCartons * 1000) / 1000;
    totalBySize[size] = totalForSize;
    totalPairs += totalForSize;
  }

  return {
    perCarton,
    totalBySize,
    pairsPerCarton: Math.round(pairsPerCarton * 1000) / 1000,
    totalPairs: Math.round(totalPairs * 1000) / 1000,
    isValid: Object.keys(perCarton).length > 0 && pairsPerCarton > 0,
  };
}

export function applySizeStockChanges(
  current: Record<string, number> | undefined,
  deltaBySize: Record<string, number>
): Record<string, number> {
  const next: Record<string, number> = { ...(current ?? {}) };
  for (const [size, delta] of Object.entries(deltaBySize)) {
    if (!size) continue;
    const prev = Number(next[size]) || 0;
    next[size] = Math.round((prev + delta) * 1000) / 1000;
  }
  return next;
}

export function formatSizeBreakdownSummary(sizeBreakdown?: Record<string, number>): string {
  if (!sizeBreakdown) return '';
  return Object.entries(sizeBreakdown)
    .filter(([, q]) => Number(q) !== 0)
    .sort(([a], [b]) => (Number(a) || 0) - (Number(b) || 0))
    .map(([sz, q]) => `${sz}:${q}`)
    .join(', ');
}

/**
 * Encodes shoe-box barcode as `articleNo-size` (e.g. "VKC-118-8") when articleNo & size are available,
 * falling back to item barcode or generated SKU.
 */
export function buildShoeBoxBarcode(
  item: Pick<InventoryItem, 'id' | 'articleNo' | 'barcode'>,
  size?: string
): string {
  const cleanArticle = (item.articleNo || '').trim().toUpperCase();
  const cleanSize = (size || '').trim();
  if (cleanArticle && cleanSize) {
    return `${cleanArticle}-${cleanSize}`;
  }
  if (cleanArticle) return cleanArticle;
  if (item.barcode && item.barcode.trim()) {
    return cleanSize ? `${item.barcode.trim()}-${cleanSize}` : item.barcode.trim();
  }
  const fallback = `890${item.id.replace(/[^0-9]/g, '').padEnd(8, '0').slice(0, 8)}`;
  return cleanSize ? `${fallback}-${cleanSize}` : fallback;
}

/**
 * Resolves a scanned or typed code in Sales Billing against Footwear Article No.,
 * Shoe-Box `articleNo-size` barcode (e.g. "VKC-118-8"), standard barcode, brand, or HSN.
 */
export function matchFootwearScanCode(
  rawCode: string,
  items: InventoryItem[]
): { item: InventoryItem; matchedSize?: string } | null {
  const q = (rawCode || '').trim().toLowerCase();
  if (!q) return null;

  // 1. Exact shoe-box code match: `<articleNo>-<size>` (e.g. VKC-118-8)
  for (const it of items) {
    if (it.is_deleted) continue;
    const art = (it.articleNo || '').trim().toLowerCase();
    if (art && q.startsWith(`${art}-`)) {
      const sizePart = q.slice(art.length + 1).trim();
      if (sizePart) {
        return { item: it, matchedSize: sizePart };
      }
    }
    const bc = (it.barcode || '').trim().toLowerCase();
    if (bc && q.startsWith(`${bc}-`)) {
      const sizePart = q.slice(bc.length + 1).trim();
      if (sizePart) {
        return { item: it, matchedSize: sizePart };
      }
    }
  }

  // 2. Exact barcode, articleNo, or HSN match
  const exact = items.find(
    (it) =>
      !it.is_deleted &&
      ((it.barcode || '').trim().toLowerCase() === q ||
        (it.articleNo || '').trim().toLowerCase() === q ||
        (it.hsnCode || '').trim().toLowerCase() === q)
  );
  if (exact) return { item: exact };

  // 3. Substring match on articleNo, brand, name, or nameHi
  const partial = items.find(
    (it) =>
      !it.is_deleted &&
      ((it.articleNo || '').toLowerCase().includes(q) ||
        (it.brand || '').toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        (it.nameHi || '').toLowerCase().includes(q))
  );
  return partial ? { item: partial } : null;
}

export function translateFootwearGroup(lang: Language, group?: FootwearGroup): string {
  const val = group || 'General';
  if (lang !== 'hi') return val;
  switch (val) {
    case 'Gents':
      return 'जेंट्स';
    case 'Ladies':
      return 'लेडीज';
    case 'Kids':
      return 'किड्स';
    default:
      return 'सामान्य';
  }
}
