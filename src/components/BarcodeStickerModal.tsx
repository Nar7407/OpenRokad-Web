import React, { useMemo, useState } from 'react';
import { Barcode, Printer, X } from 'lucide-react';
import type { InventoryItem, Language } from '../types/models';
import { buildCode128Rects } from '../utils/code128';
import { formatINR, t, tr } from '../i18n/translations';
import {
  buildShoeBoxBarcode,
  FOOTWEAR_ALL_SIZES,
  getSortedSizesForItem,
  isFootwearItem,
  translateFootwearGroup,
} from '../engine/footwearEngine';

interface BarcodeStickerModalProps {
  lang?: Language;
  firmName: string;
  items: InventoryItem[];
  initialItem?: InventoryItem | null;
  onClose: () => void;
}

export const BarcodeStickerModal: React.FC<BarcodeStickerModalProps> = ({
  lang = 'en',
  firmName,
  items,
  initialItem,
  onClose,
}) => {
  const activeItems = useMemo(() => items.filter((i) => !i.is_deleted), [items]);
  const defaultItem = initialItem ?? activeItems[0];
  const [selectedItemId, setSelectedItemId] = useState<string>(defaultItem?.id ?? '');
  const [stickerMode, setStickerMode] = useState<'standard' | 'shoebox'>(
    isFootwearItem(defaultItem) ? 'shoebox' : 'standard'
  );
  const [selectedSize, setSelectedSize] = useState<string>(() => {
    const sizes = getSortedSizesForItem(defaultItem);
    const inStock = sizes.find((sz) => (defaultItem?.sizeStock?.[sz] ?? 0) > 0);
    return inStock ?? sizes[0] ?? '8';
  });
  const [copies, setCopies] = useState<string>('6');
  const [columns, setColumns] = useState<'2' | '3' | '4'>('3');
  const [showMrp, setShowMrp] = useState<boolean>(true);
  const [showSellingRate, setShowSellingRate] = useState<boolean>(true);

  const selectedItem = activeItems.find((i) => i.id === selectedItemId) ?? activeItems[0];
  const itemSizes = useMemo(() => {
    const defined = getSortedSizesForItem(selectedItem);
    return defined.length > 0 ? defined : [...FOOTWEAR_ALL_SIZES];
  }, [selectedItem]);

  function handleItemChange(newId: string) {
    setSelectedItemId(newId);
    const nextItem = activeItems.find((i) => i.id === newId);
    if (nextItem) {
      if (isFootwearItem(nextItem)) {
        setStickerMode('shoebox');
        const sizes = getSortedSizesForItem(nextItem);
        const inStock = sizes.find((sz) => (nextItem.sizeStock?.[sz] ?? 0) > 0);
        setSelectedSize(inStock ?? sizes[0] ?? '8');
      } else {
        setStickerMode('standard');
      }
    }
  }

  const labelCount = Math.min(48, Math.max(1, Number(copies) || 1));
  const sellingRate = selectedItem?.retailRate || selectedItem?.wholesaleRate || 0;
  const mrpValue = selectedItem?.mrp || sellingRate;

  const renderedStickers = useMemo(() => {
    if (!selectedItem) return [];
    if (stickerMode === 'shoebox') {
      if (selectedSize === '__ALL__') {
        const availableSizes = getSortedSizesForItem(selectedItem);
        const targetSizes =
          availableSizes.filter((sz) => (selectedItem.sizeStock?.[sz] ?? 0) > 0).length > 0
            ? availableSizes.filter((sz) => (selectedItem.sizeStock?.[sz] ?? 0) > 0)
            : availableSizes.length > 0
              ? availableSizes
              : ['6', '7', '8', '9', '10'];
        const list: Array<{ key: string; size: string; barcodeText: string }> = [];
        for (const sz of targetSizes) {
          const perSizeCopies = Math.min(12, Math.max(1, Number(copies) || 1));
          const code = buildShoeBoxBarcode(selectedItem, sz);
          for (let c = 0; c < perSizeCopies; c++) {
            list.push({ key: `${sz}_${c}`, size: sz, barcodeText: code });
            if (list.length >= 48) break;
          }
          if (list.length >= 48) break;
        }
        return list;
      }
      const code = buildShoeBoxBarcode(selectedItem, selectedSize);
      return Array.from({ length: labelCount }).map((_, idx) => ({
        key: `${selectedSize}_${idx}`,
        size: selectedSize,
        barcodeText: code,
      }));
    }

    const stdCode =
      selectedItem.barcode?.trim() ||
      `890${selectedItem.id.replace(/[^0-9]/g, '').padEnd(8, '0').slice(0, 8)}`;
    return Array.from({ length: labelCount }).map((_, idx) => ({
      key: `std_${idx}`,
      size: '',
      barcodeText: stdCode,
    }));
  }, [selectedItem, stickerMode, selectedSize, labelCount, copies]);

  const codeCache = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildCode128Rects>>();
    for (const st of renderedStickers) {
      if (!map.has(st.barcodeText)) {
        map.set(st.barcodeText, buildCode128Rects(st.barcodeText));
      }
    }
    return map;
  }, [renderedStickers]);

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
      aria-label={tr(lang, 'Barcode Sticker Print Preview', 'बारकोड स्टीकर प्रिंट पूर्वावलोकन')}
    >
      <div className="bg-white border border-[#CBD5E1] rounded max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="no-print bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 font-bold">
            <Barcode className="w-4 h-4 text-amber-400" />
            <span>
              {stickerMode === 'shoebox'
                ? t(lang, 'fwShoeBoxSticker')
                : tr(lang, 'Barcode Sticker Print (Label Sheet)', 'बारकोड स्टीकर प्रिंट (लेबल शीट)')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded border border-slate-600 overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setStickerMode('standard')}
                className={`px-2.5 h-[26px] font-semibold ${
                  stickerMode === 'standard'
                    ? 'bg-white text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {tr(lang, 'Standard', 'सामान्य')}
              </button>
              <button
                type="button"
                onClick={() => setStickerMode('shoebox')}
                className={`px-2.5 h-[26px] font-semibold ${
                  stickerMode === 'shoebox'
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {t(lang, 'fwShoeBoxSticker')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="h-[28px] inline-flex items-center gap-1 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded"
            >
              <Printer className="w-3.5 h-3.5" />
              {tr(lang, 'Print Labels', 'लेबल प्रिंट करें')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr(lang, 'Close barcode sticker modal', 'बारकोड विंडो बंद करें')}
              className="p-1 text-slate-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Controls */}
        <div className="no-print px-4 py-2.5 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-end gap-3 text-xs">
          <div className="min-w-[200px] flex-1">
            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              {tr(lang, 'Select Item', 'आइटम चुनें')}
            </label>
            <select
              aria-label={tr(lang, 'Select item for barcode labels', 'बारकोड लेबल के लिए आइटम चुनें')}
              value={selectedItem?.id ?? ''}
              onChange={(e) => handleItemChange(e.target.value)}
              className="w-full h-[32px] px-2 border border-[#CBD5E1] rounded bg-white"
            >
              {activeItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.articleNo ? `[${it.articleNo}] ` : ''}
                  {lang === 'hi' ? it.nameHi : it.name}
                  {it.brand ? ` · ${it.brand}` : ''}
                </option>
              ))}
            </select>
          </div>

          {stickerMode === 'shoebox' && (
            <div className="w-36">
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {t(lang, 'fwSize')}
              </label>
              <select
                aria-label={t(lang, 'fwSize')}
                value={selectedSize}
                onChange={(e) => setSelectedSize(e.target.value)}
                className="w-full h-[32px] px-2 font-mono border border-[#CBD5E1] rounded bg-white"
              >
                <option value="__ALL__">
                  {tr(lang, 'All Sizes in Stock', 'उपलब्ध सभी साइज')}
                </option>
                {itemSizes.map((sz) => (
                  <option key={sz} value={sz}>
                    {t(lang, 'fwSize')} {sz}
                    {selectedItem?.sizeStock && selectedItem.sizeStock[sz] !== undefined
                      ? ` (${selectedItem.sizeStock[sz]})`
                      : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="w-24">
            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              {stickerMode === 'shoebox' && selectedSize === '__ALL__'
                ? tr(lang, 'Per Size', 'प्रति साइज')
                : tr(lang, 'Copies', 'प्रतियाँ')}
            </label>
            <input
              aria-label={tr(lang, 'Number of barcode copies', 'बारकोड प्रतियों की संख्या')}
              type="number"
              min="1"
              max="48"
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              className="w-full h-[32px] px-2 font-mono text-right border border-[#CBD5E1] rounded bg-white"
            />
          </div>

          <div className="w-36">
            <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
              {tr(lang, 'Labels / Row', 'प्रति पंक्ति लेबल')}
            </label>
            <select
              aria-label={tr(lang, 'Labels per row', 'प्रति पंक्ति लेबल')}
              value={columns}
              onChange={(e) => setColumns(e.target.value as '2' | '3' | '4')}
              className="w-full h-[32px] px-2 border border-[#CBD5E1] rounded bg-white"
            >
              <option value="2">{tr(lang, '2-Up (50×38mm)', '2-कॉलम (50×38 मिमी)')}</option>
              <option value="3">{tr(lang, '3-Up (38×25mm)', '3-कॉलम (38×25 मिमी)')}</option>
              <option value="4">{tr(lang, '4-Up Compact', '4-कॉलम छोटा')}</option>
            </select>
          </div>

          <label className="h-[32px] inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={showMrp} onChange={(e) => setShowMrp(e.target.checked)} />
            {tr(lang, 'Show MRP', 'एमआरपी दिखाएँ')}
          </label>
          <label className="h-[32px] inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showSellingRate}
              onChange={(e) => setShowSellingRate(e.target.checked)}
            />
            {tr(lang, 'Show Rate', 'भाव दिखाएँ')}
          </label>
        </div>

        {/* Printable Label Grid */}
        <div className="p-4 overflow-y-auto bg-white flex-1">
          {!selectedItem ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {tr(
                lang,
                'Add an inventory item first to generate barcode stickers.',
                'बारकोड स्टीकर बनाने के लिए पहले कोई स्टॉक आइटम जोड़ें।'
              )}
            </div>
          ) : (
            <div
              data-testid="barcode-sticker-grid"
              className={`grid ${gridClass} gap-3`}
            >
              {renderedStickers.map((st) => {
                const code128 = codeCache.get(st.barcodeText)!;
                if (stickerMode === 'shoebox') {
                  return (
                    <div
                      key={st.key}
                      className="border border-dashed border-slate-500 rounded p-2.5 flex flex-col justify-between bg-white text-left"
                    >
                      <div className="flex items-start justify-between gap-1 border-b border-slate-200 pb-1">
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-wide text-slate-700 truncate">
                            {firmName}
                          </div>
                          <div className="text-[11px] font-extrabold text-slate-950 truncate">
                            {selectedItem.brand || (lang === 'hi' ? selectedItem.nameHi : selectedItem.name)}
                          </div>
                        </div>
                        <div className="px-2 py-0.5 bg-[#0F172A] text-white rounded font-mono text-[11px] font-bold shrink-0">
                          {t(lang, 'fwSize')} {st.size}
                        </div>
                      </div>

                      <div className="mt-1 grid grid-cols-2 gap-x-2 text-[10px] text-slate-700">
                        <div className="truncate">
                          <span className="text-slate-500">{t(lang, 'fwArticleNo')}:</span>{' '}
                          <strong className="font-mono text-slate-900">
                            {selectedItem.articleNo || selectedItem.barcode}
                          </strong>
                        </div>
                        <div className="truncate text-right">
                          <span className="text-slate-500">{t(lang, 'fwColor')}:</span>{' '}
                          <strong className="text-slate-900">
                            {selectedItem.color || tr(lang, 'Std', 'सामान्य')}
                          </strong>
                        </div>
                        <div className="col-span-2 truncate text-slate-600 text-[9.5px]">
                          {lang === 'hi' ? selectedItem.nameHi : selectedItem.name}
                          {selectedItem.footwearGroup
                            ? ` · ${translateFootwearGroup(lang, selectedItem.footwearGroup)}`
                            : ''}
                        </div>
                      </div>

                      {/* Crisp Code128B SVG encoding articleNo-size */}
                      <div className="flex flex-col items-center my-1">
                        <svg
                          role="img"
                          aria-label={`${tr(lang, 'Barcode', 'बारकोड')} ${code128.text}`}
                          viewBox={`0 0 ${code128.viewBoxWidth} 40`}
                          className="w-full max-w-[190px] h-[38px]"
                          preserveAspectRatio="none"
                        >
                          <rect x={0} y={0} width={code128.viewBoxWidth} height={40} fill="#FFFFFF" />
                          {code128.rects.map((r, rIdx) => (
                            <rect
                              key={rIdx}
                              x={r.x}
                              y={2}
                              width={r.width}
                              height={36}
                              fill="#000000"
                            />
                          ))}
                        </svg>
                        <div className="font-mono text-[10px] font-bold tracking-widest text-slate-900">
                          {code128.text}
                        </div>
                      </div>

                      <div className="w-full pt-1 border-t border-slate-200 flex items-center justify-between text-[10.5px] font-mono">
                        {showMrp && (
                          <span className="text-slate-600">
                            {tr(lang, 'MRP:', 'एमआरपी:')} <strong>{formatINR(mrpValue, false)}</strong>
                          </span>
                        )}
                        {showSellingRate && (
                          <span className="font-bold text-slate-950 ml-auto">
                            {tr(lang, 'Rate:', 'भाव:')} {formatINR(sellingRate)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={st.key}
                    className="border border-dashed border-slate-400 rounded p-2.5 flex flex-col items-center justify-between text-center bg-white"
                  >
                    <div className="text-[10px] font-bold uppercase tracking-wide text-slate-700 truncate w-full">
                      {firmName}
                    </div>
                    <div className="text-[11px] font-bold text-slate-900 truncate w-full mt-0.5">
                      {lang === 'hi' ? selectedItem.nameHi : selectedItem.name}
                    </div>

                    {/* Crisp Code128B SVG */}
                    <svg
                      role="img"
                      aria-label={`${tr(lang, 'Barcode', 'बारकोड')} ${code128.text}`}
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
                          {tr(lang, 'MRP:', 'एमआरपी:')} <strong>{formatINR(mrpValue, false)}</strong>
                        </span>
                      )}
                      {showSellingRate && (
                        <span className="font-bold text-slate-950 ml-auto">
                          {tr(lang, 'Rate:', 'भाव:')} {formatINR(sellingRate)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

