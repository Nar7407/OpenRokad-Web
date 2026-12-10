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
import { formatINR } from '../i18n/translations';
import type { BahiPrintFormat } from './BahiPrintModal';

export interface CommandPaletteAction {
  id: string;
  group: 'Quick Action' | 'Party / Khata' | 'Inventory Item' | 'Bill / Invoice' | 'Rokad & Uchanti';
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
    const quick: CommandPaletteAction[] = [
      {
        id: 'qa_sale',
        group: 'Quick Action',
        title: lang === 'hi' ? 'नया बिक्री बिल (Quick Sale)' : 'New Sale Invoice (Bikri Bill)',
        subtitle: 'Open high-speed GST / Wholesale POS billing grid',
        badge: 'F2',
        onSelect: () => onNavigate('sale'),
      },
      {
        id: 'qa_purchase',
        group: 'Quick Action',
        title: lang === 'hi' ? 'खरीद बिल (Quick Purchase)' : 'New Purchase Bill (Kharid)',
        subtitle: 'Enter supplier inward bill & update godown stock',
        badge: 'F3',
        onSelect: () => onNavigate('purchase'),
      },
      {
        id: 'qa_rokad',
        group: 'Quick Action',
        title: lang === 'hi' ? 'रोकड़ पन्ना (Rokad Panna Cashbook)' : 'Open Rokad Panna (Jama / Naam)',
        subtitle: 'Two-column cash book, Holayti petty cash & Uchanti advances',
        badge: 'F4',
        onSelect: () => onNavigate('rokad'),
      },
      {
        id: 'qa_new_party',
        group: 'Quick Action',
        title: lang === 'hi' ? 'नया खाता बनाएं (Create Naya Khata)' : 'Create Naya Khata (Inline Party Master)',
        subtitle: 'Add customer, supplier, expense, or bank ledger with GSTIN check',
        badge: 'Alt+C',
        onSelect: () => onOpenQuickParty(),
      },
      {
        id: 'qa_bahi_print',
        group: 'Quick Action',
        title: 'Print Traditional Bahi (Rokad Panna / Jama Bahi / Nakal Bahi)',
        subtitle: 'A4 handwritten-style register print engine',
        badge: 'Print',
        onSelect: () => onOpenBahiPrint('rokad_panna'),
      },
      {
        id: 'qa_takada',
        group: 'Quick Action',
        title: 'Parties & Purja-by-Purja Takada / Fardi',
        subtitle: 'Route-wise outstanding slips with UPI QR & WhatsApp share',
        badge: 'F5',
        onSelect: () => onNavigate('parties'),
      },
      {
        id: 'qa_health',
        group: 'Quick Action',
        title: 'Data Health & Recompile (Mistake Finder)',
        subtitle: 'Audit negative cash/stock, missing HSN, duplicates & open Uchanti',
        badge: 'Audit',
        onSelect: () => onOpenHealthDrawer(),
      },
      {
        id: 'qa_reports',
        group: 'Quick Action',
        title: 'GST (GSTR-1/2B/3B) & Mahajani / Western Final Accounts',
        subtitle: 'Trial Balance, Trading & P&L, Balance Sheet, Cash Flow',
        badge: 'Reports',
        onSelect: () => onNavigate('reports'),
      },
    ];

    const partyActions: CommandPaletteAction[] = parties
      .filter((p) => !p.is_deleted)
      .map((p) => {
        const bal = partyBalances[p.id] ?? 0;
        const side = bal >= 0 ? 'Lena' : 'Dena';
        return {
          id: `pty_${p.id}`,
          group: 'Party / Khata',
          title: `${p.name}${p.alias ? ` (${p.alias})` : ''}`,
          subtitle: [p.role, p.city, p.area, p.gstin || p.phone].filter(Boolean).join(' · '),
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
          group: 'Inventory Item',
          title: i.name,
          subtitle: `HSN ${i.hsnCode || '—'} · GST ${i.gstPercent}% · Whsl ${formatINR(i.wholesaleRate)} · Retail ${formatINR(i.retailRate)}`,
          badge: `${stock} ${i.secondaryUnit}`,
          onSelect: () => onNavigate('inventory'),
        };
      });

    const invActions: CommandPaletteAction[] = invoices
      .filter((inv) => !inv.is_deleted)
      .slice(0, 40)
      .map((inv) => ({
        id: `inv_${inv.id}`,
        group: 'Bill / Invoice',
        title: `${inv.invoiceNo} — ${inv.partyName}`,
        subtitle: `${inv.type.toUpperCase()} · ${inv.date} · ${inv.lines.length} items (Click to Preview/Print)`,
        badge: formatINR(inv.grandTotal),
        onSelect: () => onOpenInvoicePrint(inv),
      }));

    const uchActions: CommandPaletteAction[] = uchantiEntries
      .filter((u) => !u.is_deleted)
      .slice(0, 20)
      .map((u) => ({
        id: `uch_${u.id}`,
        group: 'Rokad & Uchanti',
        title: `Uchanti: ${u.holderName} (${u.status.toUpperCase()})`,
        subtitle: `${u.date} · ${u.purpose || 'Temporary advance'}`,
        badge: formatINR(u.amountGiven),
        onSelect: () => onNavigate('rokad'),
      }));

    const rkdActions: CommandPaletteAction[] = rokadEntries
      .filter((r) => !r.is_deleted)
      .slice(0, 25)
      .map((r) => ({
        id: `rkd_${r.id}`,
        group: 'Rokad & Uchanti',
        title: `${r.side === 'jama' ? 'JAMA' : 'NAAM'}: ${r.partyName} (${r.voucherNo || r.id.slice(-4)})`,
        subtitle: `${r.date} · ${r.paymentChannel.toUpperCase()} · ${r.narration || 'Cashbook voucher'}`,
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
        const hay = `${entry.group} ${entry.title} ${entry.subtitle} ${entry.badge ?? ''}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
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
      case 'Party / Khata':
        return <Users className="w-3.5 h-3.5 text-indigo-600" />;
      case 'Inventory Item':
        return <Package className="w-3.5 h-3.5 text-amber-600" />;
      case 'Bill / Invoice':
        return <Receipt className="w-3.5 h-3.5 text-emerald-700" />;
      case 'Rokad & Uchanti':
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
            placeholder={
              lang === 'hi'
                ? 'खोजें: पार्टी, आइटम, बिल #, रोकड़, उचंती, या कमांड (Ctrl+K)...'
                : 'Jump to Party, Item, Bill #, Rokad, Uchanti, Print Bahi, or Action…'
            }
            className="flex-1 bg-transparent border-none text-[13px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:shadow-none focus:bg-transparent"
          />
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-slate-300 rounded text-slate-500">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-800 p-0.5"
            aria-label="Close Command Palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[390px] overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-[12px] text-slate-500">
              No matching parties, items, bills, or commands for &ldquo;{query}&rdquo;.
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
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      {item.group}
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
              <kbd className="px-1 bg-white border border-slate-300 rounded font-mono text-[10px]">↑↓</kbd> Navigate
            </span>
            <span>
              <kbd className="px-1 bg-white border border-slate-300 rounded font-mono text-[10px]">Enter</kbd> Select
            </span>
            <span>
              <kbd className="px-1 bg-white border border-slate-300 rounded font-mono text-[10px]">Alt+C</kbd> Naya Khata
            </span>
          </div>
          <span className="font-mono text-[10px]">Ctrl+K Command Palette</span>
        </div>
      </div>
    </div>
  );
};
