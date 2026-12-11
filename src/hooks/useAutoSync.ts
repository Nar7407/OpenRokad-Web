import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isSupabaseConfigured } from '../config/supabaseClient';
import type {
  CompanySettings,
  GoogleUserProfile,
  ShopInviteCode,
  ShopMembership,
  SyncLogEntry,
} from '../types/models';
import { db, setCachedMembershipSync, subscribeToLocalWrites, updateSyncMeta } from '../db/database';
import {
  createShopAsOwner,
  fetchShopInviteCodes,
  fetchShopMembers,
  initSupabaseAuth,
  redeemShopInviteCode,
  signInWithGoogleSupabase,
  signOutSupabase,
  subscribeToShopMembersRealtime,
} from '../services/supabaseAuth';
import {
  runUnifiedAutoSync,
  subscribeRealtimeCloudSync,
} from '../services/cloudSyncEngine';

export type SyncVisualState = 'synced' | 'syncing' | 'offline' | 'error';

export interface AutoSyncController {
  isSupabaseConfigured: boolean;
  profile: GoogleUserProfile | null;
  membership: ShopMembership | null;
  needsShopOnboarding: boolean;
  onboardingModalOpen: boolean;
  isOnline: boolean;
  isSigningIn: boolean;
  authError: string;
  syncState: SyncVisualState;
  pendingCount: number;
  lastSyncedAt: number | null;
  lastMessage: string;
  syncLogs: SyncLogEntry[];
  shopMembers: ShopMembership[];
  inviteCodes: ShopInviteCode[];
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  createShop: (shopName: string, gstin?: string, financialYear?: string) => Promise<ShopMembership>;
  joinShopWithCode: (code: string, displayName?: string) => Promise<ShopMembership>;
  refreshShopTeam: () => Promise<void>;
  openOnboardingModal: () => void;
  dismissOnboardingModal: () => void;
}

