import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, X } from 'lucide-react';
import type { CompanySettings, Invoice, Language } from '../types/models';
import { formatDisplayDate, formatINR, t } from '../i18n/translations';

export type PrintFormat = 'a4' | 'a5' | 'thermal' | 'mini';

interface InvoicePrintModalProps {
  invoice: Invoice;
  settings: CompanySettings;
  defaultLang: Language;
  onClose: () => void;
}

export const InvoicePrintModal: React.FC<InvoicePrintModalProps> = ({
  invoice,
  settings,
  defaultLang,
  onClose,
}) => {
  const [format, setFormat] = useState<PrintFormat>('a4');
  const [printLang, setPrintLang] = useState<Language>(defaultLang);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const upiUri = `upi://pay?pa=${encodeURIComponent(settings.upiId || 'shop@upi')}&pn=${encodeURIComponent(
    settings.upiPayeeName || settings.firmName
  )}&am=${Math.max(0, invoice.grandTotal).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
    `Bill ${invoice.invoiceNo}`
  )}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(upiUri, { width: 132, margin: 1 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [upiUri]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const widthClass =
    format === 'a4'
      ? 'max-w-[794px]'
      : format === 'a5'
        ? 'max-w-[560px]'
        : format === 'thermal'
          ? 'max-w-[320px]'
          : 'max-w-[260px]';

  const isCompact = format === 'thermal' || format === 'mini';

  const docTitle =
    invoice.type === 'sale'
      ? t(printLang, 'taxInvoice')
      : invoice.type === 'purchase'
        ? t(printLang, 'purchaseBill')
        : invoice.type === 'challan'
          ? t(printLang, 'challan')
          : t(printLang, 'estimate');

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-preview-title"
    >
      <div className="bg-slate-100 border border-slate-300 rounded-lg w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="no-print bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="print-preview-title" className="text-sm font-bold text-slate-900 mr-2">
              Print Preview · {invoice.invoiceNo}
            </h3>
            <div className="inline-flex p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  ['a4', 'A4 Full'],
                  ['a5', 'A5 Half'],
                  ['thermal', '3" Thermal'],
                  ['mini', 'Mini Slip'],
                ] as const
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    format === fmt
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPrintLang(printLang === 'en' ? 'hi' : 'en')}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              {printLang === 'en' ? 'Print in हिन्दी' : 'Print in English'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-900 rounded-md hover:bg-indigo-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Now
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="p-1.5 text-slate-500 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet Canvas */}
        <div className="flex-1 overflow-y-auto p-6 flex justify-center">
          <div
            id="printable-invoice-area"
            className={`w-full ${widthClass} bg-white border border-slate-300 shadow-sm text-slate-900 ${
              isCompact ? 'p-4 text-[11px] font-mono' : 'p-7 text-xs'
            }`}
          >
            {/* Firm Header */}
            <div className="text-center border-b border-slate-300 pb-3 mb-3">
              <div className={isCompact ? 'text-sm font-bold' : 'text-lg font-bold tracking-tight'}>
                {printLang === 'hi' ? settings.firmNameHi : settings.firmName}
              </div>
              {!isCompact && (
                <div className="text-xs text-slate-600 mt-0.5">{settings.address}</div>
              )}
              <div className="text-[11px] text-slate-700 mt-0.5 font-mono">
                GSTIN: {settings.gstin} · Ph: {settings.phone}
              </div>
              <div className="mt-1.5 font-bold tracking-wide text-slate-900 border-t border-dashed border-slate-300 pt-1">
                {docTitle}
              </div>
            </div>

            {/* Bill & Party Meta */}
            <div
              className={`grid ${
                isCompact ? 'grid-cols-1 gap-1' : 'grid-cols-2 gap-4'
              } border-b border-slate-200 pb-3 mb-3`}
            >
              <div>
                <div className="text-slate-500 text-[10px]">
                  {printLang === 'hi' ? 'पार्टी का नाम' : 'Party / Customer'}
                </div>
                <div className="font-bold text-slate-900">
                  {printLang === 'hi' ? invoice.partyNameHi || invoice.partyName : invoice.partyName}
                </div>
                {invoice.partyGstin && (
                  <div className="font-mono text-[11px] text-slate-600">
                    GSTIN: {invoice.partyGstin} (State {invoice.partyStateCode})
                  </div>
                )}
              </div>
              <div className={isCompact ? '' : 'text-right'}>
                <div className="font-mono">
                  <span className="text-slate-500">Bill No: </span>
                  <strong>{invoice.invoiceNo}</strong>
                </div>
                <div className="font-mono">
                  <span className="text-slate-500">Date: </span>
                  <strong>{formatDisplayDate(invoice.date)}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Tax Supply: </span>
                  <span>{invoice.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST+SGST)'}</span>
                </div>
              </div>
            </div>

            {/* Line Items Table */}
            <table className="w-full border-collapse mb-3">
              <thead>
                <tr className="border-b border-slate-400 text-left text-[10px] text-slate-600">
                  <th className="py-1 pr-1">#</th>
                  <th className="py-1 pr-1">{printLang === 'hi' ? 'आइटम' : 'Item'}</th>
                  {!isCompact && <th className="py-1 px-1">HSN</th>}
                  <th className="py-1 px-1 text-right">{printLang === 'hi' ? 'मात्रा' : 'Qty'}</th>
                  <th className="py-1 px-1 text-right">{printLang === 'hi' ? 'भाव' : 'Rate'}</th>
                  {!isCompact && <th className="py-1 px-1 text-right">GST%</th>}
                  <th className="py-1 pl-1 text-right">{printLang === 'hi' ? 'राशि' : 'Total'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {invoice.lines.map((line, idx) => (
                  <tr key={line.lineId}>
                    <td className="py-1.5 pr-1 align-top font-mono">{idx + 1}</td>
                    <td className="py-1.5 pr-1 align-top">
                      <div className="font-medium text-slate-900">
                        {line.isReturn ? '[RETURN] ' : ''}
                        {printLang === 'hi' ? line.itemNameHi || line.itemName : line.itemName}
                      </div>
                      {(line.piecesCount > 1 || line.unitUsed === 'quintal') && (
                        <div className="text-[10px] text-slate-500 font-mono">
                          {line.unitUsed === 'quintal'
                            ? `${line.packetCount ?? 0} pkt · ${line.weightKg ?? 0} kg`
                            : `${line.piecesCount} pcs (${line.qtyInput})`}
                        </div>
                      )}
                      {line.discountExpr && (
                        <div className="text-[10px] text-slate-500">Disc: {line.discountExpr}%</div>
                      )}
                    </td>
                    {!isCompact && (
                      <td className="py-1.5 px-1 align-top font-mono text-slate-600">
                        {line.hsnCode}
                      </td>
                    )}
                    <td className="py-1.5 px-1 align-top text-right font-mono tabular-nums whitespace-nowrap">
                      {line.netQty} {line.unitLabel}
                    </td>
                    <td className="py-1.5 px-1 align-top text-right font-mono tabular-nums">
                      {line.rate.toFixed(2)}
                    </td>
                    {!isCompact && (
                      <td className="py-1.5 px-1 align-top text-right font-mono tabular-nums">
                        {line.gstPercent}%{line.cessPercent > 0 ? `+${line.cessPercent}%` : ''}
                      </td>
                    )}
                    <td className="py-1.5 pl-1 align-top text-right font-mono font-semibold tabular-nums">
                      {formatINR(line.lineTotal, false)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Summary & UPI QR */}
            <div
              className={`border-t border-slate-400 pt-3 grid ${
                isCompact ? 'grid-cols-1 gap-3' : 'grid-cols-12 gap-4'
              } items-start`}
            >
              {/* UPI QR Block */}
              <div className={isCompact ? 'text-center order-2' : 'col-span-5 flex items-center gap-3'}>
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="UPI Payment QR Code"
                    className={`border border-slate-200 p-1 bg-white ${
                      isCompact ? 'w-24 h-24 mx-auto' : 'w-24 h-24 shrink-0'
                    }`}
                  />
                )}
                <div className={isCompact ? 'mt-1' : ''}>
                  <div className="font-bold text-slate-900">{t(printLang, 'scanToPay')}</div>
                  <div className="font-mono text-[10px] text-slate-600 mt-0.5 break-all">
                    {settings.upiId}
                  </div>
                  {invoice.notes && (
                    <div className="text-[10px] text-slate-500 mt-1">{invoice.notes}</div>
                  )}
                </div>
              </div>

              {/* Financial Totals */}
              <div className={isCompact ? 'order-1 space-y-1' : 'col-span-7 space-y-1'}>
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-slate-600">Taxable Value</span>
                  <span>{formatINR(invoice.subTotalTaxable)}</span>
                </div>
                {!invoice.isInterState ? (
                  <>
                    <div className="flex justify-between font-mono tabular-nums">
                      <span className="text-slate-600">CGST</span>
                      <span>{formatINR(invoice.totalCgst)}</span>
                    </div>
                    <div className="flex justify-between font-mono tabular-nums">
                      <span className="text-slate-600">SGST</span>
                      <span>{formatINR(invoice.totalSgst)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">IGST</span>
                    <span>{formatINR(invoice.totalIgst)}</span>
                  </div>
                )}
                {invoice.totalCess !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">Cess</span>
                    <span>{formatINR(invoice.totalCess)}</span>
                  </div>
                )}
                {invoice.addLess.freight !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{t(printLang, 'freight')}</span>
                    <span>{formatINR(invoice.addLess.freight)}</span>
                  </div>
                )}
                {invoice.addLess.hamali !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{t(printLang, 'hamali')}</span>
                    <span>{formatINR(invoice.addLess.hamali)}</span>
                  </div>
                )}
                {invoice.addLess.packing !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{t(printLang, 'packing')}</span>
                    <span>{formatINR(invoice.addLess.packing)}</span>
                  </div>
                )}
                {invoice.addLess.roundOffAmount !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">Round Off</span>
                    <span>{formatINR(invoice.addLess.roundOffAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-mono font-bold text-sm border-t border-slate-400 pt-1.5 mt-1.5">
                  <span>{printLang === 'hi' ? 'कुल देय राशि' : 'GRAND TOTAL'}</span>
                  <span className="tabular-nums">{formatINR(invoice.grandTotal)}</span>
                </div>
                {invoice.cashTendered > 0 && (
                  <div className="flex justify-between font-mono text-[10px] text-slate-600 pt-0.5">
                    <span>Cash Given: {formatINR(invoice.cashTendered)}</span>
                    <span>Change: {formatINR(invoice.cashChange)}</span>
                  </div>
                )}
              </div>
            </div>

            {!isCompact && (
              <div className="mt-8 pt-4 border-t border-slate-200 flex justify-between text-[11px] text-slate-500">
                <span>Subject to local jurisdiction · E. & O.E.</span>
                <span className="font-semibold text-slate-800">
                  For {settings.firmName}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
