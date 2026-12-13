import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { MessageCircle, Printer, X } from 'lucide-react';
import type { CompanySettings, Invoice, Language } from '../types/models';
import { computeTotalTransportWeightKg } from '../engine/billingMath';
import { formatSizeBreakdownSummary } from '../engine/footwearEngine';
import {
  formatDisplayDate,
  formatINR,
  t,
  tr,
  translateFirmName,
  translateUnit,
} from '../i18n/translations';
import { buildWhatsAppShareUrl } from '../utils/keyboardNav';

export type PrintFormat = 'a4' | 'a5' | 'thermal' | 'mini';

interface InvoicePrintModalProps {
  invoice: Invoice;
  settings: CompanySettings;
  defaultLang: Language;
  initialFormat?: PrintFormat;
  partyPhone?: string;
  onPrinted?: (invoiceId: string) => void;
  onClose: () => void;
}

export const InvoicePrintModal: React.FC<InvoicePrintModalProps> = ({
  invoice,
  settings,
  defaultLang,
  initialFormat = 'a4',
  partyPhone = '',
  onPrinted,
  onClose,
}) => {
  const [format, setFormat] = useState<PrintFormat>(initialFormat);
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
          ? 'max-w-[302px]'
          : 'max-w-[224px]';

  const isCompact = format === 'thermal' || format === 'mini';

  const totalTransportWeightKg =
    invoice.totalTransportWeightKg !== undefined
      ? invoice.totalTransportWeightKg
      : computeTotalTransportWeightKg(invoice.lines);

  const firmDisplay = translateFirmName(printLang, settings.firmName, settings.firmNameHi);

  const docTitle =
    invoice.type === 'sale'
      ? t(printLang, 'taxInvoice')
      : invoice.type === 'purchase'
        ? t(printLang, 'purchaseBill')
        : invoice.type === 'vikray_parchi'
          ? tr(printLang, 'VIKRAY PARCHI (MANDI SLIP)', 'विक्रय पर्ची (मंडी पर्चा)')
          : invoice.type === 'sale_order'
            ? tr(printLang, 'SALE ORDER', 'बिक्री ऑर्डर')
            : invoice.type === 'purchase_order'
              ? tr(printLang, 'PURCHASE ORDER', 'खरीद ऑर्डर')
              : invoice.type === 'challan'
                ? t(printLang, 'challan')
                : t(printLang, 'estimate');

  const whatsappMessage = (() => {
    const lineSummary = invoice.lines
      .slice(0, 6)
      .map(
        (l, idx) =>
          `${idx + 1}. ${printLang === 'hi' ? l.itemNameHi || l.itemName : l.itemName} (${l.netQty} ${translateUnit(printLang, l.unitLabel)} × ${l.rate}) = ${formatINR(l.lineTotal)}`
      )
      .join('\n');
    const header =
      printLang === 'hi'
        ? `नमस्ते ${invoice.partyNameHi || invoice.partyName} जी,\n${docTitle}\nबिल क्र.: ${invoice.invoiceNo} · दिनांक: ${formatDisplayDate(invoice.date)}`
        : `Namaste ${invoice.partyName},\n${docTitle}\nBill No: ${invoice.invoiceNo} · Date: ${formatDisplayDate(invoice.date)}`;
    const weightPart =
      totalTransportWeightKg > 0
        ? `\n${tr(printLang, 'Total Transport Weight', 'कुल परिवहन वजन')}: ${totalTransportWeightKg.toFixed(2)} ${tr(printLang, 'kg', 'किग्रा')}`
        : '';
    const footer =
      printLang === 'hi'
        ? `\nकुल देय राशि: ${formatINR(invoice.grandTotal)}${weightPart}${settings.upiId ? `\nयूपीआई भुगतान: ${upiUri}` : ''}\n— ${firmDisplay}`
        : `\nGrand Total: ${formatINR(invoice.grandTotal)}${weightPart}${settings.upiId ? `\nPay via UPI: ${upiUri}` : ''}\n— ${firmDisplay}`;
    return `${header}\n${lineSummary}${footer}`;
  })();

  const whatsappUrl = buildWhatsAppShareUrl(partyPhone, whatsappMessage);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-preview-title"
    >
      <div className="bg-slate-100 border border-slate-300 rounded w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="no-print bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="print-preview-title" className="text-sm font-bold text-slate-900 mr-2">
              {tr(printLang, 'Print Preview', 'प्रिंट पूर्वावलोकन')} · {invoice.invoiceNo}
            </h3>
            <div
              className="inline-flex p-0.5 bg-slate-100 rounded border border-slate-200"
              role="tablist"
              aria-label={tr(printLang, 'Print paper size', 'कागज़ का आकार')}
            >
              {(
                [
                  ['a4', tr(printLang, 'A4', 'ए4')],
                  ['a5', tr(printLang, 'A5', 'ए5')],
                  ['thermal', tr(printLang, '80mm Thermal', '80 मिमी थर्मल')],
                  ['mini', tr(printLang, '58mm Mini Slip', '58 मिमी मिनी पर्ची')],
                ] as const
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  type="button"
                  role="tab"
                  aria-selected={format === fmt}
                  onClick={() => setFormat(fmt)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                    format === fmt
                      ? 'bg-[#0F172A] text-white'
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
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50 whitespace-nowrap"
            >
              {printLang === 'en' ? 'हिन्दी में प्रिंट' : 'अंग्रेज़ी में प्रिंट'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#047857] bg-[#ECFDF5] border border-emerald-300 rounded hover:bg-emerald-100 whitespace-nowrap"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              {tr(printLang, 'Send on WhatsApp', 'व्हाट्सएप पर भेजें')}
            </a>
            <button
              type="button"
              onClick={() => {
                onPrinted?.(invoice.id);
                window.print();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              {tr(printLang, 'Print Now', 'अभी प्रिंट करें')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr(printLang, 'Close print preview', 'प्रिंट पूर्वावलोकन बंद करें')}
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
                {firmDisplay}
              </div>
              {!isCompact && settings.address && (
                <div className="text-xs text-slate-600 mt-0.5">{settings.address}</div>
              )}
              <div className="text-[11px] text-slate-700 mt-0.5 font-mono">
                {tr(printLang, 'GSTIN:', 'जीएसटी नंबर:')} {settings.gstin || '—'} ·{' '}
                {tr(printLang, 'Ph:', 'फ़ोन:')} {settings.phone || '—'}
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
                  {tr(printLang, 'Party / Customer', 'पार्टी / ग्राहक का नाम')}
                </div>
                <div className="font-bold text-slate-900">
                  {printLang === 'hi' ? invoice.partyNameHi || invoice.partyName : invoice.partyName}
                </div>
                {invoice.partyGstin && (
                  <div className="font-mono text-[11px] text-slate-600">
                    {tr(printLang, 'GSTIN:', 'जीएसटी:')} {invoice.partyGstin} (
                    {tr(printLang, 'State', 'राज्य')} {invoice.partyStateCode})
                  </div>
                )}
              </div>
              <div className={isCompact ? '' : 'text-right'}>
                <div className="font-mono">
                  <span className="text-slate-500">{tr(printLang, 'Bill No: ', 'बिल क्र.: ')}</span>
                  <strong>{invoice.invoiceNo}</strong>
                </div>
                <div className="font-mono">
                  <span className="text-slate-500">{tr(printLang, 'Date: ', 'दिनांक: ')}</span>
                  <strong>{formatDisplayDate(invoice.date)}</strong>
                </div>
                {invoice.vehicleNo && (
                  <div className="font-mono text-[11px] text-slate-600">
                    {tr(printLang, 'Vehicle: ', 'वाहन: ')}
                    {invoice.vehicleNo}
                    {invoice.transporterName ? ` (${invoice.transporterName})` : ''}
                  </div>
                )}
                {!isCompact && (
                  <div>
                    <span className="text-slate-500">{tr(printLang, 'Tax Supply: ', 'कर प्रकार: ')}</span>
                    <span>
                      {invoice.isInterState
                        ? tr(printLang, 'Inter-State (IGST)', 'अंतर-राज्य (आईजीएसटी)')
                        : tr(printLang, 'Intra-State (CGST+SGST)', 'अंतः-राज्य (सीजीएसटी+एसजीएसटी)')}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Line Items Table */}
            <table className="w-full border-collapse mb-3">
              <thead>
                <tr className="border-b border-slate-400 text-left text-[10px] text-slate-600">
                  <th className="py-1 pr-1">{tr(printLang, '#', 'क्र.')}</th>
                  <th className="py-1 pr-1">{tr(printLang, 'Item', 'आइटम')}</th>
                  {!isCompact && <th className="py-1 px-1">{tr(printLang, 'HSN', 'एचएसएन')}</th>}
                  <th className="py-1 px-1 text-right">{tr(printLang, 'Qty', 'मात्रा')}</th>
                  <th className="py-1 px-1 text-right">{tr(printLang, 'Rate', 'भाव')}</th>
                  {!isCompact && <th className="py-1 px-1 text-right">{tr(printLang, 'GST%', 'जीएसटी%')}</th>}
                  <th className="py-1 pl-1 text-right">{tr(printLang, 'Total', 'राशि')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {invoice.lines.map((line, idx) => (
                  <tr key={line.lineId}>
                    <td className="py-1.5 pr-1 align-top font-mono">{idx + 1}</td>
                    <td className="py-1.5 pr-1 align-top">
                      <div className="font-medium text-slate-900">
                        {line.isReturn ? tr(printLang, '[RETURN] ', '[वापसी] ') : ''}
                        {printLang === 'hi' ? line.itemNameHi || line.itemName : line.itemName}
                        {line.footwearSize ? (
                          <span className="ml-1 font-mono text-[10px] font-bold text-slate-700">
                            [{t(printLang, 'fwSize')} {line.footwearSize}]
                          </span>
                        ) : null}
                      </div>
                      {line.sizeBreakdown && Object.keys(line.sizeBreakdown).length > 0 && (
                        <div className="text-[10px] text-slate-700 font-mono">
                          {line.cartonCount ? `${line.cartonCount} ${t(printLang, 'fwCartonPetti')} · ` : ''}
                          {t(printLang, 'fwSize')}: {formatSizeBreakdownSummary(line.sizeBreakdown)}
                        </div>
                      )}
                      {line.marka ? (
                        <div className="text-[10px] text-slate-600 font-mono">
                          {tr(printLang, 'Marka: ', 'मार्का: ')}
                          {line.marka}
                        </div>
                      ) : line.piecesCount > 1 || line.unitUsed === 'quintal' ? (
                        <div className="text-[10px] text-slate-500 font-mono">
                          {line.unitUsed === 'quintal'
                            ? `${line.packetCount ?? 0} ${tr(printLang, 'pkt', 'पैकेट')} · ${line.weightKg ?? 0} ${tr(printLang, 'kg', 'किग्रा')}`
                            : `${line.piecesCount} ${tr(printLang, 'pcs', 'नग')} (${line.qtyInput})`}
                        </div>
                      ) : null}
                      {line.serialNumbers && line.serialNumbers.length > 0 && (
                        <div className="text-[10px] text-slate-700 font-mono">
                          {tr(printLang, 'IMEI / S/N: ', 'सीरियल क्र.: ')}
                          {line.serialNumbers.join(', ')}
                        </div>
                      )}
                      {line.discountExpr && (
                        <div className="text-[10px] text-slate-500">
                          {tr(printLang, 'Disc:', 'छूट:')} {line.discountExpr}%
                        </div>
                      )}
                    </td>
                    {!isCompact && (
                      <td className="py-1.5 px-1 align-top font-mono text-slate-600">
                        {line.hsnCode}
                      </td>
                    )}
                    <td className="py-1.5 px-1 align-top text-right font-mono tabular-nums whitespace-nowrap">
                      {line.netQty} {translateUnit(printLang, line.unitLabel)}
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
                    alt={tr(printLang, 'UPI Payment QR Code', 'यूपीआई भुगतान क्यूआर कोड')}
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
                  {totalTransportWeightKg > 0 && (
                    <div className="font-mono text-[10.5px] font-semibold text-slate-800 mt-1">
                      {tr(printLang, 'Total Transport Weight: ', 'कुल परिवहन वजन: ')}
                      {totalTransportWeightKg.toFixed(2)} {tr(printLang, 'kg', 'किग्रा')}
                      {totalTransportWeightKg >= 100
                        ? ` (${(totalTransportWeightKg / 100).toFixed(2)} ${tr(printLang, 'QTL', 'क्विंटल')})`
                        : ''}
                    </div>
                  )}
                  {invoice.notes && (
                    <div className="text-[10px] text-slate-500 mt-1">{invoice.notes}</div>
                  )}
                </div>
              </div>

              {/* Financial Totals */}
              <div className={isCompact ? 'order-1 space-y-1' : 'col-span-7 space-y-1'}>
                <div className="flex justify-between font-mono tabular-nums">
                  <span className="text-slate-600">{tr(printLang, 'Taxable Value', 'कर योग्य राशि')}</span>
                  <span>{formatINR(invoice.subTotalTaxable)}</span>
                </div>
                {!invoice.isInterState ? (
                  <>
                    <div className="flex justify-between font-mono tabular-nums">
                      <span className="text-slate-600">{tr(printLang, 'CGST', 'सीजीएसटी')}</span>
                      <span>{formatINR(invoice.totalCgst)}</span>
                    </div>
                    <div className="flex justify-between font-mono tabular-nums">
                      <span className="text-slate-600">{tr(printLang, 'SGST', 'एसजीएसटी')}</span>
                      <span>{formatINR(invoice.totalSgst)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{tr(printLang, 'IGST', 'आईजीएसटी')}</span>
                    <span>{formatINR(invoice.totalIgst)}</span>
                  </div>
                )}
                {invoice.totalCess !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{tr(printLang, 'Cess', 'उपकर')}</span>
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
                {(invoice.addLess.mandiTax ?? 0) !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{tr(printLang, 'Mandi Tax', 'मंडी शुल्क')}</span>
                    <span>{formatINR(invoice.addLess.mandiTax ?? 0)}</span>
                  </div>
                )}
                {(invoice.addLess.brokerage ?? 0) !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{tr(printLang, 'Brokerage', 'दलाली')}</span>
                    <span>{formatINR(invoice.addLess.brokerage ?? 0)}</span>
                  </div>
                )}
                {invoice.addLess.roundOffAmount !== 0 && (
                  <div className="flex justify-between font-mono tabular-nums">
                    <span className="text-slate-600">{tr(printLang, 'Round Off', 'राउंड ऑफ')}</span>
                    <span>{formatINR(invoice.addLess.roundOffAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between font-mono font-bold text-sm border-t border-slate-400 pt-1.5 mt-1.5">
                  <span>{tr(printLang, 'GRAND TOTAL', 'कुल देय राशि')}</span>
                  <span className="tabular-nums">{formatINR(invoice.grandTotal)}</span>
                </div>
                {invoice.cashTendered > 0 && (
                  <div className="flex justify-between font-mono text-[10px] text-slate-600 pt-0.5">
                    <span>
                      {tr(printLang, 'Cash Given: ', 'प्राप्त नकद: ')}
                      {formatINR(invoice.cashTendered)}
                    </span>
                    <span>
                      {tr(printLang, 'Change: ', 'वापसी: ')}
                      {formatINR(invoice.cashChange)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {!isCompact && (
              <div className="mt-8 pt-4 border-t border-slate-200 flex justify-between text-[11px] text-slate-500">
                <span>
                  {tr(printLang, 'Subject to local jurisdiction · E. & O.E.', 'स्थानीय न्यायक्षेत्र के अधीन · भूल-चूक लेनी-देनी')}
                </span>
                <span className="font-semibold text-slate-800">
                  {tr(printLang, `For ${firmDisplay}`, `वास्ते ${firmDisplay}`)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
