import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { MessageCircle, Printer, ReceiptText, X } from 'lucide-react';
import type { CompanySettings, Invoice, Language, RokadEntry } from '../types/models';
import type { FardiPartySummary } from '../engine/accounting';
import { formatDisplayDate, formatINR, todayISO } from '../i18n/translations';
import { buildUpiPaymentUri, buildWhatsAppShareUrl } from '../utils/keyboardNav';
import { round2 } from '../engine/talpati';

interface PurjaPrintModalProps {
  lang: Language;
  settings: CompanySettings;
  rows: FardiPartySummary[];
  invoices: Invoice[];
  rokadEntries: RokadEntry[];
  onClose: () => void;
}

export const PurjaPrintModal: React.FC<PurjaPrintModalProps> = ({
  lang,
  settings,
  rows,
  invoices,
  rokadEntries,
  onClose,
}) => {
  const [mahajaniMonthlyRate, setMahajaniMonthlyRate] = useState<string>('0');
  const [cityGroupFilter, setCityGroupFilter] = useState<string>('ALL');
  const [upiIdInput, setUpiIdInput] = useState<string>(settings.upiId || '');
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const collectibleRows = useMemo(
    () =>
      rows
        .filter((r) => r.netPending > 0)
        .filter((r) => cityGroupFilter === 'ALL' || (r.party.city || 'Local') === cityGroupFilter)
        .sort((a, b) =>
          `${a.party.city || ''}|${a.party.area || ''}|${a.party.name}`.localeCompare(
            `${b.party.city || ''}|${b.party.area || ''}|${b.party.name}`
          )
        ),
    [rows, cityGroupFilter]
  );

  const cities = useMemo(
    () => Array.from(new Set(rows.filter((r) => r.netPending > 0).map((r) => r.party.city || 'Local'))).sort(),
    [rows]
  );

  const slips = useMemo(() => {
    const rate = Math.max(0, Number(mahajaniMonthlyRate) || 0);
    return collectibleRows.map((row) => {
      const partySales = invoices
        .filter((inv) => !inv.is_deleted && inv.type === 'sale' && inv.partyId === row.party.id)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 3);

      const lastPayment = rokadEntries
        .filter((r) => !r.is_deleted && r.partyId === row.party.id && r.side === 'jama' && r.cashAmount > 0)
        .sort((a, b) => b.date.localeCompare(a.date))[0];

      // Simple Mahajani interest estimate on overdue balance (> 30 days)
      const interestDue =
        rate > 0 && row.oldestUnpaidDays > 0
          ? round2((row.netPending * (rate / 100) * Math.max(0, row.oldestUnpaidDays)) / 30)
          : 0;

      const netCollectible = round2(row.netPending + interestDue);

      return {
        row,
        partySales,
        lastPayment,
        interestDue,
        netCollectible,
      };
    });
  }, [collectibleRows, invoices, rokadEntries, mahajaniMonthlyRate]);

  // Generate dynamic merchant UPI QR codes for each Purja slip if UPI ID is configured
  useEffect(() => {
    const cleanUpi = upiIdInput.trim();
    if (!cleanUpi) {
      setQrMap({});
      return;
    }
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const s of slips) {
        const uri = buildUpiPaymentUri({
          upiId: cleanUpi,
          payeeName: settings.upiPayeeName || settings.firmName,
          amount: s.netCollectible,
          note: `Takada ${s.row.party.name}`,
        });
        if (!uri) continue;
        try {
          next[s.row.party.id] = await QRCode.toDataURL(uri, { width: 112, margin: 1 });
        } catch {
          // Ignore QR generation error
        }
      }
      if (!cancelled) setQrMap(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [slips, upiIdInput, settings.upiPayeeName, settings.firmName]);

  // Group slips by City · Area market route
  const groupedByRoute = useMemo(() => {
    const map = new Map<string, typeof slips>();
    for (const s of slips) {
      const route = `${s.row.party.city || 'Local'} — ${s.row.party.area || 'Main Market'}`;
      const list = map.get(route) ?? [];
      list.push(s);
      map.set(route, list);
    }
    return Array.from(map.entries());
  }, [slips]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Purja-by-Purja Takada Generator"
    >
      <div className="bg-white border border-[#CBD5E1] rounded w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-xl">
        {/* Toolbar */}
        <div className="no-print bg-[#0F172A] text-[#F8FAFC] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ReceiptText className="w-4 h-4 text-amber-400" />
            <span className="text-xs font-bold">
              Purja-by-Purja (पुर्जा by पुर्जा) Takada Slips — {slips.length} Parties
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Filter Purja City"
              value={cityGroupFilter}
              onChange={(e) => setCityGroupFilter(e.target.value)}
              className="h-[28px] px-2 bg-slate-800 text-white border border-slate-700 rounded text-xs"
            >
              <option value="ALL">All Cities / Routes</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-1 text-[11px] text-slate-300">
              <span>UPI QR:</span>
              <input
                type="text"
                aria-label="Merchant UPI ID for Purja QR"
                value={upiIdInput}
                onChange={(e) => setUpiIdInput(e.target.value)}
                placeholder="shop@upi"
                className="w-32 h-[28px] px-1.5 font-mono text-xs bg-slate-800 text-white border border-slate-700 rounded placeholder:text-slate-500"
              />
            </label>

            <label className="flex items-center gap-1 text-[11px] text-slate-300">
              <span>Interest %/mo:</span>
              <input
                type="number"
                step="0.25"
                min="0"
                value={mahajaniMonthlyRate}
                onChange={(e) => setMahajaniMonthlyRate(e.target.value)}
                className="w-14 h-[28px] px-1.5 font-mono text-xs bg-slate-800 text-white border border-slate-700 rounded"
              />
            </label>

            <button
              type="button"
              onClick={() => window.print()}
              className="h-[28px] px-3 rounded bg-[#047857] hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Pocket Purjas</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded hover:bg-slate-800 text-slate-300"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Grid */}
        <div className="flex-1 overflow-auto bg-[#F1F5F9] p-4">
          <div id="printable-purja-area" className="mx-auto max-w-[920px] space-y-4">
            {groupedByRoute.length === 0 ? (
              <div className="bg-white border border-[#CBD5E1] rounded p-8 text-center text-xs text-slate-500">
                No pending receivable (Lena) parties right now to generate Purja slips.
              </div>
            ) : (
              groupedByRoute.map(([route, routeSlips]) => (
                <div key={route} className="space-y-2">
                  <div className="px-2.5 py-1 bg-[#0F172A] text-white rounded text-xs font-bold flex items-center justify-between">
                    <span>MARKET ROUTE: {route}</span>
                    <span className="font-mono">
                      {routeSlips.length} Purjas · Total:{' '}
                      {formatINR(routeSlips.reduce((s, x) => s + x.netCollectible, 0))}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {routeSlips.map((s) => {
                      const p = s.row.party;
                      const upiUri = buildUpiPaymentUri({
                        upiId: upiIdInput.trim(),
                        payeeName: settings.upiPayeeName || settings.firmName,
                        amount: s.netCollectible,
                        note: `Takada ${p.name}`,
                      });
                      const waText = [
                        `Namaste ${p.name},`,
                        `Takada Purja (${formatDisplayDate(todayISO())}) from ${settings.firmName}:`,
                        `• Pending Balance: ${formatINR(s.row.netPending)}`,
                        s.interestDue > 0 ? `• Interest Due: ${formatINR(s.interestDue)}` : null,
                        `• Net Collectible: ${formatINR(s.netCollectible)}`,
                        s.lastPayment
                          ? `• Last Jama: ${formatINR(s.lastPayment.cashAmount)} on ${formatDisplayDate(s.lastPayment.date)}`
                          : null,
                        upiUri ? `Pay via UPI: ${upiUri}` : null,
                      ]
                        .filter(Boolean)
                        .join('\n');

                      return (
                        <div
                          key={p.id}
                          className="bg-white border border-dashed border-slate-500 rounded p-3 text-xs space-y-2 break-inside-avoid"
                        >
                          {/* Purja Top Strip */}
                          <div className="flex items-start justify-between border-b border-slate-300 pb-1.5">
                            <div>
                              <div className="text-[10px] uppercase font-bold text-slate-500">
                                {settings.firmName} · PURJA ({formatDisplayDate(todayISO())})
                              </div>
                              <div className="text-sm font-bold text-slate-900">
                                {lang === 'hi' ? p.nameHi : p.name}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {p.alias ? `${p.alias} · ` : ''}
                                {p.phone || 'No Phone'} · {route}
                              </div>
                            </div>
                            {qrMap[p.id] && (
                              <div className="text-center shrink-0">
                                <img src={qrMap[p.id]} alt="UPI QR" className="w-16 h-16 border border-slate-200 rounded" />
                                <div className="text-[9px] font-mono text-slate-500">Scan UPI</div>
                              </div>
                            )}
                          </div>

                          {/* Ledger Highlights (No mandatory bill-by-bill required) */}
                          <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-50 border border-slate-200 rounded p-2">
                            <div>
                              <span className="text-slate-500">Opening Bal:</span>{' '}
                              <strong className="font-mono">{formatINR(p.openingBalance)}</strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Last Jama:</span>{' '}
                              <strong className="font-mono">
                                {s.lastPayment
                                  ? `${formatINR(s.lastPayment.cashAmount)} (${formatDisplayDate(s.lastPayment.date)})`
                                  : 'None'}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Current Due:</span>{' '}
                              <strong className="font-mono text-slate-900">{formatINR(s.row.netPending)}</strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Interest Due:</span>{' '}
                              <strong className="font-mono text-amber-700">{formatINR(s.interestDue)}</strong>
                            </div>
                          </div>

                          {/* Recent Bills Snapshot */}
                          {s.partySales.length > 0 && (
                            <div className="text-[10px] space-y-0.5">
                              <div className="font-semibold text-slate-600 uppercase">Recent Bills:</div>
                              {s.partySales.map((inv) => (
                                <div key={inv.id} className="flex justify-between font-mono text-slate-700">
                                  <span>
                                    {inv.invoiceNo} ({formatDisplayDate(inv.date)})
                                  </span>
                                  <span>{formatINR(inv.grandTotal)}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {/* Bottom Net Collectible + WhatsApp */}
                          <div className="flex items-center justify-between pt-1.5 border-t border-slate-300">
                            <div>
                              <span className="text-[10px] uppercase font-bold text-slate-500 block">
                                Net Collectible (Lena)
                              </span>
                              <span className="text-base font-mono tabular-nums font-bold text-[#047857]">
                                {formatINR(s.netCollectible)}
                              </span>
                            </div>
                            <a
                              href={buildWhatsAppShareUrl(p.whatsapp || p.phone, waText)}
                              target="_blank"
                              rel="noreferrer"
                              className="no-print h-[28px] px-2.5 rounded bg-[#047857] hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp Purja</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
