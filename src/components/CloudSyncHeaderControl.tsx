import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  LogOut,
  RefreshCw,
  Settings2,
  Store,
} from 'lucide-react';
import type { AutoSyncController } from '../hooks/useAutoSync';
import type { CompanySettings, Language } from '../types/models';
import { SHOP_ROLE_LABELS } from '../engine/rbac';
import { t, tr, translateFirmName } from '../i18n/translations';
import { SyncQueueInspectorModal } from './SyncQueueInspectorModal';

interface CloudSyncHeaderControlProps {
  lang: Language;
  settings: CompanySettings;
  autoSync: AutoSyncController;
  onOpenSyncSettings: () => void;
}

function formatRelativeTime(ts: number | null, lang: Language): string {
  if (!ts) return tr(lang, 'Just now', 'अभी');
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return tr(lang, 'Just now', 'अभी');
  if (diffSec < 60) return lang === 'hi' ? `${diffSec} सेकंड पहले` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return lang === 'hi' ? `${diffMin} मिनट पहले` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return lang === 'hi' ? `${diffHr} घंटे पहले` : `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    day: '2-digit',
    month: 'short',
  });
}

function providerLabel(
  provider: CompanySettings['syncConfig']['provider'],
  supabaseReady: boolean,
  lang: Language
): string {
  switch (provider) {
    case 'supabase':
      return supabaseReady
        ? tr(lang, 'Supabase Realtime (Shop Cloud)', 'क्लाउड लाइव सिंक सक्रिय')
        : tr(lang, 'Offline Local Ledger (Cloud Unset)', 'ऑफ़लाइन स्थानीय बही (क्लाउड बंद)');
    case 'pocketbase':
      return tr(lang, 'PocketBase SSE', 'पॉकेटबेस लाइव सिंक');
    case 'lan_peer':
      return tr(lang, 'Local Wi-Fi LAN Peer', 'स्थानीय वाई-फाई नेटवर्क');
    default:
      return tr(lang, 'Offline Only (Local DB)', 'केवल ऑफ़लाइन स्थानीय डेटाबेस');
  }
}

export const GoogleGLogo: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    version="1.1"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 48 48"
    className={className}
    aria-hidden="true"
  >
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

export const CloudSyncHeaderControl: React.FC<CloudSyncHeaderControlProps> = ({
  lang,
  settings,
  autoSync,
  onOpenSyncSettings,
}) => {
  const [open, setOpen] = useState(false);
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [, setTick] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setConfirmSignOut(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setConfirmSignOut(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const {
    isSupabaseConfigured,
    profile,
    membership,
    syncState,
    pendingCount,
    lastSyncedAt,
    isOnline,
    isSigningIn,
    authError,
    syncLogs,
  } = autoSync;

  // Signed-out header state
  if (!profile) {
    return (
      <div className="relative flex items-center gap-1" ref={wrapRef}>
        <button
          type="button"
          onClick={() => {
            if (!isSupabaseConfigured) {
              onOpenSyncSettings();
              return;
            }
            void autoSync.signIn();
          }}
          disabled={isSigningIn || (!isOnline && isSupabaseConfigured)}
          title={
            !isSupabaseConfigured
              ? tr(
                  lang,
                  'Offline local mode active — Click to manage Staff Access or Sync settings',
                  'ऑफ़लाइन स्थानीय मोड सक्रिय — स्टाफ़ व सिंक सेटिंग्स खोलने हेतु क्लिक करें'
                )
              : !isOnline
                ? tr(
                    lang,
                    'Offline — Sign in when internet returns',
                    'ऑफ़लाइन — इंटरनेट आने पर गूगल खाते से साइन-इन करें'
                  )
                : tr(
                    lang,
                    'Sign in with Google for live multi-device shop sync',
                    'सभी काउंटर पर लाइव सिंक हेतु गूगल खाते से साइन-इन करें'
                  )
          }
          aria-label={t(lang, 'googleSignIn')}
          className="h-[28px] px-2 rounded bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 border border-slate-300 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <GoogleGLogo className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isSigningIn
              ? tr(lang, 'Signing in...', 'कनेक्ट हो रहा है...')
              : t(lang, 'googleSignIn')}
          </span>
        </button>

        <button
          type="button"
          data-testid="sync-queue-pill"
          onClick={() => setQueueModalOpen(true)}
          title={
            pendingCount > 0
              ? tr(
                  lang,
                  `Inspect ${pendingCount} queued items in local outbox`,
                  `स्थानीय कतार में ${pendingCount} लंबित प्रविष्टियाँ देखें`
                )
              : tr(lang, 'Inspect Local Sync Queue', 'स्थानीय सिंक कतार देखें')
          }
          className="inline-flex h-[28px] px-2 rounded bg-slate-800 border border-slate-600 text-slate-200 font-mono text-[10.5px] items-center gap-1 whitespace-nowrap hover:bg-slate-700 transition-colors"
        >
          <span className={pendingCount > 0 ? 'text-amber-400' : 'text-slate-400'}>●</span>
          <span>
            {t(lang, 'offline')} ({pendingCount} {t(lang, 'queued')})
          </span>
        </button>

        <SyncQueueInspectorModal
          open={queueModalOpen}
          onClose={() => setQueueModalOpen(false)}
          lang={lang}
          autoSync={autoSync}
          onOpenSyncSettings={onOpenSyncSettings}
        />
      </div>
    );
  }

  // Signed-in compact live status control
  let statusBadgeClass = 'bg-[#ECFDF5] border-[#047857]/40 text-[#047857] hover:bg-emerald-100';
  let statusText = `● ${t(lang, 'liveSynced')}`;

  if (syncState === 'syncing') {
    statusBadgeClass = 'bg-amber-50 border-[#D97706]/60 text-[#B45309] hover:bg-amber-100';
    statusText = `↻ ${t(lang, 'syncing')}`;
  } else if (syncState === 'offline') {
    statusBadgeClass = 'bg-slate-200 border-[#475569]/50 text-[#334155] hover:bg-slate-300';
    statusText = `● ${t(lang, 'offline')} (${pendingCount} ${t(lang, 'queued')})`;
  } else if (syncState === 'error') {
    statusBadgeClass = 'bg-[#FEF2F2] border-[#B91C1C]/40 text-[#B91C1C] hover:bg-red-100';
    statusText = `● ${t(lang, 'syncIssue')} (${pendingCount})`;
  } else if (pendingCount > 0) {
    statusBadgeClass = 'bg-amber-50 border-[#D97706]/50 text-[#B45309] hover:bg-amber-100';
    statusText = `↻ ${pendingCount} ${t(lang, 'queued')}`;
  }

  const avatarInitial = (profile.name || profile.email || 'U').slice(0, 1).toUpperCase();
  const safeAvatarUrl =
    profile.avatar_url && /^https:\/\//i.test(profile.avatar_url) ? profile.avatar_url : '';

  const showDedicatedQueuePill =
    pendingCount > 0 || syncState === 'offline' || syncState === 'error';

  return (
    <div className="relative flex items-center gap-1" ref={wrapRef}>
      {showDedicatedQueuePill && (
        <button
          type="button"
          data-testid="sync-queue-pill"
          onClick={() => {
            setOpen(false);
            setQueueModalOpen(true);
          }}
          title={t(lang, 'syncQueueTitle')}
          className={`h-[28px] px-2 rounded border font-mono text-[10.5px] font-semibold tabular-nums inline-flex items-center gap-1 whitespace-nowrap transition-colors ${statusBadgeClass}`}
        >
          <span>{statusText}</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setConfirmSignOut(false);
        }}
        aria-expanded={open}
        aria-label={tr(lang, 'Google Account and Sync Status', 'गूगल खाता व सिंक स्थिति')}
        className={`h-[28px] px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
          showDedicatedQueuePill
            ? 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
            : statusBadgeClass
        }`}
      >
        {safeAvatarUrl ? (
          <img
            src={safeAvatarUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="w-4 h-4 rounded-sm object-cover border border-slate-300 shrink-0"
          />
        ) : (
          <span className="w-4 h-4 rounded-sm bg-[#0F172A] text-amber-300 text-[9px] font-bold inline-flex items-center justify-center shrink-0">
            {avatarInitial}
          </span>
        )}
        <span className="hidden 2xl:inline max-w-[115px] truncate font-medium">
          {profile.email}
        </span>
        {!showDedicatedQueuePill && (
          <span className="font-mono text-[10.5px] tabular-nums">{statusText}</span>
        )}
      </button>

      {/* Compact Popover */}
      {open && (
        <div
          role="dialog"
          aria-label={tr(lang, 'Cloud Sync Details', 'क्लाउड सिंक विवरण')}
          className="absolute right-0 mt-1.5 w-[356px] bg-white text-slate-900 border border-[#CBD5E1] rounded shadow-xl z-50 overflow-hidden"
        >
          {/* Account + Shop Role Header */}
          <div className="px-3 py-2.5 bg-slate-50 border-b border-[#CBD5E1] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {safeAvatarUrl ? (
                <img
                  src={safeAvatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded border border-[#CBD5E1] object-cover shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded bg-[#0F172A] text-amber-300 text-xs font-bold flex items-center justify-center shrink-0">
                  {avatarInitial}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 truncate">{profile.name}</div>
                <div className="text-[10.5px] font-mono text-slate-500 truncate">
                  {profile.email}
                </div>
                {membership && (
                  <div className="text-[10px] font-semibold text-[#047857] truncate">
                    {translateFirmName(lang, membership.shop_name)} · {SHOP_ROLE_LABELS[membership.role]?.[lang] ?? membership.role} ({membership.device_prefix})
                  </div>
                )}
              </div>
            </div>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${
                isOnline
                  ? 'bg-[#ECFDF5] border-emerald-300 text-[#047857]'
                  : 'bg-slate-100 border-slate-300 text-[#475569]'
              }`}
            >
              {isOnline ? tr(lang, 'ONLINE', 'ऑनलाइन') : tr(lang, 'OFFLINE', 'ऑफ़लाइन')}
            </span>
          </div>

          {/* Metrics Strip */}
          <div className="px-3 py-2 border-b border-[#CBD5E1] grid grid-cols-3 gap-2 text-[11px] bg-white">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setQueueModalOpen(true);
              }}
              className="text-left hover:bg-slate-50 rounded px-1 -mx-1 transition-colors"
            >
              <div className="text-[10px] text-slate-500 font-semibold">{tr(lang, 'OUTBOX', 'कतार')}</div>
              <div
                className={`font-mono font-bold tabular-nums underline decoration-dotted underline-offset-2 ${
                  pendingCount > 0 ? 'text-[#D97706]' : 'text-[#047857]'
                }`}
              >
                {pendingCount} {t(lang, 'queued')}
              </div>
            </button>
            <div>
              <div className="text-[10px] text-slate-500 font-semibold">{tr(lang, 'LAST SYNCED', 'अंतिम सिंक')}</div>
              <div className="font-mono font-semibold text-slate-800">
                {lastSyncedAt ? formatRelativeTime(lastSyncedAt, lang) : tr(lang, 'Never', 'कभी नहीं')}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 font-semibold">{t(lang, 'prefixLabel')}</div>
              <div className="font-mono font-semibold text-slate-700 truncate">
                {membership?.device_prefix || settings.deviceVoucherPrefix || 'OWN-'}
              </div>
            </div>
          </div>

          {/* Backend + Actions */}
          <div className="px-3 py-2 border-b border-[#CBD5E1] space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500 inline-flex items-center gap-1 truncate">
                {isOnline && isSupabaseConfigured ? (
                  <Cloud className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 text-[#475569] shrink-0" />
                )}
                <span className="truncate">
                  {providerLabel(settings.syncConfig.provider, isSupabaseConfigured, lang)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSyncSettings();
                }}
                className="text-slate-600 hover:text-slate-900 font-semibold inline-flex items-center gap-1 shrink-0"
              >
                <Settings2 className="w-3 h-3" />
                <span>{tr(lang, 'Staff & Sync', 'स्टाफ़ व सिंक')}</span>
              </button>
            </div>

            {!membership && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  autoSync.openOnboardingModal();
                }}
                className="w-full h-[30px] px-2.5 rounded bg-amber-50 border border-amber-400 text-amber-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-amber-100"
              >
                <Store className="w-3.5 h-3.5 text-[#D97706]" />
                <span>
                  {tr(lang, 'Create My Shop or Enter 6-Char Invite Code', 'नई दुकान बनाएँ या 6-अक्षर आमंत्रण कोड दर्ज करें')}
                </span>
              </button>
            )}

            {authError && (
              <div className="px-2 py-1.5 rounded bg-[#FEF2F2] border border-red-200 text-[#B91C1C] text-[11px]">
                {authError}
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!isOnline || syncState === 'syncing' || isSigningIn}
                onClick={() => void autoSync.syncNow()}
                className="flex-1 h-[30px] px-2.5 rounded bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`}
                />
                <span>{syncState === 'syncing' ? t(lang, 'syncing') : tr(lang, 'Sync Now', 'अभी सिंक करें')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pendingCount > 0) {
                    setConfirmSignOut(true);
                  } else {
                    setOpen(false);
                    void autoSync.signOut();
                  }
                }}
                className="h-[30px] px-2.5 rounded border border-[#CBD5E1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{tr(lang, 'Sign Out', 'साइन आउट')}</span>
              </button>
            </div>

            {confirmSignOut && (
              <div className="p-2.5 rounded bg-[#FEF2F2] border border-red-300 space-y-2 text-[11px]">
                <div className="flex items-start gap-1.5 text-[#B91C1C] font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {tr(
                      lang,
                      `Warning: ${pendingCount} unsynced offline ${pendingCount === 1 ? 'entry has' : 'entries have'} not uploaded yet. Local data stays safe on this device, but won't sync until you sign back in.`,
                      `चेतावनी: ${pendingCount} ऑफ़लाइन एंट्रियाँ अभी क्लाउड पर अपलोड नहीं हुई हैं। स्थानीय डेटा इस डिवाइस पर सुरक्षित रहेगा, पर दोबारा साइन-इन करने पर ही सिंक होगा।`
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmSignOut(false)}
                    className="h-[26px] px-2 rounded border border-slate-300 bg-white text-slate-700 font-semibold"
                  >
                    {t(lang, 'cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmSignOut(false);
                      setOpen(false);
                      void autoSync.signOut();
                    }}
                    className="h-[26px] px-2.5 rounded bg-[#B91C1C] hover:bg-red-800 text-white font-semibold"
                  >
                    {tr(lang, 'Sign Out Anyway', 'फिर भी साइन आउट करें')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Conflict / Sync Activity Log */}
          <div className="px-3 py-2 bg-slate-50/70">
            <div className="text-[10px] font-bold tracking-wider text-slate-500 mb-1.5 flex items-center justify-between">
              <span>{tr(lang, 'LIVE SYNC & CONFLICT LOG', 'लाइव सिंक गतिविधि लॉग')}</span>
              <span className="font-mono">
                {syncLogs.length} {tr(lang, 'events', 'घटनाएँ')}
              </span>
            </div>
            <div className="max-h-[168px] overflow-y-auto space-y-1">
              {syncLogs.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-500">
                  {tr(
                    lang,
                    'No sync runs logged yet. Changes auto-sync 1.5s after every save.',
                    'अभी कोई सिंक गतिविधि नहीं है। प्रत्येक बदलाव स्वतः सिंक होता है।'
                  )}
                </div>
              ) : (
                syncLogs.slice(0, 12).map((log) => (
                  <div
                    key={log.id}
                    className="px-2 py-1.5 rounded bg-white border border-slate-200 text-[10.5px] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                        {log.status === 'ok' ? (
                          <CheckCircle2 className="w-3 h-3 text-[#047857]" />
                        ) : log.status === 'offline' ? (
                          <CloudOff className="w-3 h-3 text-[#475569]" />
                        ) : (
                          <AlertTriangle className="w-3 h-3 text-[#B91C1C]" />
                        )}
                        <span className="font-mono">
                          ↑{log.pushed} ↓{log.pulled}
                          {log.conflicts > 0
                            ? ` · ${log.conflicts} ${tr(lang, 'merged', 'समायोजित')}`
                            : ''}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {new Date(log.timestamp).toLocaleTimeString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-slate-600 leading-snug">{log.message}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <SyncQueueInspectorModal
        open={queueModalOpen}
        onClose={() => setQueueModalOpen(false)}
        lang={lang}
        autoSync={autoSync}
        onOpenSyncSettings={onOpenSyncSettings}
      />
    </div>
  );
};
