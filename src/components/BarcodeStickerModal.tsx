import React, { useMemo, useState } from 'react';
import { Barcode, Printer, X } from 'lucide-react';
import type { InventoryItem } from '../types/models';
import { buildCode128Rects } from '../utils/code128';
import { formatINR } from '../i18n/translations';

interface BarcodeStickerModalProps {
  firmName: string;
  items: InventoryItem[];
  initialItem?: InventoryItem | null;
  onClose: () => void;
}

export const BarcodeStickerModal: React.FC<BarcodeStickerModalProps> = ({
  firmName,
  items,
  initialItem,
  onClose,
}) => {
  const activeItems = useMemo(() => items.filter((i) => !i.is_deleted), [items]);
  const [selectedItemId, setSelectedItemId] = useState<string>(
    initialItem?.id ?? activeItems[0]?.id ?? ''
  );
  const [copies, setCopies] = useState<string>('6');
  const [columns, setColumns] = useState<'2' | '3' | '4'>('3');
  const [showMrp, setShowMrp] = useState<boolean>(true);
  const [showSellingRate, setShowSellingRate] = useState<boolean>(true);

  const selectedItem = activeItems.find((i) => i.id === selectedItemId) ?? activeItems[0];
  const barcodeValue =
    selectedItem?.barcode?.trim() ||
    (selectedItem ? `890${selectedItem.id.replace(/[^0-9]/g, '').padEnd(8, '0').slice(0, 8)}` : '89000000001');

  const code128 = useMemo(() => buildCode128Rects(barcodeValue), [barcodeValue]);
  const labelCount = Math.min(48, Math.max(1, Number(copies) || 1));
  const sellingRate = selectedItem?.retailRate || selectedItem?.wholesaleRate || 0;
  const mrpValue = selectedItem?.mrp || sellingRate;

  const gridClass =
    columns === '2'
      ? 'grid-cols-2'
      : columns === '4'
        ? 'grid-cols-4'
        : 'grid-cols-3';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Barcode Sticker Print Preview"
    >
      <div className="bg-white border border-[#CBD5E1] rounded max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="no-print bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 font-bold">
            <Barcode className="w-4 h-4 text-amber-400" />
            <span>Barcode Sticker Print (Code128 Label Sheet)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="h-[28px] inline-flex items-center gap-1 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Labels
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close barcode sticker modal"
              className="p-1 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Controls */}
        <div className="no-print px-4 py-2.5 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-end gap-3 text-xs">
          <div className="min-w-[220px] flex-1">
            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Select Item
            </label>
            <select
              aria-label="Select item for barcode labels"
              value={selectedItem?.id ?? ''}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="w-full h-[32px] px-2 border border-[#CBD5E1] rounded bg-white"
            >
              {activeItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} {it.barcode ? `[${it.barcode}]` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="w-24">
            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Copies
            </label>
            <input
              aria-label="Number of barcode copies"
              type="number"
              min="1"
              max="48"
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              className="w-full h-[32px] px-2 font-mono text-right border border-[#CBD5E1] rounded bg-white"
            />
          </div>

          <div className="w-32">
            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              Labels / Row
            </label>
            <select
              aria-label="Labels per row"
              value={columns}
              onChange={(e) => setColumns(e.target.value as '2' | '3' | '4')}
              className="w-full h-[32px] px-2 border border-[#CBD5E1] rounded bg-white"
            >
              <option value="2">2-Up (50×38mm)</option>
              <option value="3">3-Up (38×25mm)</option>
              <option value="4">4-Up Compact</option>
            </select>
          </div>

          <label className="h-[32px] inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={showMrp} onChange={(e) => setShowMrp(e.target.checked)} />
            Show MRP
          </label>
          <label className="h-[32px] inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showSellingRate}
              onChange={(e) => setShowSellingRate(e.target.checked)}
            />
            Show Rate
          </label>
        </div>

        {/* Printable Label Grid */}
        <div className="p-4 overflow-y-auto bg-white flex-1">
          {!selectedItem ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Add an inventory item first to generate Code128 barcode stickers.
            </div>
          ) : (
            <div
              data-testid="barcode-sticker-grid"
              className={`grid ${gridClass} gap-3`}
            >
              {Array.from({ length: labelCount }).map((_, idx) => (
                <div
                  key={idx}
                  className="border border-dashed border-slate-400 rounded p-2.5 flex flex-col items-center justify-between text-center bg-white"
                >
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-700 truncate w-full">
                    {firmName}
                  </div>
                  <div className="text-[11px] font-bold text-slate-900 truncate w-full mt-0.5">
                    {selectedItem.name}
                  </div>

                  {/* Crisp Code128B SVG */}
                  <svg
                    role="img"
                    aria-label={`Code128 barcode ${code128.text}`}
                    viewBox={`0 0 ${code128.viewBoxWidth} 44`}
                    className="w-full max-w-[190px] h-[44px] my-1.5"
                    preserveAspectRatio="none"
                  >
                    <rect x={0} y={0} width={code128.viewBoxWidth} height={44} fill="#FFFFFF" />
                    {code128.rects.map((r, rIdx) => (
                      <rect
                        key={rIdx}
                        x={r.x}
                        y={2}
                        width={r.width}
                        height={40}
                        fill="#000000"
                      />
                    ))}
                  </svg>

                  <div className="font-mono text-[10px] font-semibold tracking-widest text-slate-800">
                    {code128.text}
                  </div>

                  <div className="w-full mt-1 pt-1 border-t border-slate-200 flex items-center justify-between text-[10.5px] font-mono">
                    {showMrp && (
                      <span className="text-slate-600">
                        MRP: <strong>{formatINR(mrpValue, false)}</strong>
                      </span>
                    )}
                    {showSellingRate && (
                      <span className="font-bold text-slate-950 ml-auto">
                        Rate: {formatINR(sellingRate)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
