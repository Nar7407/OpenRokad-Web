import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CompanySettings, GoogleUserProfile, SyncLogEntry } from '../types/models';
import { db, subscribeToLocalWrites } from '../db/database';
import {
  googleSignIn,
  googleSignOut,
  hasValidDriveToken,
  initGoogleAuth,
} from '../services/googleAuth';
import {
  runUnifiedAutoSync,
  subscribeRealtimeCloudSync,
} from '../services/cloudSyncEngine';

export type SyncVisualState = 'synced' | 'syncing' | 'offline' | 'needs_token' | 'error';

export interface AutoSyncController {
  profile: GoogleUserProfile | null;
  hasDriveToken: boolean;
  isOnline: boolean;
  isSigningIn: boolean;
  authError: string;
  syncState: SyncVisualState;
  pendingCount: number;
  lastSyncedAt: number | null;
  lastMessage: string;
  syncLogs: SyncLogEntry[];
  signIn: () => Promise<void>;
  reconnectDrive: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
}

export function useAutoSync(settings: CompanySettings | undefined): AutoSyncController {
  const [profile, setProfile] = useState<GoogleUserProfile | null>(null);
  const [hasDriveToken, setHasDriveToken] = useState<boolean>(hasValidDriveToken());
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastError, setLastError] = useState('');
  const [lastMessage, setLastMessage] = useState('');

  // Keep latest values in refs so debounced timers & intervals never read stale closures
  const settingsRef = useRef<CompanySettings | undefined>(settings);
  const profileRef = useRef<GoogleUserProfile | null>(profile);
  const syncInFlightRef = useRef(false);
  const rerunQueuedRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  settingsRef.current = settings;
  profileRef.current = profile;

  const pendingOutboxCount =
    useLiveQuery(() => db.sync_outbox.where('sync_status').equals('pending').count(), []) ?? 0;
  const pendingEventsCount =
    useLiveQuery(() => db.sync_events.where('sync_status').equals('pending').count(), []) ?? 0;
  const pendingCount = Math.max(pendingOutboxCount, pendingEventsCount);

  const syncLogs =
    useLiveQuery(
      () => db.sync_logs.orderBy('timestamp').reverse().limit(25).toArray(),
      []
    ) ?? [];

  const syncMeta = useLiveQuery(() => db.sync_meta.get('default'), []);
  const lastSyncedAt =
    settings?.syncConfig.lastSyncedAt ??
    (syncMeta && (syncMeta.last_pushed_at || syncMeta.last_pulled_at)
      ? Math.max(syncMeta.last_pushed_at, syncMeta.last_pulled_at)
      : null);

  // Core silent background sync runner with concurrency coalescing
  const executeSync = useCallback(async (overrideProfile?: GoogleUserProfile | null) => {
    const activeSettings = settingsRef.current;
    if (!activeSettings) return;
    if (activeSettings.syncConfig.provider === 'none') return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      return;
    }

    const activeProfile = overrideProfile !== undefined ? overrideProfile : profileRef.current;
    if (activeSettings.syncConfig.provider === 'google_drive') {
      if (!activeProfile) return;
      if (!hasValidDriveToken()) {
        setHasDriveToken(false);
        return;
      }
    }

    if (syncInFlightRef.current) {
      rerunQueuedRef.current = true;
      return;
    }

    syncInFlightRef.current = true;
    setIsSyncing(true);
    setLastError('');

    try {
      const res = await runUnifiedAutoSync(activeSettings, activeProfile);
      setLastMessage(res.message);
      if (res.needsToken) {
        setHasDriveToken(false);
      } else if (res.ok) {
        setHasDriveToken(hasValidDriveToken());
      } else if (!res.offline) {
        setLastError(res.message);
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
      if (rerunQueuedRef.current) {
        rerunQueuedRef.current = false;
        void executeSync();
      }
    }
  }, []);

  // 1. Offline-resilient Google Auth listener
  useEffect(() => {
    const unsub = initGoogleAuth({
      onProfileChange: (nextProfile) => {
        setProfile(nextProfile);
        profileRef.current = nextProfile;
      },
      onTokenChange: (valid) => {
        setHasDriveToken(valid);
        if (valid) {
          void executeSync();
        }
      },
    });
    return unsub;
  }, [executeSync]);

  // 2. App Boot trigger (once settings + profile/backend are ready)
  useEffect(() => {
    if (!settings) return;
    if (settings.syncConfig.autoSyncEnabled === false) return;
    void executeSync();
  }, [settings?.syncConfig.provider, settings?.syncConfig.endpointUrl, profile?.google_sub, executeSync]);

  // 3. Debounced Write Trigger (1.5s) on every local IndexedDB create/edit/soft-delete
  useEffect(() => {
    const unsub = subscribeToLocalWrites(() => {
      const curSettings = settingsRef.current;
      if (!curSettings || curSettings.syncConfig.autoSyncEnabled === false) return;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void executeSync();
      }, 1500);
    });
    return () => {
      unsub();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [executeSync]);

  // 4. Network & Focus Recovery + 30-second Background Heartbeat Poll
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setLastError('');
      void executeSync();
    };
    const onOffline = () => {
      setIsOnline(false);
    };
    const onFocus = () => {
      if (navigator.onLine) {
        setIsOnline(true);
        void executeSync();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void executeSync();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    const pollInterval = setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        settingsRef.current?.syncConfig.autoSyncEnabled !== false
      ) {
        void executeSync();
      }
    }, 30_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(pollInterval);
    };
  }, [executeSync]);

  // 5. Optional Realtime Cloud Sync (PocketBase SSE / Supabase Realtime WebSocket)
  useEffect(() => {
    if (!settings) return;
    if (!isOnline) return;
    const provider = settings.syncConfig.provider;
    if (provider !== 'pocketbase' && provider !== 'supabase') return;
    return subscribeRealtimeCloudSync(settings.syncConfig, profile?.google_sub, () => {
      void executeSync();
    });
  }, [
    settings?.syncConfig.provider,
    settings?.syncConfig.endpointUrl,
    settings?.syncConfig.apiKeyOrToken,
    settings?.syncConfig.realtimeEnabled,
    profile?.google_sub,
    isOnline,
    executeSync,
  ]);

  const signIn = useCallback(async () => {
    setAuthError('');
    setIsSigningIn(true);
    try {
      const res = await googleSignIn();
      setProfile(res.profile);
      profileRef.current = res.profile;
      setHasDriveToken(true);
      // Immediately pull remote deltas & flush local outbox upon login
      await executeSync(res.profile);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.';
      setAuthError(msg);
    } finally {
      setIsSigningIn(false);
    }
  }, [executeSync]);

  const reconnectDrive = useCallback(async () => {
    setAuthError('');
    setIsSigningIn(true);
    try {
      const res = await googleSignIn({ loginHint: profileRef.current?.email });
      setProfile(res.profile);
      profileRef.current = res.profile;
      setHasDriveToken(true);
      await executeSync(res.profile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not resume Google Drive sync.';
      setAuthError(msg);
    } finally {
      setIsSigningIn(false);
    }
  }, [executeSync]);

  const signOut = useCallback(async () => {
    await googleSignOut();
    setProfile(null);
    profileRef.current = null;
    setHasDriveToken(false);
    setAuthError('');
    setLastError('');
  }, []);

  const syncNow = useCallback(async () => {
    if (
      settingsRef.current?.syncConfig.provider === 'google_drive' &&
      profileRef.current &&
      !hasValidDriveToken() &&
      navigator.onLine
    ) {
      await reconnectDrive();
      return;
    }
    await executeSync();
  }, [executeSync, reconnectDrive]);

  const syncState: SyncVisualState = useMemo(() => {
    if (isSyncing) return 'syncing';
    if (!isOnline) return 'offline';
    if (
      settings?.syncConfig.provider === 'google_drive' &&
      profile &&
      !hasDriveToken
    ) {
      return 'needs_token';
    }
    if (lastError) return 'error';
    if (pendingCount > 0 && settings?.syncConfig.provider === 'none') return 'offline';
    return 'synced';
  }, [isSyncing, isOnline, settings?.syncConfig.provider, profile, hasDriveToken, lastError, pendingCount]);

  return {
    profile,
    hasDriveToken,
    isOnline,
    isSigningIn,
    authError,
    syncState,
    pendingCount,
    lastSyncedAt,
    lastMessage,
    syncLogs,
    signIn,
    reconnectDrive,
    signOut,
    syncNow,
  };
}
