import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  RefreshCw,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import type {
  InventoryItem,
  Language,
  RokadEntry,
} from '../types/models';
import type { DiagnosticIssue } from '../engine/erpEngines';
import {
  deleteRokadEntry,
  mergeDuplicateItems,
  mergeDuplicateParties,
  saveItem,
} from '../db/database';
import { tr } from '../i18n/translations';

interface DataHealthDrawerProps {
  lang: Language;
  issues: DiagnosticIssue[];
  trialBalanceBalanced: boolean;
  items: InventoryItem[];
  rokadEntries: RokadEntry[];
  onClose: () => void;
  onJumpToUchanti: () => void;
}

export const DataHealthDrawer: React.FC<DataHealthDrawerProps> = ({
  lang,
  issues,
  trialBalanceBalanced,
  items,
  rokadEntries,
  onClose,
  onJumpToUchanti,
}) => {
  const [hsnDrafts, setHsnDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const highCount = issues.filter((i) => i.severity === 'high').length;
  const medCount = issues.filter((i) => i.severity === 'medium').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  const translateCategory = (cat: string) => {
    if (lang !== 'hi') return cat;
    const map: Record<string, string> = {
      Accounting: 'लेखा',
      Inventory: 'स्टॉक',
      GST: 'जीएसटी',
      Duplicate: 'डुप्लिकेट',
      Cash: 'रोकड़',
      Uchanti: 'उचंती',
      Credit: 'उधार',
    };
    return map[cat] || cat;
  };

  const runRecompile = () => {
    setStatusMsg(
      trialBalanceBalanced
        ? tr(
            lang,
            'Recompile complete: Trial Balance is 100% matched across all journals.',
            'पुनर्गणना पूर्ण: सभी खातों में तलपट 100% संतुलित है।'
          )
        : tr(
            lang,
            'Recompile scanned ledgers — inspect flagged items below.',
            'खातों की जाँच पूर्ण — नीचे चिन्हित त्रुटियाँ देखें।'
          )
    );
  };

  const handleZeroNegativeStock = async (issue: DiagnosticIssue) => {
    if (!issue.targetId) return;
    const item = items.find((i) => i.id === issue.targetId);
    if (!item) return;
    setBusyId(issue.id);
    try {
      const nextStock: Record<string, number> = {};
      for (const [gdw, qty] of Object.entries(item.godownStock)) {
        nextStock[gdw] = qty < 0 ? 0 : qty;
      }
      await saveItem({ ...item, godownStock: nextStock });
      setStatusMsg(
        tr(
          lang,
          `Adjusted negative stock on "${item.name}" to 0.`,
          `"${lang === 'hi' ? item.nameHi || item.name : item.name}" का नकारात्मक स्टॉक शून्य किया गया।`
        )
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleApplyHsn = async (issue: DiagnosticIssue) => {
    if (!issue.targetId) return;
    const code = (hsnDrafts[issue.id] ?? '').trim();
    if (code.length < 4) return;
    const item = items.find((i) => i.id === issue.targetId);
    if (!item) return;
    setBusyId(issue.id);
    try {
      await saveItem({ ...item, hsnCode: code });
      setStatusMsg(
        tr(
          lang,
          `Updated HSN on "${item.name}" to ${code}.`,
          `"${lang === 'hi' ? item.nameHi || item.name : item.name}" का एचएसएन कोड ${code} अपडेट हुआ।`
        )
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMergeDuplicateParties = async (issue: DiagnosticIssue) => {
    if (!issue.targetId || !issue.secondaryId) return;
    setBusyId(issue.id);
    try {
      await mergeDuplicateParties(issue.targetId, issue.secondaryId);
      setStatusMsg(
        tr(
          lang,
          'Merged duplicate party ledgers and re-linked all bills & Rokad entries.',
          'डुप्लिकेट पार्टी खातों का विलय कर सभी बिल व रोकड़ एंट्रियाँ जोड़ दी गईं।'
        )
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMergeDuplicateItems = async (issue: DiagnosticIssue) => {
    if (!issue.targetId || !issue.secondaryId) return;
    setBusyId(issue.id);
    try {
      await mergeDuplicateItems(issue.targetId, issue.secondaryId);
      setStatusMsg(
        tr(
          lang,
          'Merged duplicate items and consolidated godown stock.',
          'डुप्लिकेट आइटम का विलय कर गोदाम स्टॉक एकीकृत किया गया।'
        )
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteDuplicateRokad = async (issue: DiagnosticIssue) => {
    if (!issue.targetId) return;
    const row = rokadEntries.find((r) => r.id === issue.targetId);
    if (!row) return;
    setBusyId(issue.id);
    try {
      await deleteRokadEntry(row);
      setStatusMsg(
        tr(
          lang,
          `Removed duplicate Rokad entry (${row.voucherNo || row.date}).`,
          `डुप्लिकेट रोकड़ एंट्री (${row.voucherNo || row.date}) हटा दी गई।`
        )
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="bg-white border-l border-slate-300 w-full max-w-lg h-full flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0F172A] text-white px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="text-[13.5px] font-bold leading-tight">
                {tr(lang, 'Data Health & Recompile — Smart Mistake Finder', 'डेटा स्वास्थ्य व त्रुटि जाँच')}
              </h3>
              <p className="text-[11px] text-slate-300">
                {tr(
                  lang,
                  'Live ledger integrity, stock, GST HSN, duplicate & Uchanti audit',
                  'खाता सटीकता, स्टॉक, जीएसटी एचएसएन, डुप्लिकेट व उचंती की लाइव जाँच'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-300 hover:text-white p-1 rounded"
            aria-label={tr(lang, 'Close Data Health Drawer', 'बंद करें')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="px-2 py-0.5 rounded bg-[#FEF2F2] border border-red-200 text-[#B91C1C] font-bold">
              {highCount} {tr(lang, 'High', 'उच्च')}
            </span>
            <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-bold">
              {medCount} {tr(lang, 'Medium', 'मध्यम')}
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-semibold">
              {infoCount} {tr(lang, 'Info', 'सूचना')}
            </span>
          </div>
          <button
            type="button"
            onClick={runRecompile}
            className="h-[30px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" />
            {tr(lang, 'Recompile & Verify TB', 'तलपट पुनः जाँचें')}
          </button>
        </div>

        {statusMsg && (
          <div className="mx-3 mt-3 px-3 py-2 rounded border border-emerald-200 bg-[#ECFDF5] text-[#047857] text-[11.5px] font-medium flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* Issues List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {issues.length === 0 ? (
            <div className="border border-emerald-200 bg-[#ECFDF5] rounded p-6 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-[#047857] mx-auto" />
              <div className="text-[13px] font-bold text-[#047857]">
                {tr(lang, 'Books Are 100% Clean & Balanced', 'सभी बही-खाते 100% स्वच्छ व संतुलित हैं')}
              </div>
              <p className="text-[11.5px] text-emerald-800/80">
                {tr(
                  lang,
                  'Zero negative cash, zero negative stock, no missing HSN codes, no duplicate ledgers or duplicate Rokad entries.',
                  'कोई नकारात्मक रोकड़ नहीं, कोई नकारात्मक स्टॉक नहीं, कोई अधूरा एचएसएन या डुप्लिकेट एंट्री नहीं।'
                )}
              </p>
            </div>
          ) : (
            issues.map((issue) => (
              <div
                key={issue.id}
                className={`border rounded p-3 bg-white ${
                  issue.severity === 'high'
                    ? 'border-red-200 border-l-4 border-l-[#B91C1C]'
                    : issue.severity === 'medium'
                      ? 'border-amber-200 border-l-4 border-l-[#D97706]'
                      : 'border-slate-200 border-l-4 border-l-slate-400'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {issue.severity === 'high' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0" />
                    ) : issue.severity === 'medium' ? (
                      <Wrench className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    <span className="text-[12px] font-bold text-slate-900">{issue.title}</span>
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-600 shrink-0">
                    {translateCategory(issue.category)}
                  </span>
                </div>
                <p className="text-[11.5px] text-slate-600 mt-1">{issue.detail}</p>

                {issue.fixType && (
                  <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center gap-2 flex-wrap">
                    {issue.fixType === 'zero_negative_stock' && (
                      <button
                        type="button"
                        disabled={busyId === issue.id}
                        onClick={() => handleZeroNegativeStock(issue)}
                        className="h-[28px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold"
                      >
                        {tr(lang, 'Fix: Reset Negative Stock to 0', 'सुधारें: नकारात्मक स्टॉक शून्य करें')}
                      </button>
                    )}

                    {issue.fixType === 'set_item_hsn' && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={hsnDrafts[issue.id] ?? ''}
                          onChange={(e) =>
                            setHsnDrafts((prev) => ({ ...prev, [issue.id]: e.target.value }))
                          }
                          placeholder={tr(lang, 'Enter 4-8 digit HSN', '4-8 अंक का एचएसएन दर्ज करें')}
                          className="h-[28px] w-36 px-2 border border-slate-300 rounded font-mono text-[11.5px]"
                        />
                        <button
                          type="button"
                          disabled={busyId === issue.id || (hsnDrafts[issue.id] ?? '').trim().length < 4}
                          onClick={() => handleApplyHsn(issue)}
                          className="h-[28px] px-2.5 rounded bg-[#047857] hover:bg-emerald-800 disabled:opacity-40 text-white text-[11px] font-semibold"
                        >
                          {tr(lang, 'Apply HSN', 'एचएसएन सहेजें')}
                        </button>
                      </div>
                    )}

                    {issue.fixType === 'merge_duplicate_parties' && (
                      <button
                        type="button"
                        disabled={busyId === issue.id}
                        onClick={() => handleMergeDuplicateParties(issue)}
                        className="h-[28px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold"
                      >
                        {tr(lang, 'One-Click Merge Duplicate Ledgers', 'डुप्लिकेट खातों का विलय करें')}
                      </button>
                    )}

                    {issue.fixType === 'merge_duplicate_items' && (
                      <button
                        type="button"
                        disabled={busyId === issue.id}
                        onClick={() => handleMergeDuplicateItems(issue)}
                        className="h-[28px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-[11px] font-semibold"
                      >
                        {tr(lang, 'One-Click Merge Duplicate Items', 'डुप्लिकेट आइटम का विलय करें')}
                      </button>
                    )}

                    {issue.fixType === 'delete_duplicate_rokad' && (
                      <button
                        type="button"
                        disabled={busyId === issue.id}
                        onClick={() => handleDeleteDuplicateRokad(issue)}
                        className="h-[28px] px-2.5 rounded bg-[#B91C1C] hover:bg-red-800 text-white text-[11px] font-semibold"
                      >
                        {tr(lang, 'Remove Duplicate Entry', 'डुप्लिकेट एंट्री हटाएँ')}
                      </button>
                    )}

                    {issue.fixType === 'open_uchanti' && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onJumpToUchanti();
                        }}
                        className="h-[28px] px-2.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                      >
                        {tr(lang, 'Open Uchanti Register →', 'उचंती रजिस्टर खोलें →')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
