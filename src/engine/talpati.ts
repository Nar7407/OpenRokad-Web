export interface TalpatiResult {
  totalQty: number;
  pieces: number;
  terms: Array<{ count: number; measure: number; subtotal: number }>;
  isValid: boolean;
  isExpression: boolean;
  error?: string;
}

/**
 * Evaluates Indian textile/timber/hardware Talpati & meter-wise expressions.
 * Examples:
 *  - "49.5 + 48.5 + 50.5" -> 3 pcs, totalQty = 148.5
 *  - "5 * 49.5"           -> 5 pcs, totalQty = 247.5
 *  - "2*48.5 + 3x50 + 12" -> 6 pcs, totalQty = 259
 *  - "10"                 -> 1 pc,  totalQty = 10
 */
export function parseTalpatiExpression(raw: string): TalpatiResult {
  const cleaned = (raw ?? '').trim().replace(/×/g, '*').replace(/[xX]/g, '*');
  if (!cleaned) {
    return { totalQty: 0, pieces: 0, terms: [], isValid: false, isExpression: false, error: 'Empty quantity' };
  }

  // Only allow digits, decimal points, +, *, spaces
  if (!/^[\d.+\*\s]+$/.test(cleaned)) {
    return {
      totalQty: 0,
      pieces: 0,
      terms: [],
      isValid: false,
      isExpression: true,
      error: 'Use numbers with + or * (e.g. 49.5 + 48.5 or 5 * 49.5)',
    };
  }

  const isExpression = cleaned.includes('+') || cleaned.includes('*');
  const segments = cleaned.split('+').map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) {
    return { totalQty: 0, pieces: 0, terms: [], isValid: false, isExpression, error: 'Invalid expression' };
  }

  let totalQty = 0;
  let pieces = 0;
  const terms: Array<{ count: number; measure: number; subtotal: number }> = [];

  for (const seg of segments) {
    if (seg.includes('*')) {
      const parts = seg.split('*').map((p) => p.trim()).filter(Boolean);
      if (parts.length !== 2) {
        return {
          totalQty: 0,
          pieces: 0,
          terms: [],
          isValid: false,
          isExpression: true,
          error: `Invalid multiplier term "${seg}"`,
        };
      }
      const a = Number(parts[0]);
      const b = Number(parts[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
        return {
          totalQty: 0,
          pieces: 0,
          terms: [],
          isValid: false,
          isExpression: true,
          error: `Invalid numbers in "${seg}"`,
        };
      }
      // Convention in Indian Talpati: "5 * 49.5" means 5 pieces of 49.5 mtr.
      // If left is integer, treat left as pieces; else if right is integer, treat right as pieces.
      const leftIsInt = Number.isInteger(a);
      const rightIsInt = Number.isInteger(b);
      let count: number;
      let measure: number;
      if (leftIsInt && !rightIsInt) {
        count = a;
        measure = b;
      } else if (!leftIsInt && rightIsInt) {
        count = b;
        measure = a;
      } else {
        count = a;
        measure = b;
      }
      const subtotal = round3(a * b);
      totalQty = round3(totalQty + subtotal);
      pieces += Math.round(count);
      terms.push({ count: Math.round(count), measure, subtotal });
    } else {
      const val = Number(seg);
      if (!Number.isFinite(val) || val < 0) {
        return {
          totalQty: 0,
          pieces: 0,
          terms: [],
          isValid: false,
          isExpression,
          error: `Invalid number "${seg}"`,
        };
      }
      totalQty = round3(totalQty + val);
      pieces += val > 0 ? 1 : 0;
      terms.push({ count: val > 0 ? 1 : 0, measure: val, subtotal: round3(val) });
    }
  }

  return {
    totalQty: round3(totalQty),
    pieces,
    terms,
    isValid: true,
    isExpression,
  };
}

/**
 * Calculates billing quantity in Quintals (100 kg = 1 Quintal) when selling packets + weight.
 * Example: 2 pkt, 98.5 kg billed at Quintal rate => 0.985 Quintals.
 */
export function calculateQuintalBillingQty(weightKg: number): number {
  if (!Number.isFinite(weightKg) || weightKg <= 0) return 0;
  return round4(weightKg / 100);
}

/**
 * Converts a billed quantity into stock base units (secondaryUnit).
 * Example: 1 CTN = 24 PCS. Billing 3 CTN deducts 72 PCS from stock.
 */
export function convertToBaseStockUnits(
  unitUsed: 'primary' | 'secondary' | 'quintal',
  qty: number,
  conversionFactor: number,
  weightKg?: number
): number {
  const safeFactor = conversionFactor > 0 ? conversionFactor : 1;
  if (unitUsed === 'quintal') {
    return round3(weightKg && weightKg > 0 ? weightKg : qty * 100);
  }
  if (unitUsed === 'primary') {
    return round3(qty * safeFactor);
  }
  return round3(qty);
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

export function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}
