import type {
  HoldBillCart,
  Language,
  RokadEntry,
} from '../types/models';
import type { FardiPartySummary } from './accounting';
import { formatINR } from '../i18n/translations';
import { parseTalpatiExpression } from './talpati';

export const MAX_HOLD_BILLS = 5;

/**
 * Formats a Talpati / math quantity expression (e.g. "49.5+48.5+50.0" or "5*48.5")
 * into a concise marka / remark breakdown string while preserving any custom remark
 * entered manually by the operator.
 */
export function buildTalpatiMarka(
  qtyInput: string,
  manualMarka?: string
): string | undefined {
  const trimmedManual = (manualMarka ?? '').trim();
  const parsed = parseTalpatiExpression(qtyInput);

  if (parsed.isValid && parsed.isExpression) {
    const cleanExpr = qtyInput.trim().replace(/\s+/g, '');
    const breakdown = `${cleanExpr} (${parsed.pieces} pcs = ${parsed.totalQty})`;
    if (!trimmedManual) return breakdown;
    // Avoid duplicating if the manual marka already starts with or equals a Talpati breakdown
    if (trimmedManual.includes(cleanExpr)) return trimmedManual;
    return `${breakdown} · ${trimmedManual}`;
  }

  return trimmedManual || undefined;
}

/**
 * Builds a concise Hold Bill tab label showing customer short name and item count.
 */
export function buildHoldBillLabel(
  cart: Pick<HoldBillCart, 'slotIndex' | 'partyName' | 'rows'>,
  lang: Language = 'en'
): string {
  const baseName = (cart.partyName || '').trim();
  const shortParty = baseName
    ? baseName.length > 16
      ? `${baseName.slice(0, 15)}…`
      : baseName
    : lang === 'hi'
      ? `ग्राहक #${cart.slotIndex + 1}`
      : `Customer #${cart.slotIndex + 1}`;
  const itemCount = cart.rows.filter((r) => Boolean(r.itemId)).length;
  return itemCount > 0 ? `${shortParty} (${itemCount})` : shortParty;
}

/**
 * Finds the next available slot index (0..4) for Hold Bill carts, or returns -1 when full.
 */
export function findNextHoldBillSlot(carts: HoldBillCart[]): number {
  const used = new Set(carts.map((c) => c.slotIndex));
  for (let i = 0; i < MAX_HOLD_BILLS; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}

/**
 * Flips a Rokad Panna entry between Jama (Cash In) and Naam (Cash Out) in one click,
 * adjusting the JV/NV voucher prefix cleanly while preserving all party/amount/narration fields.
 */
export function buildSwappedRokadEntry(entry: RokadEntry): RokadEntry {
  const nextSide = entry.side === 'jama' ? 'naam' : 'jama';
  let nextVoucherNo = entry.voucherNo || '';
  if (nextVoucherNo) {
    if (entry.side === 'jama' && /(^|-)JV\//i.test(nextVoucherNo)) {
      nextVoucherNo = nextVoucherNo.replace(/(^|-)JV\//i, '$1NV/');
    } else if (entry.side === 'naam' && /(^|-)NV\//i.test(nextVoucherNo)) {
      nextVoucherNo = nextVoucherNo.replace(/(^|-)NV\//i, '$1JV/');
    }
  }
  return {
    ...entry,
    side: nextSide,
    voucherNo: nextVoucherNo || undefined,
    updated_at: Date.now(),
  };
}

/**
 * Calculates exact overdue days beyond a party's allowed credit period.
 * If creditLimitDays is 0, any unpaid day counts as overdue days.
 */
export function computeOverdueDays(oldestUnpaidDays: number, creditLimitDays: number): number {
  if (oldestUnpaidDays <= 0) return 0;
  const grace = Math.max(0, Math.floor(creditLimitDays || 0));
  return Math.max(0, oldestUnpaidDays - grace);
}

/**
 * Formats a clean bilingual Takada Fardi collection summary message ready for one-tap WhatsApp sharing.
 */
export function buildTakadaFardiWhatsAppSummary(
  firmName: string,
  rows: FardiPartySummary[],
  asOfDate: string,
  lang: Language = 'en'
): string {
  const receivables = rows
    .filter((r) => r.netPending > 0)
    .sort((a, b) => b.netPending - a.netPending);

  const totalDue = receivables.reduce((s, r) => s + r.netPending, 0);

  if (lang === 'hi') {
    const header = `*${firmName || 'ओपन रोकड़'} — तकादा फरदी (बाकी लेना सूची)*\nदिनांक: ${asOfDate}\nकुल बाकी लेना: ${formatINR(totalDue)} (${receivables.length} पार्टी)\n`;
    const body = receivables
      .slice(0, 25)
      .map((r, idx) => {
        const od = r.overdueDays > 0 ? ` · ${r.overdueDays} दिन ओवरड्यू` : '';
        return `${idx + 1}. ${r.party.nameHi || r.party.name}: ${formatINR(r.netPending)}${od}`;
      })
      .join('\n');
    return `${header}\n${body || 'कोई बकाया नहीं।'}`;
  }

  const header = `*${firmName || 'Open Rokad'} — Takada Fardi (Receivable List)*\nAs of: ${asOfDate}\nTotal Lena (Due): ${formatINR(totalDue)} (${receivables.length} parties)\n`;
  const body = receivables
    .slice(0, 25)
    .map((r, idx) => {
      const od = r.overdueDays > 0 ? ` · ${r.overdueDays}d overdue` : r.oldestUnpaidDays > 0 ? ` · ${r.oldestUnpaidDays}d` : '';
      return `${idx + 1}. ${r.party.name}: ${formatINR(r.netPending)}${od}`;
    })
    .join('\n');
  return `${header}\n${body || 'No pending receivables.'}`;
}
