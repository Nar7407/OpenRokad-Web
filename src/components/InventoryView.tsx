import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  Eye,
  EyeOff,
  Factory,
  GitMerge,
  Plus,
  Search,
  Table2,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import type {
  BomComponent,
  BomRecipe,
  Godown,
  InventoryItem,
  Language,
  ProductionRun,
  ShopMemberPermissions,
  StockTransfer,
  TaxSlab,
} from '../types/models';
import { computeStockValuation } from '../engine/accounting';
import {
  bulkSaveItems,
  executeBomProduction,
  executeStockTransfer,
  generateId,
  mergeDuplicateItems,
  saveBomRecipe,
  saveGodown,
  saveItem,
} from '../db/database';
import { formatINR, todayISO } from '../i18n/translations';
import { BarcodeStickerModal } from './BarcodeStickerModal';

interface InventoryViewProps {
  lang: Language;
  firmName?: string;
  items: InventoryItem[];
  godowns: Godown[];
  transfers: StockTransfer[];
  bomRecipes: BomRecipe[];
  productionRuns: ProductionRun[];
  permissions?: ShopMemberPermissions;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  lang,
  firmName = 'My Business',
  items,
  godowns,
  transfers,
  bomRecipes,
  productionRuns,
  permissions,
}) => {
  const canManageStock = permissions?.canManageStock !== false && permissions?.canEditPurchaseRate !== false;
  const activeItems = useMemo(() => items.filter((i) => !i.is_deleted), [items]);
  const activeGodowns = useMemo(() => godowns.filter((g) => !g.is_deleted), [godowns]);
  const defaultGodownId =
    activeGodowns.find((g) => g.isDefault)?.id ?? activeGodowns[0]?.id ?? 'gdw_main';

  const [subTab, setSubTab] = useState<'stock' | 'bulk_editor' | 'bom_production'>('stock');
  const [search, setSearch] = useState('');
  const [selectedGodownFilter, setSelectedGodownFilter] = useState('all');
  const [hideDeadStock, setHideDeadStock] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkGstRate, setBulkGstRate] = useState('12');
  const [bulkHsn, setBulkHsn] = useState('');
  const [bulkRatePercent, setBulkRatePercent] = useState('5');
  const [statusMsg, setStatusMsg] = useState('');

  // Modals
  const [showItemModal, setShowItemModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showGodownModal, setShowGodownModal] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [barcodeModalItem, setBarcodeModalItem] = useState<InventoryItem | null | undefined>(undefined);

  // Add Item fields
  const [name, setName] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [barcode, setBarcode] = useState('');
  const [hsnCode, setHsnCode] = useState('');
  const [itemGroup, setItemGroup] = useState('General');
  const [accountHead, setAccountHead] = useState('Trading Goods A/c');
  const [primaryUnit, setPrimaryUnit] = useState('PCS');
  const [secondaryUnit, setSecondaryUnit] = useState('PCS');
  const [conversionFactor, setConversionFactor] = useState('1');
  const [wholesaleRate, setWholesaleRate] = useState('');
  const [semiWholesaleRate, setSemiWholesaleRate] = useState('');
  const [retailRate, setRetailRate] = useState('');
  const [mrp, setMrp] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [gstPercent, setGstPercent] = useState('18');
  const [openingQty, setOpeningQty] = useState('0');
  const [trackSerials, setTrackSerials] = useState(false);
  const [isServiceItem, setIsServiceItem] = useState(false);
  const [isFixedAsset, setIsFixedAsset] = useState(false);
  const [enableTaxSlabs, setEnableTaxSlabs] = useState(false);
  const [slabThreshold, setSlabThreshold] = useState('1000');
  const [slabLowGst, setSlabLowGst] = useState('5');
  const [slabHighGst, setSlabHighGst] = useState('12');

  // Transfer fields
  const [trItemId, setTrItemId] = useState(activeItems[0]?.id ?? '');
  const [trFromGodown, setTrFromGodown] = useState(activeGodowns[0]?.id ?? '');
  const [trToGodown, setTrToGodown] = useState(activeGodowns[1]?.id ?? activeGodowns[0]?.id ?? '');
  const [trQty, setTrQty] = useState('50');
  const [trNotes, setTrNotes] = useState('');

  // Merge duplicate items
  const [mergeSrc, setMergeSrc] = useState('');
  const [mergeTgt, setMergeTgt] = useState('');

  // Godown add
  const [gdwName, setGdwName] = useState('');
  const [gdwLocation, setGdwLocation] = useState('');

  // BOM Production batch multiplier & Create BOM Recipe modal
  const [bomMultiplier, setBomMultiplier] = useState('2');
  const [showBomModal, setShowBomModal] = useState(false);
  const [bomName, setBomName] = useState('');
  const [bomFinishedItemId, setBomFinishedItemId] = useState('');
  const [bomFinishedQty, setBomFinishedQty] = useState('50');
  const [bomRawItemId, setBomRawItemId] = useState('');
  const [bomRawQty, setBomRawQty] = useState('1');
  const [bomRawList, setBomRawList] = useState<BomComponent[]>([]);

  const valuation = useMemo(() => computeStockValuation(activeItems), [activeItems]);
  const valMap = useMemo(
    () => new Map(valuation.itemValuations.map((v) => [v.itemId, v])),
    [valuation]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (hideDeadStock && it.isHiddenUnseasonable) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.nameHi.toLowerCase().includes(q) ||
        it.barcode.toLowerCase().includes(q) ||
        it.hsnCode.toLowerCase().includes(q) ||
        (it.itemGroup ?? '').toLowerCase().includes(q) ||
        (it.accountHead ?? '').toLowerCase().includes(q)
      );
    });
  }, [activeItems, search, hideDeadStock]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleBulkUpdateGstHsn() {
    const targets = activeItems.filter((i) => selectedIds.includes(i.id));
    if (targets.length === 0) {
      setStatusMsg('Select one or more items in Bulk Editor first.');
      return;
    }
    const updated = targets.map((it) => ({
      ...it,
      gstPercent: bulkGstRate !== '' ? Number(bulkGstRate) : it.gstPercent,
      hsnCode: bulkHsn.trim() ? bulkHsn.trim() : it.hsnCode,
    }));
    await bulkSaveItems(updated);
    setStatusMsg(`Bulk-updated GST/HSN on ${updated.length} items.`);
  }

  async function handleBulkRateIncrease() {
    const targets = activeItems.filter((i) => selectedIds.includes(i.id));
    const pct = Number(bulkRatePercent) || 0;
    if (targets.length === 0 || pct === 0) return;
    const mult = 1 + pct / 100;
    const updated = targets.map((it) => ({
      ...it,
      wholesaleRate: Math.round(it.wholesaleRate * mult * 100) / 100,
      retailRate: Math.round(it.retailRate * mult * 100) / 100,
    }));
    await bulkSaveItems(updated);
    setStatusMsg(`Adjusted Wholesale & Retail rates by ${pct > 0 ? '+' : ''}${pct}% for ${updated.length} items.`);
  }

  async function handleBulkDeleteUnused() {
    const unused = activeItems.filter((it) => {
      const qty = Object.values(it.godownStock).reduce((s, q) => s + q, 0);
      return qty === 0 && selectedIds.includes(it.id);
    });
    if (unused.length === 0) {
      setStatusMsg('Only selected zero-stock unused items are eligible for safe bulk delete.');
      return;
    }
    await bulkSaveItems(unused.map((it) => ({ ...it, is_deleted: true })));
    setSelectedIds([]);
    setStatusMsg(`Deleted ${unused.length} unused zero-stock items.`);
  }

  async function handleToggleUnseasonable(item: InventoryItem) {
    await saveItem({ ...item, isHiddenUnseasonable: !item.isHiddenUnseasonable });
  }

  async function handleSaveNewItem(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const qty = isServiceItem ? 0 : Number(openingQty) || 0;
    const retailNum = Number(retailRate) || Number(wholesaleRate) || 0;
    const mrpNum = Number(mrp) || Math.round(retailNum * 1.1 * 100) / 100;
    const thresholdNum = Math.max(1, Number(slabThreshold) || 1000);
    const taxSlabs: TaxSlab[] | undefined = enableTaxSlabs
      ? [
          { minRate: 0, maxRate: thresholdNum, gstPercent: Number(slabLowGst) || 5 },
          { minRate: thresholdNum + 0.01, maxRate: 99999999, gstPercent: Number(slabHighGst) || 12 },
        ]
      : undefined;
    await saveItem({
      id: generateId('itm'),
      name: name.trim(),
      nameHi: nameHi.trim() || name.trim(),
      barcode: barcode.trim() || `890${Date.now().toString().slice(-8)}`,
      hsnCode: hsnCode.trim() || (isServiceItem ? '9983' : '1006'),
      category: itemGroup,
      itemGroup,
      itemSubGroup: 'Standard',
      accountHead: isFixedAsset ? 'Fixed Assets A/c' : isServiceItem ? 'Service Income A/c' : accountHead,
      isHiddenUnseasonable: false,
      primaryUnit: (isServiceItem ? 'SRV' : primaryUnit).toUpperCase(),
      secondaryUnit: (isServiceItem ? 'SRV' : secondaryUnit).toUpperCase(),
      conversionFactor: Math.max(1, Number(conversionFactor) || 1),
      mrp: mrpNum,
      wholesaleRate: Number(wholesaleRate) || 0,
      semiWholesaleRate: Number(semiWholesaleRate) || Number(wholesaleRate) || 0,
      retailRate: retailNum,
      costPrice: Number(costPrice) || 0,
      marginPercent: 10,
      gstPercent: Number(gstPercent) || 0,
      cessPercent: 0,
      taxSlabs,
      trackSerials,
      isServiceItem,
      isFixedAsset,
      reorderLevel: isServiceItem || isFixedAsset ? 0 : 20,
      openingStock: qty,
      godownStock: { [defaultGodownId]: qty },
      batches: [],
      variants: [],
      updated_at: Date.now(),
    });
    setShowItemModal(false);
    setName('');
    setNameHi('');
    setBarcode('');
    setMrp('');
    setTrackSerials(false);
    setIsServiceItem(false);
    setIsFixedAsset(false);
    setEnableTaxSlabs(false);
    setStatusMsg(`Created item "${name.trim()}".`);
  }

  async function handleSaveNewBom(e: React.FormEvent) {
    e.preventDefault();
    const finItem = activeItems.find((i) => i.id === bomFinishedItemId);
    const materials: BomComponent[] = [...bomRawList];
    if (bomRawItemId && Number(bomRawQty) > 0 && !materials.some((m) => m.itemId === bomRawItemId)) {
      const rm = activeItems.find((i) => i.id === bomRawItemId);
      if (rm) {
        materials.push({
          itemId: rm.id,
          itemName: rm.name,
          qtyPerBatch: Number(bomRawQty) || 1,
          unit: rm.secondaryUnit || rm.primaryUnit,
        });
      }
    }
    if (!bomName.trim() || !finItem || materials.length === 0) {
      setStatusMsg('Enter recipe name, finished item, and at least one raw material.');
      return;
    }
    await saveBomRecipe({
      id: generateId('bom'),
      name: bomName.trim(),
      finishedItemId: finItem.id,
      finishedItemName: finItem.name,
      finishedQtyPerBatch: Math.max(0.01, Number(bomFinishedQty) || 1),
      rawMaterials: materials,
      updated_at: Date.now(),
    });
    setShowBomModal(false);
    setBomName('');
    setBomRawList([]);
    setStatusMsg(`Created BOM recipe "${bomName.trim()}".`);
  }

  return (
    <div className="space-y-2.5">
      {/* Dense Valuation Header */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Total Stock Value (FIFO)</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {formatINR(valuation.totalFifoValue)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Net Purchase Value</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {formatINR(valuation.totalNetPurchaseValue)}
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Active SKUs / Godowns</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {activeItems.length} Items · {activeGodowns.length} Godowns
          </div>
        </div>
        <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2">
          <div className="text-[11px] text-slate-500">Hidden Unseasonable / Dead</div>
          <div className="text-base font-bold font-mono tabular-nums text-amber-700">
            {activeItems.filter((i) => i.isHiddenUnseasonable).length} Hidden
          </div>
        </div>
      </div>

      {/* Sub-Tabs & Action Toolbar */}
      <div className="bg-white border border-[#CBD5E1] rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[#CBD5E1] rounded overflow-hidden bg-slate-100" role="tablist">
            {(
              [
                ['stock', 'Stock Register', true],
                ['bulk_editor', 'Bulk Multi-Edit', canManageStock],
                ['bom_production', 'Auto Production (BOM)', canManageStock],
              ] as const
            ).map(([k, lbl, allowed]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={subTab === k}
                disabled={!allowed}
                onClick={() => {
                  if (!allowed) {
                    setStatusMsg('Rate editing and BOM production are restricted for your role.');
                    return;
                  }
                  setSubTab(k);
                }}
                className={`h-[30px] px-2.5 text-xs font-semibold border-r last:border-r-0 border-[#CBD5E1] whitespace-nowrap ${
                  !allowed
                    ? 'text-slate-400 bg-slate-100 cursor-not-allowed'
                    : subTab === k
                    ? 'bg-[#0F172A] text-white'
                    : 'text-slate-700 hover:bg-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {subTab === 'stock' && (
            <>
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Item, HSN, group..."
                  className="w-full h-[30px] pl-8 pr-2 text-xs bg-white border border-[#CBD5E1] rounded"
                />
              </div>
              <select
                value={selectedGodownFilter}
                onChange={(e) => setSelectedGodownFilter(e.target.value)}
                className="h-[30px] px-2 text-xs bg-white border border-[#CBD5E1] rounded"
              >
                <option value="all">All Godowns</option>
                {activeGodowns.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hideDeadStock}
                  onChange={(e) => setHideDeadStock(e.target.checked)}
                />
                Hide Unseasonable
              </label>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!canManageStock ? (
            <span className="h-[30px] inline-flex items-center px-2.5 text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded">
              Stock Check Only (Purchase Rates Locked)
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setBarcodeModalItem(activeItems[0] ?? null)}
                className="h-[30px] inline-flex items-center gap-1 px-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100"
              >
                <Barcode className="w-3.5 h-3.5" />
                Barcode Stickers
              </button>
              <button
                type="button"
                onClick={() => setShowGodownModal(true)}
                className="h-[30px] inline-flex items-center gap-1 px-2 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50"
              >
                <Warehouse className="w-3.5 h-3.5" />
                Godown
              </button>
              <button
                type="button"
                onClick={() => {
                  setTrItemId(activeItems[0]?.id ?? '');
                  setTrFromGodown(activeGodowns[0]?.id ?? '');
                  setTrToGodown(activeGodowns[1]?.id ?? activeGodowns[0]?.id ?? '');
                  setShowTransferModal(true);
                }}
                className="h-[30px] inline-flex items-center gap-1 px-2 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Transfer
              </button>
              <button
                type="button"
                onClick={() => {
                  setMergeSrc(activeItems[0]?.id ?? '');
                  setMergeTgt(activeItems[1]?.id ?? '');
                  setShowMergeModal(true);
                }}
                className="h-[30px] inline-flex items-center gap-1 px-2 text-xs font-medium text-slate-700 bg-white border border-[#CBD5E1] rounded hover:bg-slate-50"
              >
                <GitMerge className="w-3.5 h-3.5" />
                Merge
              </button>
              <button
                type="button"
                onClick={() => setShowItemModal(true)}
                className="h-[30px] inline-flex items-center gap-1 px-3 text-xs font-semibold text-white bg-[#0F172A] rounded hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                New Item
              </button>
            </>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="bg-[#ECFDF5] border border-emerald-200 text-[#047857] px-3 py-1.5 rounded text-xs font-medium">
          {statusMsg}
        </div>
      )}

      {/* SUBTAB 1: DENSE STOCK REGISTER */}
      {subTab === 'stock' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs min-w-[960px]">
              <thead>
                <tr className="bg-[#0F172A] text-slate-100 h-[34px] text-[11px] font-semibold">
                  <th className="px-3 border-r border-slate-700">Item Name / Barcode / HSN</th>
                  <th className="px-2 border-r border-slate-700">Group · Account Head</th>
                  <th className="px-2 border-r border-slate-700">Units</th>
                  <th className="px-2 text-right border-r border-slate-700">Whsl / Semi / Retail</th>
                  <th className="px-2 text-right border-r border-slate-700">GST %</th>
                  <th className="px-2 text-right border-r border-slate-700">Stock Qty</th>
                  <th className="px-2 text-right border-r border-slate-700">FIFO Value</th>
                  <th className="px-2 text-center">Seasonality</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredItems.map((it) => {
                  const qty =
                    selectedGodownFilter === 'all'
                      ? Object.values(it.godownStock).reduce((s, q) => s + q, 0)
                      : it.godownStock[selectedGodownFilter] ?? 0;
                  const val = valMap.get(it.id);
                  return (
                    <tr
                      key={it.id}
                      className={`h-[36px] hover:bg-amber-50/30 ${it.isHiddenUnseasonable ? 'opacity-55 bg-slate-50' : ''}`}
                    >
                      <td className="px-3 border-r border-slate-200">
                        <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1">
                          <span>{lang === 'hi' ? it.nameHi : it.name}</span>
                          {it.trackSerials && (
                            <span className="px-1 py-0.2 bg-amber-50 border border-amber-300 text-amber-900 rounded text-[9.5px] font-mono">
                              IMEI/SN
                            </span>
                          )}
                          {it.isServiceItem && (
                            <span className="px-1 py-0.2 bg-slate-100 border border-slate-300 text-slate-700 rounded text-[9.5px] font-mono">
                              SERVICE
                            </span>
                          )}
                          {it.isFixedAsset && (
                            <span className="px-1 py-0.2 bg-indigo-50 border border-indigo-200 text-indigo-800 rounded text-[9.5px] font-mono">
                              ASSET
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-500">
                          HSN {it.hsnCode} · {it.barcode}
                        </div>
                      </td>
                      <td className="px-2 border-r border-slate-200 text-slate-600">
                        {it.itemGroup || it.category} ·{' '}
                        <span className="font-medium text-slate-800">{it.accountHead || 'Goods A/c'}</span>
                      </td>
                      <td className="px-2 font-mono text-[11px] border-r border-slate-200">
                        {it.isServiceItem
                          ? 'Service (No Stock)'
                          : `1 ${it.primaryUnit} = ${it.conversionFactor} ${it.secondaryUnit}`}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatINR(it.wholesaleRate, false)} /{' '}
                        {formatINR(it.semiWholesaleRate ?? it.wholesaleRate, false)} /{' '}
                        {formatINR(it.retailRate, false)}
                      </td>
                      <td className="px-2 text-right font-mono tabular-nums border-r border-slate-200">
                        {it.taxSlabs && it.taxSlabs.length > 0 ? (
                          <span title="Rate-Slab GST active">
                            Slab ({it.taxSlabs.map((s) => `${s.gstPercent}%`).join('/')})
                          </span>
                        ) : (
                          <>
                            {it.gstPercent}%{it.cessPercent > 0 ? `+${it.cessPercent}%` : ''}
                          </>
                        )}
                      </td>
                      <td className="px-2 text-right font-mono font-bold tabular-nums border-r border-slate-200">
                        <span className={qty < 0 ? 'text-[#B91C1C]' : qty <= it.reorderLevel ? 'text-amber-700' : 'text-slate-900'}>
                          {qty} {it.secondaryUnit}
                        </span>
                        {qty < 0 && <AlertTriangle className="w-3 h-3 inline ml-1 text-[#B91C1C]" />}
                      </td>
                      <td className="px-2 text-right font-mono font-semibold tabular-nums border-r border-slate-200">
                        {formatINR(val?.fifoValue ?? 0)}
                      </td>
                      <td className="px-2 text-center whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => setBarcodeModalItem(it)}
                          title="Print Code128 Barcode Stickers"
                          aria-label={`Print barcode stickers for ${it.name}`}
                          className="h-[24px] inline-flex items-center gap-1 px-1.5 border border-amber-300 bg-amber-50 text-amber-900 rounded text-[10.5px] font-semibold hover:bg-amber-100"
                        >
                          <Barcode className="w-3 h-3" />
                          Labels
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleUnseasonable(it)}
                          title="Hide/Unhide unseasonable stock from billing dropdown"
                          className="h-[24px] inline-flex items-center gap-1 px-1.5 border border-[#CBD5E1] rounded bg-white text-[10.5px]"
                        >
                          {it.isHiddenUnseasonable ? <EyeOff className="w-3 h-3 text-amber-700" /> : <Eye className="w-3 h-3 text-[#047857]" />}
                          {it.isHiddenUnseasonable ? 'Hidden' : 'Active'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: SPREADSHEET BULK MULTI-EDIT & ONE-CLICK BULK UPDATES */}
      {subTab === 'bulk_editor' && (
        <div className="bg-white border border-[#CBD5E1] rounded overflow-hidden">
          <div className="p-2.5 bg-slate-50 border-b border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Table2 className="w-4 h-4 text-slate-700" />
              <span className="font-bold text-slate-900">
                Power Bulk Editor ({selectedIds.length} selected)
              </span>
              <input
                type="number"
                value={bulkGstRate}
                onChange={(e) => setBulkGstRate(e.target.value)}
                placeholder="GST%"
                className="w-16 h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
              />
              <input
                value={bulkHsn}
                onChange={(e) => setBulkHsn(e.target.value)}
                placeholder="New HSN"
                className="w-24 h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
              />
              <button
                type="button"
                onClick={() => void handleBulkUpdateGstHsn()}
                className="h-[30px] px-2.5 bg-[#0F172A] text-white font-semibold rounded"
              >
                Bulk Apply GST/HSN
              </button>
              <span className="text-slate-300">|</span>
              <input
                type="number"
                value={bulkRatePercent}
                onChange={(e) => setBulkRatePercent(e.target.value)}
                className="w-16 h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
              />
              <button
                type="button"
                onClick={() => void handleBulkRateIncrease()}
                className="h-[30px] px-2.5 bg-amber-600 text-white font-semibold rounded"
              >
                Adjust Rates %
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleBulkDeleteUnused()}
              className="h-[30px] inline-flex items-center gap-1 px-2.5 bg-[#FEF2F2] text-[#B91C1C] border border-red-200 font-semibold rounded"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Unused Zero-Stock
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-[#CBD5E1] h-[32px] font-semibold text-slate-700">
                  <th className="px-2 w-[36px] text-center">
                    <input
                      type="checkbox"
                      aria-label="Select all items"
                      checked={selectedIds.length === activeItems.length && activeItems.length > 0}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? activeItems.map((i) => i.id) : [])
                      }
                    />
                  </th>
                  <th className="px-2">Item Name</th>
                  <th className="px-2 w-[90px]">HSN</th>
                  <th className="px-2 w-[75px]">GST %</th>
                  <th className="px-2 w-[105px]">Wholesale ₹</th>
                  <th className="px-2 w-[105px]">Retail ₹</th>
                  <th className="px-2 w-[130px]">Account Head</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {activeItems.map((it) => (
                  <tr key={it.id} className="h-[36px]">
                    <td className="px-2 text-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(it.id)}
                        onChange={() => toggleSelect(it.id)}
                      />
                    </td>
                    <td className="px-2 font-medium text-slate-900">{it.name}</td>
                    <td className="p-1">
                      <input
                        defaultValue={it.hsnCode}
                        onBlur={(e) => void saveItem({ ...it, hsnCode: e.target.value })}
                        className="w-full h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded"
                      />
                    </td>
                    <td className="p-1">
                      <input
                        type="number"
                        defaultValue={it.gstPercent}
                        onBlur={(e) =>
                          void saveItem({ ...it, gstPercent: Number(e.target.value) || 0 })
                        }
                        className="w-full h-[30px] px-1.5 font-mono text-right border border-[#CBD5E1] rounded"
                      />
                    </td>
                    <td className="p-1">
                      <input
                        type="number"
                        defaultValue={it.wholesaleRate}
                        onBlur={(e) =>
                          void saveItem({ ...it, wholesaleRate: Number(e.target.value) || 0 })
                        }
                        className="w-full h-[30px] px-1.5 font-mono text-right border border-[#CBD5E1] rounded"
                      />
                    </td>
                    <td className="p-1">
                      <input
                        type="number"
                        defaultValue={it.retailRate}
                        onBlur={(e) =>
                          void saveItem({ ...it, retailRate: Number(e.target.value) || 0 })
                        }
                        className="w-full h-[30px] px-1.5 font-mono text-right border border-[#CBD5E1] rounded"
                      />
                    </td>
                    <td className="p-1">
                      <input
                        defaultValue={it.accountHead || 'Goods A/c'}
                        onBlur={(e) => void saveItem({ ...it, accountHead: e.target.value })}
                        className="w-full h-[30px] px-1.5 border border-[#CBD5E1] rounded"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3: AUTO PRODUCTION (BOM / MANUFACTURING) */}
      {subTab === 'bom_production' && (
        <div className="bg-white border border-[#CBD5E1] rounded p-3 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Factory className="w-4 h-4 text-amber-600" />
              Auto Production / Bill of Materials (Raw Materials → Finished Goods &amp; By-Products)
            </div>
            <div className="flex items-center gap-2">
              <label className="text-slate-600">Batch Multiplier:</label>
              <input
                type="number"
                min="1"
                value={bomMultiplier}
                onChange={(e) => setBomMultiplier(e.target.value)}
                className="w-16 h-[30px] px-2 font-mono text-right border border-[#CBD5E1] rounded"
              />
              <button
                type="button"
                onClick={() => {
                  setBomFinishedItemId(activeItems[0]?.id ?? '');
                  setBomRawItemId(activeItems[1]?.id ?? activeItems[0]?.id ?? '');
                  setBomRawList([]);
                  setShowBomModal(true);
                }}
                className="h-[30px] inline-flex items-center gap-1 px-2.5 bg-[#0F172A] hover:bg-slate-800 text-white font-semibold rounded whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New BOM Recipe
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {bomRecipes.filter((b) => !b.is_deleted).length === 0 ? (
              <div className="border border-dashed border-[#CBD5E1] rounded p-5 text-center text-slate-500">
                No BOM recipes yet. Click <strong>+ New BOM Recipe</strong> to define bulk-to-retail repacking or manufacturing formulas.
              </div>
            ) : (
              bomRecipes.filter((b) => !b.is_deleted).map((bom) => (
                <div key={bom.id} className="border border-[#CBD5E1] rounded p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="font-bold text-slate-900">{bom.name}</div>
                    <div className="text-slate-600">
                      Consumes:{' '}
                      {bom.rawMaterials
                        .map((rm) => `${rm.qtyPerBatch * (Number(bomMultiplier) || 1)} ${rm.unit} ${rm.itemName}`)
                        .join(' + ')}
                    </div>
                    <div className="font-semibold text-[#047857]">
                      Produces: {bom.finishedQtyPerBatch * (Number(bomMultiplier) || 1)} units {bom.finishedItemName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const mult = Math.max(1, Number(bomMultiplier) || 1);
                      await executeBomProduction(
                        bom,
                        mult,
                        defaultGodownId,
                        todayISO(),
                        `Auto-BOM run (${mult}x batches)`
                      );
                      setStatusMsg(`Executed BOM "${bom.name}" (${mult}x batches). Raw materials deducted & finished stock added.`);
                    }}
                    className="h-[34px] px-3 bg-[#047857] hover:bg-emerald-800 text-white font-semibold rounded whitespace-nowrap"
                  >
                    Run Production Batch
                  </button>
                </div>
              ))
            )}
          </div>

          {productionRuns.length > 0 && (
            <div className="border-t border-slate-200 pt-2">
              <div className="font-semibold text-slate-700 mb-1">Completed Production Runs</div>
              {productionRuns.slice(0, 5).map((run) => (
                <div key={run.id} className="py-1 flex justify-between font-mono text-[11px] border-b border-slate-100">
                  <span className="font-sans">{run.bomName}</span>
                  <span>+{run.finishedQtyProduced} Finished ({run.date})</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}



      {/* Recent Transfers Log */}
      {subTab === 'stock' && transfers.length > 0 && (
        <div className="bg-white border border-[#CBD5E1] rounded p-2.5 text-xs">
          <div className="font-bold text-slate-800 mb-1">Recent Godown Stock Transfers</div>
          {transfers.slice(0, 4).map((tr) => (
            <div key={tr.id} className="py-1 flex justify-between border-t border-slate-100">
              <span>{tr.itemName} ({tr.notes || 'Transfer'})</span>
              <span className="font-mono">{tr.qty} {tr.unitLabel} · {tr.date}</span>
            </div>
          ))}
        </div>
      )}

      {/* Modals: New Item, Godown Transfer, Merge Duplicate Items, Add Godown */}
      {showItemModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-lg w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>New Inventory Item</span>
              <button type="button" onClick={() => setShowItemModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveNewItem} className="p-4 grid grid-cols-2 gap-2.5 text-xs">
              <div><label className="block text-[11px] text-slate-600">Name (English)*</label><input aria-label="Item Name English" required value={name} onChange={(e) => setName(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" /></div>
              <div><label className="block text-[11px] text-slate-600">Name (हिन्दी)</label><input aria-label="Item Name Hindi" value={nameHi} onChange={(e) => setNameHi(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" /></div>
              <div><label className="block text-[11px] text-slate-600">Barcode (EAN / Code128)</label><input aria-label="Item Barcode" value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Auto-generated if blank" className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded" /></div>
              <div><label className="block text-[11px] text-slate-600">HSN Code</label><input aria-label="HSN Code" value={hsnCode} onChange={(e) => setHsnCode(e.target.value)} className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded" /></div>
              <div><label className="block text-[11px] text-slate-600">Broad Account Head</label><input value={accountHead} onChange={(e) => setAccountHead(e.target.value)} placeholder="e.g. Rice A/c" className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" /></div>
              <div><label className="block text-[11px] text-slate-600">Item Group</label><input value={itemGroup} onChange={(e) => setItemGroup(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" /></div>
              <div className="grid grid-cols-3 gap-1">
                <div><label className="block text-[10px] text-slate-600">Pri Unit</label><input value={primaryUnit} onChange={(e) => setPrimaryUnit(e.target.value)} className="w-full h-[34px] px-1.5 border border-[#CBD5E1] rounded" /></div>
                <div><label className="block text-[10px] text-slate-600">Sec Unit</label><input value={secondaryUnit} onChange={(e) => setSecondaryUnit(e.target.value)} className="w-full h-[34px] px-1.5 border border-[#CBD5E1] rounded" /></div>
                <div><label className="block text-[10px] text-slate-600">Factor</label><input type="number" value={conversionFactor} onChange={(e) => setConversionFactor(e.target.value)} className="w-full h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" /></div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600">Whsl / Retail / MRP ₹</label>
                <div className="grid grid-cols-3 gap-1">
                  <input aria-label="Wholesale Rate" type="number" placeholder="Whsl" value={wholesaleRate} onChange={(e) => setWholesaleRate(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" />
                  <input aria-label="Retail Rate" type="number" placeholder="Retail" value={retailRate} onChange={(e) => setRetailRate(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" />
                  <input aria-label="MRP" type="number" placeholder="MRP" value={mrp} onChange={(e) => setMrp(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" />
                </div>
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] text-slate-600">Semi-Whsl ₹ / Cost ₹ / GST % / Open Qty</label>
                <div className="grid grid-cols-4 gap-1.5">
                  <input type="number" placeholder="Semi" value={semiWholesaleRate} onChange={(e) => setSemiWholesaleRate(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" />
                  <input aria-label="Cost Price" type="number" placeholder="Cost" value={costPrice} onChange={(e) => setCostPrice(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" />
                  <input aria-label="GST Percent" type="number" placeholder="GST%" value={gstPercent} onChange={(e) => setGstPercent(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded" />
                  <input aria-label="Opening Stock Qty" type="number" placeholder="Open Qty" disabled={isServiceItem} value={isServiceItem ? '0' : openingQty} onChange={(e) => setOpeningQty(e.target.value)} className="h-[34px] px-1.5 font-mono border border-[#CBD5E1] rounded disabled:bg-slate-100" />
                </div>
              </div>

              {/* Advanced Ezy Rokad Gold Item Flags */}
              <div className="col-span-2 bg-slate-50 border border-slate-200 rounded p-2 space-y-2">
                <div className="flex flex-wrap items-center gap-4 text-[11.5px] font-medium text-slate-800">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={trackSerials}
                      onChange={(e) => setTrackSerials(e.target.checked)}
                    />
                    Track IMEI / Serial Nos
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isServiceItem}
                      onChange={(e) => {
                        setIsServiceItem(e.target.checked);
                        if (e.target.checked) setIsFixedAsset(false);
                      }}
                    />
                    Service Item (No Stock)
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isFixedAsset}
                      onChange={(e) => {
                        setIsFixedAsset(e.target.checked);
                        if (e.target.checked) setIsServiceItem(false);
                      }}
                    />
                    Fixed Asset (Capital A/c)
                  </label>
                </div>

                <div className="border-t border-slate-200 pt-1.5">
                  <label className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableTaxSlabs}
                      onChange={(e) => setEnableTaxSlabs(e.target.checked)}
                    />
                    Enable Rate-Slab GST (e.g. Apparel/Footwear: ≤ ₹1000 @ 5%, &gt; ₹1000 @ 12%)
                  </label>
                  {enableTaxSlabs && (
                    <div className="grid grid-cols-3 gap-1.5 mt-1.5">
                      <div>
                        <label className="block text-[10px] text-slate-500">Rate Threshold ₹</label>
                        <input
                          aria-label="Slab Rate Threshold"
                          type="number"
                          value={slabThreshold}
                          onChange={(e) => setSlabThreshold(e.target.value)}
                          className="w-full h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500">GST% ≤ Threshold</label>
                        <input
                          aria-label="Low Slab GST Percent"
                          type="number"
                          value={slabLowGst}
                          onChange={(e) => setSlabLowGst(e.target.value)}
                          className="w-full h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500">GST% &gt; Threshold</label>
                        <input
                          aria-label="High Slab GST Percent"
                          type="number"
                          value={slabHighGst}
                          onChange={(e) => setSlabHighGst(e.target.value)}
                          className="w-full h-[30px] px-1.5 font-mono border border-[#CBD5E1] rounded bg-white"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowItemModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">Cancel</button>
                <button type="submit" className="h-[32px] px-4 bg-[#0F172A] text-white font-semibold rounded">Save Item</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showBomModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-lg w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>Create Auto-Production (BOM) Recipe</span>
              <button type="button" onClick={() => setShowBomModal(false)} aria-label="Close BOM modal"><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveNewBom} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Recipe Name *</label>
                <input
                  required
                  aria-label="BOM Recipe Name"
                  value={bomName}
                  onChange={(e) => setBomName(e.target.value)}
                  placeholder="e.g. Repack 50kg Rice Bag into 1kg Pouches"
                  className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Finished Item Produced *</label>
                  <select
                    aria-label="Finished Item"
                    value={bomFinishedItemId}
                    onChange={(e) => setBomFinishedItemId(e.target.value)}
                    className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white"
                  >
                    {activeItems.map((it) => (
                      <option key={it.id} value={it.id}>{it.name} ({it.secondaryUnit})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Finished Qty / Batch</label>
                  <input
                    aria-label="Finished Qty Per Batch"
                    type="number"
                    step="0.01"
                    value={bomFinishedQty}
                    onChange={(e) => setBomFinishedQty(e.target.value)}
                    className="w-full h-[34px] px-2 font-mono text-right border border-[#CBD5E1] rounded"
                  />
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded p-2.5 space-y-2">
                <div className="text-[11px] font-semibold text-slate-700">Raw Material Consumed per Batch</div>
                <div className="grid grid-cols-12 gap-1.5 items-end">
                  <select
                    aria-label="Raw Material Item"
                    value={bomRawItemId}
                    onChange={(e) => setBomRawItemId(e.target.value)}
                    className="col-span-7 h-[32px] px-2 border border-[#CBD5E1] rounded bg-white"
                  >
                    {activeItems.map((it) => (
                      <option key={it.id} value={it.id}>{it.name} ({it.secondaryUnit})</option>
                    ))}
                  </select>
                  <input
                    aria-label="Raw Material Qty"
                    type="number"
                    step="0.01"
                    value={bomRawQty}
                    onChange={(e) => setBomRawQty(e.target.value)}
                    className="col-span-3 h-[32px] px-2 font-mono text-right border border-[#CBD5E1] rounded bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const rm = activeItems.find((i) => i.id === bomRawItemId);
                      if (!rm || Number(bomRawQty) <= 0) return;
                      setBomRawList((prev) => [
                        ...prev.filter((x) => x.itemId !== rm.id),
                        {
                          itemId: rm.id,
                          itemName: rm.name,
                          qtyPerBatch: Number(bomRawQty) || 1,
                          unit: rm.secondaryUnit || rm.primaryUnit,
                        },
                      ]);
                    }}
                    className="col-span-2 h-[32px] bg-slate-800 text-white rounded font-semibold"
                  >
                    + Add
                  </button>
                </div>
                {bomRawList.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {bomRawList.map((rm) => (
                      <div key={rm.itemId} className="flex items-center justify-between bg-white border border-slate-200 rounded px-2 py-1 text-[11px]">
                        <span>{rm.itemName}</span>
                        <span className="font-mono font-semibold">{rm.qtyPerBatch} {rm.unit}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button type="button" onClick={() => setShowBomModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">Cancel</button>
                <button type="submit" className="h-[32px] px-4 bg-[#0F172A] text-white font-semibold rounded">Save BOM Recipe</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showTransferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-md w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>Multi-Godown Stock Transfer</span>
              <button type="button" onClick={() => setShowTransferModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const it = activeItems.find((i) => i.id === trItemId);
                if (!it || trFromGodown === trToGodown) return;
                await executeStockTransfer({
                  id: generateId('trf'),
                  date: todayISO(),
                  itemId: it.id,
                  itemName: it.name,
                  fromGodownId: trFromGodown,
                  toGodownId: trToGodown,
                  qty: Number(trQty) || 0,
                  unitLabel: it.secondaryUnit,
                  notes: trNotes,
                  updated_at: Date.now(),
                });
                setShowTransferModal(false);
                setStatusMsg(`Transferred ${trQty} ${it.secondaryUnit} of ${it.name}.`);
              }}
              className="p-4 space-y-2.5 text-xs"
            >
              <select value={trItemId} onChange={(e) => setTrItemId(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                {activeItems.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select value={trFromGodown} onChange={(e) => setTrFromGodown(e.target.value)} className="h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                  {activeGodowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <select value={trToGodown} onChange={(e) => setTrToGodown(e.target.value)} className="h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                  {activeGodowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
              <input type="number" value={trQty} onChange={(e) => setTrQty(e.target.value)} placeholder="Qty" className="w-full h-[34px] px-2 font-mono border border-[#CBD5E1] rounded" />
              <input value={trNotes} onChange={(e) => setTrNotes(e.target.value)} placeholder="Transfer notes" className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowTransferModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">Cancel</button>
                <button type="submit" className="h-[32px] px-3 bg-[#0F172A] text-white font-semibold rounded">Transfer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showMergeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-md w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>Merge Duplicate Inventory Items</span>
              <button type="button" onClick={() => setShowMergeModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Duplicate Item (Merge From)</label>
                <select value={mergeSrc} onChange={(e) => setMergeSrc(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                  {activeItems.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">Primary Item (Consolidate Into)</label>
                <select value={mergeTgt} onChange={(e) => setMergeTgt(e.target.value)} className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded bg-white">
                  {activeItems.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowMergeModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">Cancel</button>
                <button
                  type="button"
                  onClick={async () => {
                    if (mergeSrc && mergeTgt && mergeSrc !== mergeTgt) {
                      await mergeDuplicateItems(mergeSrc, mergeTgt);
                      setShowMergeModal(false);
                      setStatusMsg('Duplicate items merged and godown stock consolidated.');
                    }
                  }}
                  className="h-[32px] px-3 bg-[#B91C1C] text-white font-semibold rounded"
                >
                  Merge Items
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showGodownModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#CBD5E1] rounded max-w-sm w-full overflow-hidden">
            <div className="bg-[#0F172A] text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span>Add Godown</span>
              <button type="button" onClick={() => setShowGodownModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!gdwName.trim()) return;
                await saveGodown({
                  id: generateId('gdw'),
                  name: gdwName.trim(),
                  nameHi: gdwName.trim(),
                  location: gdwLocation.trim() || 'Shop',
                  isDefault: false,
                  updated_at: Date.now(),
                });
                setShowGodownModal(false);
                setGdwName('');
              }}
              className="p-4 space-y-2.5 text-xs"
            >
              <input required value={gdwName} onChange={(e) => setGdwName(e.target.value)} placeholder="Godown Name*" className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" />
              <input value={gdwLocation} onChange={(e) => setGdwLocation(e.target.value)} placeholder="Location" className="w-full h-[34px] px-2 border border-[#CBD5E1] rounded" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowGodownModal(false)} className="h-[32px] px-3 border border-[#CBD5E1] rounded">Cancel</button>
                <button type="submit" className="h-[32px] px-3 bg-[#0F172A] text-white font-semibold rounded">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {barcodeModalItem !== undefined && (
        <BarcodeStickerModal
          firmName={firmName}
          items={activeItems}
          initialItem={barcodeModalItem}
          onClose={() => setBarcodeModalItem(undefined)}
        />
      )}
    </div>
  );
};
