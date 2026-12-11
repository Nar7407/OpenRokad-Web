import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  LogOut,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import type { AutoSyncController } from '../hooks/useAutoSync';
import type { CompanySettings, Language } from '../types/models';

interface CloudSyncHeaderControlProps {
  lang: Language;
  settings: CompanySettings;
  autoSync: AutoSyncController;
  onOpenSyncSettings: () => void;
}

function formatRelativeTime(ts: number | null): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function providerLabel(provider: CompanySettings['syncConfig']['provider']): string {
  switch (provider) {
    case 'google_drive':
      return 'Google Drive (Private AppData)';
    case 'supabase':
      return 'Supabase Realtime';
    case 'pocketbase':
      return 'PocketBase SSE';
    case 'lan_peer':
      return 'Local Wi-Fi LAN Peer';
    default:
      return 'Offline Only';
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
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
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
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [, setTick] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Refresh relative "Just now / 2m ago" timestamp every 30s
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  // Close popover on outside click or Esc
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

  const { profile, syncState, pendingCount, lastSyncedAt, isOnline, isSigningIn, authError, syncLogs } =
    autoSync;

  // Compact official "Sign in with Google" button when signed out
  if (!profile) {
    return (
      <div className="relative flex items-center gap-1" ref={wrapRef}>
        <button
          type="button"
          onClick={() => void autoSync.signIn()}
          disabled={isSigningIn || !isOnline}
          title={
            !isOnline
              ? 'Offline — Sign in with Google when internet returns'
              : 'Sign in with Google for automatic Drive sync across Web & Android'
          }
          aria-label="Sign in with Google"
          className="h-[28px] px-2.5 rounded bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 border border-slate-300 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <GoogleGLogo className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isSigningIn
              ? lang === 'hi'
                ? 'कनेक्ट हो रहा है...'
                : 'Signing in...'
              : lang === 'hi'
                ? 'Google साइन-इन'
                : 'Sign in with Google'}
          </span>
        </button>

        {pendingCount > 0 && (
          <button
            type="button"
            onClick={onOpenSyncSettings}
            title={`${pendingCount} local entries awaiting cloud or Pen-Drive sync`}
            className="hidden md:inline-flex h-[28px] px-1.5 rounded bg-[#475569]/40 border border-slate-600 text-slate-200 font-mono text-[10.5px] items-center gap-1"
          >
            <span>○ {pendingCount}</span>
          </button>
        )}
      </div>
    );
  }

  // Signed-in compact status control (strict anti-slop Daylight Ledger palette)
  let statusBadgeClass = 'bg-[#ECFDF5] border-[#047857]/40 text-[#047857] hover:bg-emerald-100';
  let statusText = `● Synced (${formatRelativeTime(lastSyncedAt)})`;

  if (syncState === 'syncing') {
    statusBadgeClass = 'bg-amber-50 border-[#D97706]/60 text-[#B45309] hover:bg-amber-100';
    statusText = '↻ Syncing...';
  } else if (syncState === 'offline') {
    statusBadgeClass = 'bg-slate-200 border-[#475569]/50 text-[#334155] hover:bg-slate-300';
    statusText = `○ Offline (${pendingCount} pending)`;
  } else if (syncState === 'needs_token') {
    statusBadgeClass = 'bg-amber-50 border-[#D97706]/60 text-[#B45309] hover:bg-amber-100';
    statusText = pendingCount > 0 ? `↻ Resume (${pendingCount} pending)` : '↻ Resume Sync';
  } else if (syncState === 'error') {
    statusBadgeClass = 'bg-[#FEF2F2] border-[#B91C1C]/40 text-[#B91C1C] hover:bg-red-100';
    statusText = `○ Sync Issue (${pendingCount})`;
  } else if (pendingCount > 0) {
    statusBadgeClass = 'bg-amber-50 border-[#D97706]/50 text-[#B45309] hover:bg-amber-100';
    statusText = `↻ ${pendingCount} pending`;
  }

  const avatarInitial = (profile.name || profile.email || 'U').slice(0, 1).toUpperCase();
  const safeAvatarUrl =
    profile.avatar_url && /^https:\/\//i.test(profile.avatar_url) ? profile.avatar_url : '';

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setConfirmSignOut(false);
        }}
        aria-expanded={open}
        aria-label="Google Account and Sync Status"
        className={`h-[28px] px-2 rounded border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${statusBadgeClass}`}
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
        <span className="hidden 2xl:inline max-w-[115px] truncate text-slate-800 font-medium">
          {profile.email}
        </span>
        <span className="font-mono text-[10.5px] tabular-nums">{statusText}</span>
      </button>

      {/* Compact Popover: Sync Now, Conflict/Sync Log, Sign Out */}
      {open && (
        <div
          role="dialog"
          aria-label="Cloud Sync Details"
          className="absolute right-0 mt-1.5 w-[348px] bg-white text-slate-900 border border-[#CBD5E1] rounded shadow-xl z-50 overflow-hidden"
        >
          {/* Account Header */}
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
              </div>
            </div>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${
                isOnline
                  ? 'bg-[#ECFDF5] border-emerald-300 text-[#047857]'
                  : 'bg-slate-100 border-slate-300 text-[#475569]'
              }`}
            >
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </span>
          </div>

          {/* Metrics Strip */}
          <div className="px-3 py-2 border-b border-[#CBD5E1] grid grid-cols-3 gap-2 text-[11px] bg-white">
            <div>
              <div className="text-[10px] uppercase text-slate-500 font-semibold">Pending</div>
              <div
                className={`font-mono font-bold tabular-nums ${
                  pendingCount > 0 ? 'text-[#D97706]' : 'text-[#047857]'
                }`}
              >
                {pendingCount} deltas
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500 font-semibold">Last Synced</div>
              <div className="font-mono font-semibold text-slate-800">
                {formatRelativeTime(lastSyncedAt)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500 font-semibold">Device</div>
              <div className="font-mono font-semibold text-slate-700 truncate">
                {settings.deviceId}
              </div>
            </div>
          </div>

          {/* Backend + Actions */}
          <div className="px-3 py-2 border-b border-[#CBD5E1] space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500 inline-flex items-center gap-1">
                {isOnline ? (
                  <Cloud className="w-3.5 h-3.5 text-[#047857]" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 text-[#475569]" />
                )}
                <span>{providerLabel(settings.syncConfig.provider)}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenSyncSettings();
                }}
                className="text-slate-600 hover:text-slate-900 font-semibold inline-flex items-center gap-1"
              >
                <Settings2 className="w-3 h-3" />
                <span>Backend</span>
              </button>
            </div>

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
                <span>
                  {syncState === 'needs_token'
                    ? 'Resume Drive Sync'
                    : syncState === 'syncing'
                      ? 'Syncing...'
                      : 'Sync Now'}
                </span>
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
                <span>Sign Out</span>
              </button>
            </div>

            {/* Unsynced Offline Entries Warning before Sign Out */}
            {confirmSignOut && (
              <div className="p-2.5 rounded bg-[#FEF2F2] border border-red-300 space-y-2 text-[11px]">
                <div className="flex items-start gap-1.5 text-[#B91C1C] font-semibold">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Warning: {pendingCount} unsynced offline{' '}
                    {pendingCount === 1 ? 'entry has' : 'entries have'} not uploaded to cloud yet.
                    Local data stays on this device, but won&apos;t sync until you sign back in.
                  </span>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmSignOut(false)}
                    className="h-[26px] px-2 rounded border border-slate-300 bg-white text-slate-700 font-semibold"
                  >
                    Cancel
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
                    Sign Out Anyway
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Conflict / Sync Activity Log */}
          <div className="px-3 py-2 bg-slate-50/70">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5 flex items-center justify-between">
              <span>Conflict &amp; Sync Log</span>
              <span className="font-mono">{syncLogs.length} events</span>
            </div>
            <div className="max-h-[168px] overflow-y-auto space-y-1">
              {syncLogs.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-500">
                  No sync runs logged yet. Changes auto-sync 1.5s after every save.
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
                          {log.conflicts > 0 ? ` · ${log.conflicts} LWW` : ''}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {new Date(log.timestamp).toLocaleTimeString('en-IN', {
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
    </div>
  );
};