export function useAutoSync(settings: CompanySettings | undefined): AutoSyncController {
  const [profile, setProfile] = useState<GoogleUserProfile | null>(null);
  const [membership, setMembership] = useState<ShopMembership | null>(null);
  const [needsShopOnboarding, setNeedsShopOnboarding] = useState(false);
  const [onboardingModalOpen, setOnboardingModalOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastError, setLastError] = useState('');
  const [lastMessage, setLastMessage] = useState('');

  const settingsRef = useRef<CompanySettings | undefined>(settings);
  const profileRef = useRef<GoogleUserProfile | null>(profile);
  const membershipRef = useRef<ShopMembership | null>(membership);
  const syncInFlightRef = useRef(false);
  const rerunQueuedRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  settingsRef.current = settings;
  profileRef.current = profile;
  membershipRef.current = membership;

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

  const activeShopKey = membership?.shop_id || 'local-offline-shop';

  const shopMembers =
    useLiveQuery(
      () => db.staff_members.where('shop_id').equals(activeShopKey).toArray(),
      [activeShopKey]
    ) ?? [];

  const inviteCodes =
    useLiveQuery(
      async () => {
        const list = await db.invite_codes.where('shop_id').equals(activeShopKey).toArray();
        return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      },
      [activeShopKey]
    ) ?? [];

  const refreshShopTeam = useCallback(async () => {
    const sid = membershipRef.current?.shop_id;
    await Promise.all([
      fetchShopMembers(sid).catch(() => []),
      fetchShopInviteCodes(sid).catch(() => []),
    ]);
  }, []);

  // Core silent background sync runner with concurrency coalescing
  const executeSync = useCallback(
    async (
      overrideProfile?: GoogleUserProfile | null,
      overrideMembership?: ShopMembership | null
    ) => {
      const activeSettings = settingsRef.current;
      if (!activeSettings) return;
      if (activeSettings.syncConfig.provider === 'none') return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        return;
      }

      const activeProfile = overrideProfile !== undefined ? overrideProfile : profileRef.current;
      const activeMembership =
        overrideMembership !== undefined ? overrideMembership : membershipRef.current;

      if (
        activeSettings.syncConfig.provider === 'supabase' &&
        isSupabaseConfigured &&
        !activeMembership
      ) {
        return;
      }

      if (
        activeSettings.syncConfig.provider === 'supabase' &&
        !isSupabaseConfigured &&
        !activeSettings.syncConfig.endpointUrl
      ) {
        return;
      }

      if (syncInFlightRef.current) {
        rerunQueuedRef.current = true;
        return;
      }

      syncInFlightRef.current = true;
      setIsSyncing(true);
      setLastError('');

      try {
        const res = await runUnifiedAutoSync(activeSettings, activeProfile, activeMembership);
        setLastMessage(res.message);
        if (!res.ok && !res.offline) {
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
    },
    []
  );

  // 1. Offline-resilient Supabase Auth + Shop Membership listener
  useEffect(() => {
    const unsub = initSupabaseAuth({
      onSessionState: ({ profile: nextProfile, membership: nextMembership, needsOnboarding, error }) => {
        setProfile(nextProfile);
        profileRef.current = nextProfile;
        setMembership(nextMembership);
        membershipRef.current = nextMembership;
        setNeedsShopOnboarding(needsOnboarding);
        if (needsOnboarding) {
          setOnboardingModalOpen(true);
        }
        if (error) setAuthError(error);
        if (nextMembership) {
          void fetchShopMembers(nextMembership.shop_id).catch(() => []);
          void fetchShopInviteCodes(nextMembership.shop_id).catch(() => []);
          void executeSync(nextProfile, nextMembership);
        }
      },
    });
    return unsub;
  }, [executeSync]);

  // 2. App Boot trigger
  useEffect(() => {
    if (!settings) return;
    if (settings.syncConfig.autoSyncEnabled === false) return;
    void executeSync();
  }, [
    settings?.syncConfig.provider,
    settings?.syncConfig.endpointUrl,
    membership?.shop_id,
    executeSync,
  ]);

  // 3. Debounced Write Trigger (1.5s) on every local Dexie mutation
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

  // 4. Network & Focus Recovery + 30s Background Heartbeat Poll
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      setLastError('');
      void executeSync();
      void refreshShopTeam();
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
  }, [executeSync, refreshShopTeam]);

  // 5. Live Supabase Realtime `postgres_changes` on `sync_events` (filtered by `shop_id`)
  useEffect(() => {
    if (!settings || !isOnline || !membership?.shop_id) return;
    if (!membership.is_active) return;
    return subscribeRealtimeCloudSync(settings.syncConfig, membership.shop_id, () => {
      setLastMessage('Live update received from shop counter');
    });
  }, [
    settings?.syncConfig.provider,
    settings?.syncConfig.endpointUrl,
    settings?.syncConfig.realtimeEnabled,
    membership?.shop_id,
    membership?.is_active,
    isOnline,
  ]);

  // 6. Live Supabase Realtime `postgres_changes` on `shop_members` (instant permission toggles & Revoke Access)
  useEffect(() => {
    if (!isOnline || !membership?.shop_id) return;
    return subscribeToShopMembersRealtime(membership.shop_id, (updatedMember) => {
      const current = membershipRef.current;
      if (
        current &&
        (updatedMember.member_id === current.member_id ||
          updatedMember.email.toLowerCase() === current.email.toLowerCase())
      ) {
        const merged: ShopMembership = {
          ...current,
          role: updatedMember.role,
          device_prefix: updatedMember.device_prefix || current.device_prefix,
          permissions: updatedMember.permissions,
          is_active: updatedMember.is_active,
        };
        setMembership(merged);
        membershipRef.current = merged;
        setCachedMembershipSync(merged);
        void updateSyncMeta({ active_membership: merged }).catch(() => undefined);
      }
    });
  }, [membership?.shop_id, isOnline]);

  const signIn = useCallback(async () => {
    setAuthError('');
    if (!isSupabaseConfigured) {
      // Friendly guidance + allow local shop onboarding without hard crash
      setAuthError(
        'Offline Dexie.js mode: Set VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to activate live Google Sign-In & multi-device sync.'
      );
      return;
    }
    setIsSigningIn(true);
    try {
      await signInWithGoogleSupabase();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      setIsSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await signOutSupabase();
    setProfile(null);
    profileRef.current = null;
    setMembership(null);
    membershipRef.current = null;
    setNeedsShopOnboarding(false);
    setOnboardingModalOpen(false);
    setAuthError('');
    setLastError('');
  }, []);

  const createShop = useCallback(
    async (shopName: string, gstin?: string, financialYear?: string) => {
      const created = await createShopAsOwner({
        shopName,
        gstin,
        financialYear,
        profile: profileRef.current,
      });
      setMembership(created);
      membershipRef.current = created;
      setNeedsShopOnboarding(false);
      setOnboardingModalOpen(false);
      await refreshShopTeam();
      await executeSync(profileRef.current, created);
      return created;
    },
    [executeSync, refreshShopTeam]
  );

  const joinShopWithCode = useCallback(
    async (code: string, displayName?: string) => {
      const joined = await redeemShopInviteCode({
        code,
        displayName,
        profile: profileRef.current,
      });
      setMembership(joined);
      membershipRef.current = joined;
      setNeedsShopOnboarding(false);
      setOnboardingModalOpen(false);
      await refreshShopTeam();
      await executeSync(profileRef.current, joined);
      return joined;
    },
    [executeSync, refreshShopTeam]
  );

  const syncNow = useCallback(async () => {
    await executeSync();
    await refreshShopTeam();
  }, [executeSync, refreshShopTeam]);

  const syncState: SyncVisualState = useMemo(() => {
    if (isSyncing) return 'syncing';
    if (!isOnline) return 'offline';
    if (!isSupabaseConfigured && settings?.syncConfig.provider === 'supabase' && !settings.syncConfig.endpointUrl) {
      return 'offline';
    }
    if (settings?.syncConfig.provider === 'none') return 'offline';
    if (lastError) return 'error';
    return 'synced';
  }, [isSyncing, isOnline, settings?.syncConfig.provider, settings?.syncConfig.endpointUrl, lastError]);

  return {
    isSupabaseConfigured,
    profile,
    membership,
    needsShopOnboarding,
    onboardingModalOpen,
    isOnline,
    isSigningIn,
    authError,
    syncState,
    pendingCount,
    lastSyncedAt,
    lastMessage,
    syncLogs,
    shopMembers,
    inviteCodes,
    signIn,
    signOut,
    syncNow,
    createShop,
    joinShopWithCode,
    refreshShopTeam,
    openOnboardingModal: () => setOnboardingModalOpen(true),
    dismissOnboardingModal: () => setOnboardingModalOpen(false),
  };
}
