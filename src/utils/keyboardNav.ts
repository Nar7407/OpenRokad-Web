import type React from 'react';

/**
 * True Keyboard-Only Shop Counter Navigation:
 *  - Enter: advance to the next focusable input/select inside container
 *  - Shift+Enter: move backward to the previous focusable input/select
 *  - Escape: invoke optional onEscape callback
 */
export function handleCounterKeyboardNav(
  e: React.KeyboardEvent<HTMLElement>,
  container: HTMLElement | null,
  onEscape?: () => void
): void {
  if (e.key === 'Escape' && onEscape) {
    e.preventDefault();
    onEscape();
    return;
  }

  if (e.key !== 'Enter') return;
  const target = e.target as HTMLElement | null;
  if (!target || target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;
  if (target.dataset.submitOnEnter === 'true' && !e.shiftKey) return;
  if (!container) return;

  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]):not([type="file"]), select:not([disabled])'
    )
  ).filter((el) => el.offsetParent !== null);

  const idx = focusables.indexOf(target);
  if (idx === -1) return;

  e.preventDefault();
  const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
  if (nextIdx >= 0 && nextIdx < focusables.length) {
    const nextEl = focusables[nextIdx];
    nextEl.focus();
    if (nextEl instanceof HTMLInputElement && nextEl.type !== 'checkbox' && nextEl.type !== 'date') {
      nextEl.select();
    }
  }
}

/**
 * Builds standard NPCI Merchant UPI payment deep-link URI for dynamic QR codes & WhatsApp links.
 */
export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}): string {
  const pa = params.upiId.trim();
  if (!pa) return '';
  const pn = encodeURIComponent(params.payeeName.trim() || 'Merchant');
  const am = Math.max(0, Number(params.amount) || 0).toFixed(2);
  const tn = encodeURIComponent(params.note.slice(0, 60));
  return `upi://pay?pa=${encodeURIComponent(pa)}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}

/**
 * Builds a clean WhatsApp share URL (`https://wa.me/...`) without popup blockers.
 */
export function buildWhatsAppShareUrl(phone: string, message: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  const prefix = digits.length === 10 ? `91${digits}` : digits;
  const encoded = encodeURIComponent(message);
  return prefix ? `https://wa.me/${prefix}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
