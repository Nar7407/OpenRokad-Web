import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  FileSpreadsheet,
  Package,
  Printer,
  Receipt,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  InventoryItem,
  Invoice,
  Language,
  Party,
  RokadEntry,
  UchantiEntry,
} from '../types/models';
import {
  formatINR,
  tr,
  translatePaymentMode,
  translateSystemAccount,
  translateUnit,
} from '../i18n/translations';
import type { BahiPrintFormat } from './BahiPrintModal';

export interface CommandPaletteAction {
  id: string;
  group: 'quick' | 'party' | 'item' | 'invoice' | 'rokad';
  groupLabel: string;
  title: string;
  subtitle: string;
  badge?: string;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  lang: Language;
  parties: Party[];
  partyBalances: Record<string, number>;
  items: InventoryItem[];
  invoices: Invoice[];
  rokadEntries: RokadEntry[];
  uchantiEntries: UchantiEntry[];
  onClose: () => void;
  onNavigate: (tab: string) => void;
  onOpenQuickParty: () => void;
  onOpenBahiPrint: (format: BahiPrintFormat) => void;
  onOpenHealthDrawer: () => void;
  onOpenInvoicePrint: (inv: Invoice) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  lang,
  parties,
  partyBalances,
  items,
  invoices,
  rokadEntries,
  uchantiEntries,
  onClose,
  onNavigate,
  onOpenQuickParty,
  onOpenBahiPrint,
  onOpenHealthDrawer,
  onOpenInvoicePrint,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const allEntries = useMemo<CommandPaletteAction[]>(() => {
    const grpQuick = tr(lang, 'Quick Action', 'त्वरित कार्य');
    const grpParty = tr(lang, 'Party / Khata', 'पार्टी / खाता');
    const grpItem = tr(lang, 'Inventory Item', 'स्टॉक आइटम');
    const grpBill = tr(lang, 'Bill / Invoice', 'बिल / बीजक');
    const grpRokad = tr(lang, 'Rokad & Uchanti', 'रोकड़ व उचंती');

    const quick: CommandPaletteAction[] = [
      {
        id: 'qa_sale',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'New Sale Invoice', 'नया बिक्री बिल'),
        subtitle: tr(lang, 'Open high-speed GST / Wholesale POS billing grid', 'तेज़ जीएसटी / थोक बिक्री बिलिंग स्क्रीन खोलें'),
        badge: 'F2',
        onSelect: () => onNavigate('sale'),
      },
      {
        id: 'qa_purchase',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'New Purchase Bill', 'नया खरीद बिल'),
        subtitle: tr(lang, 'Enter supplier inward bill & update godown stock', 'सप्लायर खरीद बिल दर्ज करें व गोदाम स्टॉक अपडेट करें'),
        badge: 'F3',
        onSelect: () => onNavigate('purchase'),
      },
      {
        id: 'qa_rokad',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'Open Rokad Panna', 'रोकड़ पन्ना खोलें'),
        subtitle: tr(lang, 'Two-column cash book, Holayti petty cash & Uchanti advances', 'दो-स्तंभ रोकड़ बही, होलायती और उचंती खाता'),
        badge: 'F4',
        onSelect: () => onNavigate('rokad'),
      },
      {
        id: 'qa_new_party',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'Create New Party / Khata', 'नया पार्टी खाता बनाएँ'),
        subtitle: tr(lang, 'Add customer, supplier, expense, or bank ledger with GSTIN check', 'ग्राहक, सप्लायर, खर्च या बैंक खाता जोड़ें'),
        badge: tr(lang, 'Alt+C', 'नया'),
        onSelect: () => onOpenQuickParty(),
      },
      {
        id: 'qa_bahi_print',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'Print Traditional Bahi', 'पारंपरिक बही प्रिंट करें'),
        subtitle: tr(lang, 'Rokad Panna, Jama Bahi, Nakal Bahi & Day Book print engine', 'रोकड़ पन्ना, जमा बही, नकल बही और रोजनामचा प्रिंट'),
        badge: tr(lang, 'Print', 'प्रिंट'),
        onSelect: () => onOpenBahiPrint('rokad_panna'),
      },
      {
        id: 'qa_takada',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'Parties & Takada Fardi', 'पार्टी व तकादा फर्दी'),
        subtitle: tr(lang, 'Route-wise outstanding slips with UPI QR & WhatsApp share', 'मार्ग-वार बकाया पर्ची, यूपीआई क्यूआर व व्हाट्सएप संदेश'),
        badge: 'F5',
        onSelect: () => onNavigate('parties'),
      },
      {
        id: 'qa_health',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'Data Health & Audit', 'डेटा स्वास्थ्य व त्रुटि जांच'),
        subtitle: tr(lang, 'Audit negative cash/stock, missing HSN, duplicates & open Uchanti', 'नकारात्मक रोकड़/स्टॉक, एचएसएन, डुप्लिकेट और बकाया उचंती जाँच'),
        badge: tr(lang, 'Audit', 'जाँच'),
        onSelect: () => onOpenHealthDrawer(),
      },
      {
        id: 'qa_reports',
        group: 'quick',
        groupLabel: grpQuick,
        title: tr(lang, 'GST & Final Accounts', 'जीएसटी व फाइनल खाते'),
        subtitle: tr(lang, 'Trial Balance, Trading & P&L, Balance Sheet, Cash Flow', 'तलपट, व्यापार व लाभ-हानि, तुलन-पत्र और नकद प्रवाह'),
        badge: tr(lang, 'Reports', 'रिपोर्ट'),
        onSelect: () => onNavigate('reports'),
      },
    ];

    const partyActions: CommandPaletteAction[] = parties
      .filter((p) => !p.is_deleted)
      .map((p) => {
        const bal = partyBalances[p.id] ?? 0;
        const side = bal >= 0 ? tr(lang, 'Lena', 'लेना') : tr(lang, 'Dena', 'देना');
        const pName = lang === 'hi' ? p.nameHi || p.name : p.name;
        const roleLabel =
          p.role === 'customer'
            ? tr(lang, 'Customer', 'ग्राहक')
            : p.role === 'supplier'
              ? tr(lang, 'Supplier', 'सप्लायर')
              : p.role === 'both'
                ? tr(lang, 'Both', 'दोनों')
                : p.role === 'bank'
                  ? tr(lang, 'Bank', 'बैंक')
                  : tr(lang, 'Expense', 'खर्च');
        return {
          id: `pty_${p.id}`,
          group: 'party',
          groupLabel: grpParty,
          title: `${pName}${p.alias ? ` (${p.alias})` : ''}`,
          subtitle: [roleLabel, p.city, p.area, p.gstin || p.phone].filter(Boolean).join(' · '),
          badge: `${formatINR(Math.abs(bal))} ${side}`,
          onSelect: () => onNavigate('parties'),
        };
      });

    const itemActions: CommandPaletteAction[] = items
      .filter((i) => !i.is_deleted)
      .map((i) => {
        const stock = Object.values(i.godownStock).reduce((s, q) => s + q, 0);
        return {
          id: `itm_${i.id}`,
          group: 'item',
          groupLabel: grpItem,
          title: lang === 'hi' ? i.nameHi || i.name : i.name,
          subtitle: tr(
            lang,
            `HSN ${i.hsnCode || '—'} · GST ${i.gstPercent}% · Whsl ${formatINR(i.wholesaleRate)} · Retail ${formatINR(i.retailRate)}`,
            `एचएसएन ${i.hsnCode || '—'} · जीएसटी ${i.gstPercent}% · थोक ${formatINR(i.wholesaleRate)} · खुदरा ${formatINR(i.retailRate)}`
          ),
          badge: `${stock} ${translateUnit(lang, i.secondaryUnit)}`,
          onSelect: () => onNavigate('inventory'),
        };
      });

    const invActions: CommandPaletteAction[] = invoices
      .filter((inv) => !inv.is_deleted)
      .slice(0, 40)
      .map((inv) => ({
        id: `inv_${inv.id}`,
        group: 'invoice',
        groupLabel: grpBill,
        title: `${inv.invoiceNo} — ${translateSystemAccount(lang, inv.partyName)}`,
        subtitle: tr(
          lang,
          `${inv.date} · ${inv.lines.length} items (Click to Print)`,
          `${inv.date} · ${inv.lines.length} आइटम (प्रिंट हेतु क्लिक करें)`
        ),
        badge: formatINR(inv.grandTotal),
        onSelect: () => onOpenInvoicePrint(inv),
      }));

    const uchActions: CommandPaletteAction[] = uchantiEntries
      .filter((u) => !u.is_deleted)
      .slice(0, 20)
      .map((u) => ({
        id: `uch_${u.id}`,
        group: 'rokad',
        groupLabel: grpRokad,
        title: `${tr(lang, 'Uchanti', 'उचंती')}: ${u.holderName} (${u.status === 'open' ? tr(lang, 'OPEN', 'बकाया') : tr(lang, 'SETTLED', 'चुकता')})`,
        subtitle: `${u.date} · ${u.purpose || tr(lang, 'Temporary advance', 'अस्थायी अग्रिम')}`,
        badge: formatINR(u.amountGiven),
        onSelect: () => onNavigate('rokad'),
      }));

    const rkdActions: CommandPaletteAction[] = rokadEntries
      .filter((r) => !r.is_deleted)
      .slice(0, 25)
      .map((r) => ({
        id: `rkd_${r.id}`,
        group: 'rokad',
        groupLabel: grpRokad,
        title: `${r.side === 'jama' ? tr(lang, 'JAMA', 'जमा') : tr(lang, 'NAAM', 'नाम')}: ${lang === 'hi' ? translateSystemAccount(lang, r.partyNameHi || r.partyName) : translateSystemAccount(lang, r.partyName)} (${r.voucherNo || r.id.slice(-4)})`,
        subtitle: `${r.date} · ${translatePaymentMode(lang, r.paymentChannel)} · ${r.narration || tr(lang, 'Cashbook voucher', 'रोकड़ वाउचर')}`,
        badge: formatINR(r.cashAmount),
        onSelect: () => onNavigate('rokad'),
      }));

    return [...quick, ...partyActions, ...itemActions, ...invActions, ...uchActions, ...rkdActions];
  }, [
    lang,
    parties,
    partyBalances,
    items,
    invoices,
    rokadEntries,
    uchantiEntries,
    onNavigate,
    onOpenQuickParty,
    onOpenBahiPrint,
    onOpenHealthDrawer,
    onOpenInvoicePrint,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allEntries.slice(0, 14);
    const terms = q.split(/\s+/).filter(Boolean);
    return allEntries
      .filter((entry) => {
        const hay = `${entry.groupLabel} ${entry.title} ${entry.subtitle} ${entry.badge ?? ''}`.toLowerCase();
        return terms.every((term) => hay.includes(term));
      })
      .slice(0, 24);
  }, [allEntries, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const runSelected = (item?: CommandPaletteAction) => {
    const target = item ?? filtered[selectedIdx];
    if (!target) return;
    onClose();
    target.onSelect();
  };

  const groupIcon = (group: CommandPaletteAction['group']) => {
    switch (group) {
      case 'party':
        return <Users className="w-3.5 h-3.5 text-indigo-600" />;
      case 'item':
        return <Package className="w-3.5 h-3.5 text-amber-600" />;
      case 'invoice':
        return <Receipt className="w-3.5 h-3.5 text-emerald-700" />;
      case 'rokad':
        return <BookOpen className="w-3.5 h-3.5 text-slate-600" />;
      default:
        return <FileSpreadsheet className="w-3.5 h-3.5 text-slate-800" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-start justify-center pt-16 px-3"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIdx((i) => Math.max(0, i - 1));
        } else if (e.key === 'Enter') {
          e.preventDefault();
          runSelected();
        }
      }}
    >
      <div
        className="bg-white border border-slate-300 rounded w-full max-w-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-slate-200 bg-slate-50">
          <Search className="w-4 h-4 text-slate-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr(
              lang,
              'Jump to Party, Item, Bill #, Rokad, Uchanti, Print Bahi, or Action…',
              'खोजें: पार्टी, आइटम, बिल संख्या, रोकड़, उचंती या बही प्रिंट…'
            )}
            className="flex-1 bg-transparent border-none text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:shadow-none focus:bg-transparent"
          />
          {lang !== 'hi' && (
            <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-slate-300 rounded text-slate-500">
              ESC
            </kbd>
          )}
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-800 p-0.5"
            aria-label={tr(lang, 'Close Command Palette', 'खोज बंद करें')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[390px] overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-[12px] text-slate-500">
              {tr(
                lang,
                `No matching parties, items, bills, or commands for "${query}".`,
                `"${query}" से मेल खाता कोई खाता, आइटम या बिल नहीं मिला।`
              )}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => runSelected(item)}
                  className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-3 transition-colors ${
                    active ? 'bg-amber-50/90 border-l-2 border-l-[#D97706]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="shrink-0 w-6 h-6 rounded bg-slate-100 border border-slate-200 flex items-center justify-center">
                      {item.id === 'qa_new_party' ? (
                        <UserPlus className="w-3.5 h-3.5 text-emerald-700" />
                      ) : item.id === 'qa_bahi_print' ? (
                        <Printer className="w-3.5 h-3.5 text-slate-800" />
                      ) : item.id === 'qa_health' ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-700" />
                      ) : item.id === 'qa_takada' ? (
                        <Wallet className="w-3.5 h-3.5 text-indigo-700" />
                      ) : (
                        groupIcon(item.group)
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-slate-900 truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{item.subtitle}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] font-semibold tracking-wide text-slate-400">
                      {item.groupLabel}
                    </span>
                    {item.badge && (
                      <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-100 font-mono tabular-nums text-[11px] font-semibold text-slate-700">
                        {item.badge}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="px-1 bg-white border border-slate-300 rounded font-mono text-[10px]">↑↓</kbd>{' '}
              {tr(lang, 'Navigate', 'आगे-पीछे')}
            </span>
            <span>
              <kbd className="px-1 bg-white border border-slate-300 rounded font-mono text-[10px]">↵</kbd>{' '}
              {tr(lang, 'Select', 'चुनें')}
            </span>
          </div>
          <span className="text-[10.5px]">{tr(lang, 'Quick Search Palette', 'त्वरित खोज पैलेट')}</span>
        </div>
      </div>
    </div>
  );
};
