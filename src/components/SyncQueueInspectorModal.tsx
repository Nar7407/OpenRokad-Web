import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Code2,
  Copy,
  Database,
  RefreshCw,
  Settings2,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { AutoSyncController } from '../hooks/useAutoSync';
import type { Language } from '../types/models';
import { formatINR } from '../engine/accounting';
import {
  formatQueuedEventSummary,
  resolveQueueBannerState,
  type FormattedQueuedEvent,
  type QueuedSyncItem,
} from '../engine/syncQueueHelper';
import { t, tr } from '../i18n/translations';
import { GoogleGLogo } from './CloudSyncHeaderControl';

const TYPE_TONE_CLASSES: Record<FormattedQueuedEvent['typeTone'], string> = {
  emerald: 'bg-[#ECFDF5] text-[#047857] border-emerald-200',
  blue: 'bg-sky-50 text-sky-800 border-sky-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  rose: 'bg-[#FEF2F2] text-[#B91C1C] border-red-200',
  indigo: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-300',
};

export interface SyncQueueTableProps {
  lang: Language;
  queuedItems: QueuedSyncItem[];
  onDeleteItem: (envelopeId: string, outboxIds: string[]) => Promise<void>;
  compact?: boolean;
}

export const SyncQueueTable: React.FC<SyncQueueTableProps> = ({
  lang,
  queuedItems,
  onDeleteItem,
  compact = false,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const formattedRows = useMemo(
    () => queuedItems.map((item) => formatQueuedEventSummary(item, lang)),
    [queuedItems, lang]
  );

  const handleConfirmDelete = async (row: FormattedQueuedEvent) => {
    setDeletingId(row.envelopeId);
    try {
      await onDeleteItem(row.envelopeId, row.outboxIds);
      if (expandedId === row.envelopeId) setExpandedId(null);
      if (confirmDeleteId === row.envelopeId) setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopyJson = (row: FormattedQueuedEvent) => {
    const raw = JSON.stringify(row.payload, null, 2);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(raw).then(() => {
        setCopiedId(row.envelopeId);
        setTimeout(() => setCopiedId((prev) => (prev === row.envelopeId ? null : prev)), 1800);
      });
    }
  };

  if (formattedRows.length === 0) {
    return (
      <div
        data-testid="sync-queue-empty"
        className="py-8 px-4 text-center bg-slate-50/70 border border-dashed border-[#CBD5E1] rounded"
      >
        <CheckCircle2 className="w-6 h-6 text-[#047857] mx-auto mb-1.5" />
        <div className="text-xs font-semibold text-slate-700">{t(lang, 'syncQueueEmpty')}</div>
      </div>
    );
  }

  return (
    <div
      data-testid="sync-queue-table-wrap"
      className="border border-[#CBD5E1] rounded overflow-x-auto bg-white"
    >
      <table className="w-full text-left border-collapse min-w-[640px]">
        <thead>
          <tr className="bg-slate-100 border-b border-[#CBD5E1] text-[10.5px] font-bold text-slate-600 uppercase tracking-wide">
            <th className="py-2 px-2.5 whitespace-nowrap">{t(lang, 'colVoucherId')}</th>
            <th className="py-2 px-2.5 whitespace-nowrap">{t(lang, 'colType')}</th>
            <th className="py-2 px-2.5">{t(lang, 'colDetailsAmount')}</th>
            <th className="py-2 px-2.5 whitespace-nowrap">{t(lang, 'colCreatedTime')}</th>
            <th className="py-2 px-2.5 text-right whitespace-nowrap">
              {t(lang, 'colStatusActions')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 text-xs">
          {formattedRows.map((row) => {
            const isExpanded = expandedId === row.envelopeId;
            const isConfirming = confirmDeleteId === row.envelopeId;
            const isDeleting = deletingId === row.envelopeId;
            return (
              <React.Fragment key={row.envelopeId}>
                <tr
                  data-testid="sync-queue-row"
                  className={`${
                    isExpanded ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'
                  } transition-colors`}
                >
                  {/* Voucher / ID */}
                  <td className={`${compact ? 'py-1.5' : 'py-2'} px-2.5 align-top whitespace-nowrap`}>
                    <span className="font-mono text-[11px] font-bold text-slate-900">
                      {row.voucherOrId}
                    </span>
                    {row.isDeleted && (
                      <span className="ml-1.5 inline-block px-1 py-0.2 rounded text-[9.5px] font-semibold bg-red-50 text-[#B91C1C] border border-red-200">
                        {t(lang, 'deletedTag')}
                      </span>
                    )}
                  </td>

                  {/* Type */}
                  <td className={`${compact ? 'py-1.5' : 'py-2'} px-2.5 align-top whitespace-nowrap`}>
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10.5px] font-semibold ${
                        TYPE_TONE_CLASSES[row.typeTone]
                      }`}
                    >
                      {row.typeLabel}
                    </span>
                  </td>

                  {/* Details & Amount */}
                  <td className={`${compact ? 'py-1.5' : 'py-2'} px-2.5 align-top`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-slate-800 break-words">
                        {row.detailsLabel}
                      </span>
                      {row.amount !== null && (
                        <span className="font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap shrink-0">
                          {formatINR(row.amount)}
                        </span>
                      )}
                    </div>
                    {row.status === 'failed' && row.lastError && (
                      <div className="mt-1 text-[10.5px] text-[#B91C1C] bg-[#FEF2F2] border border-red-200 rounded px-1.5 py-0.5">
                        {row.lastError}
                      </div>
                    )}
                  </td>

                  {/* Created Time */}
                  <td
                    className={`${compact ? 'py-1.5' : 'py-2'} px-2.5 align-top whitespace-nowrap font-mono text-[11px] text-slate-600`}
                  >
                    {row.formattedTime}
                  </td>

                  {/* Status & Actions */}
                  <td className={`${compact ? 'py-1.5' : 'py-2'} px-2.5 align-top whitespace-nowrap`}>
                    <div className="flex items-center justify-end gap-1.5">
                      {row.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FEF2F2] border border-red-300 text-[#B91C1C] text-[10.5px] font-bold">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{t(lang, 'statusError')}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-[10.5px] font-bold">
                          {t(lang, 'statusPending')}
                        </span>
                      )}

                      <button
                        type="button"
                        data-testid="sync-queue-view-json-btn"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setExpandedId((cur) => (cur === row.envelopeId ? null : row.envelopeId));
                        }}
                        className="h-[24px] px-1.5 rounded border border-[#CBD5E1] bg-white hover:bg-slate-100 text-slate-700 text-[10.5px] font-semibold inline-flex items-center gap-1"
                      >
                        <Code2 className="w-3 h-3 text-slate-500" />
                        <span>{isExpanded ? t(lang, 'hideJson') : t(lang, 'viewJson')}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3 h-3" />
                        ) : (
                          <ChevronDown className="w-3 h-3" />
                        )}
                      </button>

                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1 bg-[#FEF2F2] border border-red-300 rounded px-1.5 py-0.5">
                          <span className="text-[10px] font-semibold text-[#B91C1C]">
                            {t(lang, 'deleteQueuedConfirm')}
                          </span>
                          <button
                            type="button"
                            data-testid="sync-queue-confirm-delete-btn"
                            disabled={isDeleting}
                            onClick={() => void handleConfirmDelete(row)}
                            className="h-[20px] px-1.5 rounded bg-[#B91C1C] hover:bg-red-800 disabled:opacity-50 text-white text-[10px] font-bold"
                          >
                            {t(lang, 'confirm')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-[20px] px-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[10px] font-semibold"
                          >
                            {t(lang, 'cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="sync-queue-delete-btn"
                          title={t(lang, 'deleteLabel')}
                          aria-label={t(lang, 'deleteLabel')}
                          onClick={() => setConfirmDeleteId(row.envelopeId)}
                          className="h-[24px] w-[26px] rounded border border-red-200 bg-white hover:bg-[#FEF2F2] text-[#B91C1C] inline-flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>

                {isExpanded && (
                  <tr data-testid="sync-queue-json-preview" className="bg-slate-900 text-slate-100">
                    <td colSpan={5} className="p-2.5">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="font-mono text-[10.5px] text-amber-300">
                          {row.envelopeId}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyJson(row)}
                          className="h-[22px] px-2 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-semibold text-slate-200 inline-flex items-center gap-1"
                        >
                          {copiedId === row.envelopeId ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span>{t(lang, 'copiedJson')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>{t(lang, 'copyJson')}</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="max-h-[220px] overflow-auto rounded bg-slate-950 border border-slate-800 p-2.5 text-[11px] font-mono leading-relaxed text-emerald-200 whitespace-pre-wrap break-all select-text">
                        {JSON.stringify(row.payload, null, 2)}
                      </pre>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

interface SyncQueueInspectorModalProps {
  open: boolean;
  onClose: () => void;
  lang: Language;
  autoSync: AutoSyncController;
  onOpenSyncSettings: () => void;
}

export const SyncQueueInspectorModal: React.FC<SyncQueueInspectorModalProps> = ({
  open,
  onClose,
  lang,
  autoSync,
  onOpenSyncSettings,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const {
    profile,
    isOnline,
    isSupabaseConfigured,
    isSigningIn,
    syncState,
    queuedItems,
    pendingCount,
    authError,
  } = autoSync;

  const bannerState = resolveQueueBannerState({
    isSignedIn: Boolean(profile),
    isOnline,
    queuedCount: pendingCount,
  });

  const signedOutBannerText =
    lang === 'hi'
      ? pendingCount > 0
        ? `साइन आउट — इन ${pendingCount} प्रविष्टियों को अपनी दुकान से सिंक करने के लिए गूगल खाते से साइन-इन करें।`
        : 'साइन आउट — सभी डिवाइस पर लाइव सिंक शुरू करने के लिए गूगल खाते से साइन-इन करें।'
      : pendingCount > 0
        ? `Signed out — Sign in with Google to sync ${
            pendingCount === 1 ? 'this 1 item' : `these ${pendingCount} items`
          } to your Shop.`
        : 'Signed out — Sign in with Google to enable live multi-device sync for your Shop.';

  const localizedAuthError = authError
    ? lang === 'hi'
      ? 'ऑफ़लाइन स्थानीय मोड सक्रिय है: लाइव गूगल साइन-इन व क्लाउड सिंक के लिए सर्वर सेटअप आवश्यक है। आप नीचे से पेन-ड्राइव बैकअप व सिंक सेटिंग्स खोल सकते हैं।'
      : authError
    : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'syncQueueTitle')}
      data-testid="sync-queue-modal"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 select-text"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-white border border-[#CBD5E1] rounded-md shadow-2xl flex flex-col overflow-hidden text-slate-900">
        {/* Modal Header */}
        <div className="px-4 py-3 bg-[#0F172A] text-white border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
              <Database className="w-4 h-4 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold tracking-tight text-white">
                  {t(lang, 'syncQueueTitle')}
                </h2>
                <span
                  data-testid="sync-queue-modal-count"
                  className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold tabular-nums border ${
                    pendingCount > 0
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                      : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                  }`}
                >
                  {pendingCount} {t(lang, 'queued')}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 truncate">{t(lang, 'syncQueueSubtitle')}</p>
            </div>
          </div>

          <button
            type="button"
            data-testid="sync-queue-close-btn"
            onClick={onClose}
            aria-label={t(lang, 'close')}
            className="w-7 h-7 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Banner */}
        <div className="px-4 py-3 border-b border-[#CBD5E1] bg-slate-50 shrink-0 space-y-2">
          {bannerState === 'signed_out' && (
            <div
              data-testid="sync-queue-banner"
              className="p-3 rounded bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <CloudOff className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                <span className="text-xs font-semibold text-amber-950 leading-snug">
                  {signedOutBannerText}
                </span>
              </div>
              <button
                type="button"
                data-testid="sync-queue-google-signin-btn"
                disabled={isSigningIn || (!isOnline && isSupabaseConfigured)}
                onClick={() => void autoSync.signIn()}
                className="h-[32px] px-3 rounded bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 border border-slate-300 text-xs font-bold inline-flex items-center gap-2 shrink-0 shadow-xs"
              >
                <GoogleGLogo className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isSigningIn
                    ? tr(lang, 'Signing in...', 'कनेक्ट हो रहा है...')
                    : t(lang, 'googleSignIn')}
                </span>
              </button>
            </div>
          )}

          {bannerState === 'offline' && (
            <div
              data-testid="sync-queue-banner"
              className="p-3 rounded bg-slate-100 border border-slate-300 flex items-start gap-2.5"
            >
              <WifiOff className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <span className="text-xs font-semibold text-slate-800 leading-snug">
                {t(lang, 'syncBannerOffline')}
              </span>
            </div>
          )}

          {bannerState === 'ready' && (
            <div
              data-testid="sync-queue-banner"
              className="p-3 rounded bg-[#ECFDF5] border border-emerald-300 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0 mt-0.5" />
                <span className="text-xs font-semibold text-emerald-950 leading-snug">
                  {t(lang, 'syncBannerReady')}
                </span>
              </div>
              <button
                type="button"
                data-testid="sync-queue-sync-all-btn"
                disabled={syncState === 'syncing'}
                onClick={() => void autoSync.syncNow()}
                className="h-[32px] px-3 rounded bg-[#047857] hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`}
                />
                <span>
                  {syncState === 'syncing' ? t(lang, 'syncing') : t(lang, 'syncAllNow')}
                </span>
              </button>
            </div>
          )}

          {bannerState === 'empty' && (
            <div
              data-testid="sync-queue-banner"
              className="p-3 rounded bg-[#ECFDF5] border border-emerald-300 flex items-center gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0" />
              <span className="text-xs font-semibold text-emerald-950">
                {t(lang, 'syncBannerSynced')}
              </span>
            </div>
          )}

          {localizedAuthError && (
            <div className="px-3 py-2 rounded bg-[#FEF2F2] border border-red-200 text-[#B91C1C] text-[11px] flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{localizedAuthError}</span>
            </div>
          )}
        </div>

        {/* Itemized Queue Table Body */}
        <div className="flex-1 overflow-y-auto p-4 bg-[#F1F5F9]">
          <SyncQueueTable
            lang={lang}
            queuedItems={queuedItems}
            onDeleteItem={autoSync.removeQueuedItem}
          />
        </div>

        {/* Modal Footer */}
        <div className="px-4 py-2.5 bg-white border-t border-[#CBD5E1] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSyncSettings();
            }}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{t(lang, 'openSyncSettingsLink')}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-[30px] px-3.5 rounded bg-[#0F172A] hover:bg-slate-800 text-white text-xs font-semibold"
          >
            {t(lang, 'close')}
          </button>
        </div>
      </div>
    </div>
  );
};
