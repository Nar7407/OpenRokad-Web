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
import {
  getOfflineLocalModeAcceptedSync,
  resolveOnboardingState,
  setOfflineLocalModeAcceptedSync,
  type OnboardingState,
} from '../engine/onboardingState';
import {
  db,
  deleteQueuedSyncItem,
  setCachedMembershipSync,
  subscribeToLocalWrites,
  updateSyncMeta,
} from '../db/database';
import { mergeQueuedSyncItems, type QueuedSyncItem } from '../engine/syncQueueHelper';
import {
  applyShopMembershipToLocalSettings,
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

export interface CreateShopPayload {
  shopName: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  financialYear?: string;
  openingCashBalance?: number;
}

export interface AutoSyncController {
  isSupabaseConfigured: boolean;
  onboardingState: OnboardingState;
  profile: GoogleUserProfile | null;
  membership: ShopMembership | null;
  availableShops: ShopMembership[];
  needsShopOnboarding: boolean;
  onboardingModalOpen: boolean;
  isOnline: boolean;
  isSigningIn: boolean;
  authError: string;
  syncState: SyncVisualState;
  pendingCount: number;
  queuedItems: QueuedSyncItem[];
  lastSyncedAt: number | null;
  lastMessage: string;
  syncLogs: SyncLogEntry[];
  shopMembers: ShopMembership[];
  inviteCodes: ShopInviteCode[];
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
  removeQueuedItem: (envelopeId: string, outboxIds?: string[]) => Promise<void>;
  createShop: (payload: CreateShopPayload) => Promise<ShopMembership>;
  joinShopWithCode: (code: string, displayName?: string) => Promise<ShopMembership>;
  switchActiveShop: (shopId: string) => Promise<void>;
  refreshShopTeam: () => Promise<void>;
  continueOfflineLocalMode: () => void;
  openOnboardingModal: () => void;
  dismissOnboardingModal: () => void;
  chooseCreateOwnerShop: () => void;
  backToShopChoice: () => void;
}

function hasAutostartParam(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  } catch {
    return false;
  }
}

export function useAutoSync(settings: CompanySettings | undefined): AutoSyncController {
  const [profile, setProfile] = useState<GoogleUserProfile | null>(null);
  const [membership, setMembership] = useState<ShopMembership | null>(null);
  const [availableShops, setAvailableShops] = useState<ShopMembership[]>([]);
  const [needsShopOnboarding, setNeedsShopOnboarding] = useState(false);

  // Explicit 4-state onboarding transition controls
  const [offlineLocalModeAccepted, setOfflineLocalModeAccepted] = useState<boolean>(() =>
    getOfflineLocalModeAcceptedSync()
  );
  const [manualShopChoiceRequested, setManualShopChoiceRequested] = useState(false);
  const [ownerCompanySetupRequested, setOwnerCompanySetupRequested] = useState(false);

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

  const queuedItems =
    useLiveQuery(async () => {
      const [events, outbox] = await Promise.all([
        db.sync_events.where('sync_status').anyOf(['pending', 'failed']).toArray(),
        db.sync_outbox.where('sync_status').anyOf(['pending', 'failed']).toArray(),
      ]);
      return mergeQueuedSyncItems(events, outbox);
    }, []) ?? [];
  const pendingCount = queuedItems.length;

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

  const onboardingState: OnboardingState = useMemo(
    () =>
      resolveOnboardingState({
        hasProfile: Boolean(profile),
        hasActiveMembership: Boolean(membership),
        offlineLocalModeAccepted: offlineLocalModeAccepted || Boolean(settings?.setupCompleted),
        ownerCompanySetupRequested,
        manualShopChoiceRequested,
        autostartBypass: hasAutostartParam(),
      }),
    [
      profile,
      membership,
      offlineLocalModeAccepted,
      settings?.setupCompleted,
      ownerCompanySetupRequested,
      manualShopChoiceRequested,
    ]
  );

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
        (!activeProfile || !activeMembership || activeMembership.shop_id === 'local-offline-shop')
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
      onSessionState: ({
        profile: nextProfile,
        membership: nextMembership,
        memberships: nextMemberships,
        needsOnboarding,
        error,
      }) => {
        setProfile(nextProfile);
        profileRef.current = nextProfile;
        setMembership(nextMembership);
        membershipRef.current = nextMembership;
        if (nextMemberships) {
          setAvailableShops(nextMemberships);
        } else if (nextMembership) {
          setAvailableShops((prev) =>
            prev.some((s) => s.shop_id === nextMembership.shop_id) ? prev : [nextMembership, ...prev]
          );
        }
        setNeedsShopOnboarding(needsOnboarding);
        if (nextMembership) {
          // Active shop member -> transition straight to READY (never Company Setup)
          setOwnerCompanySetupRequested(false);
          setManualShopChoiceRequested(false);
          void fetchShopMembers(nextMembership.shop_id).catch(() => []);
          void fetchShopInviteCodes(nextMembership.shop_id).catch(() => []);
          void executeSync(nextProfile, nextMembership);
        }
        if (error) setAuthError(error);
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
    if (!settings || !isOnline || !profile || !membership?.shop_id || membership.shop_id === 'local-offline-shop') return;
    if (!membership.is_active) return;
    return subscribeRealtimeCloudSync(settings.syncConfig, membership.shop_id, () => {
      setLastMessage('Live update received from shop counter');
    });
  }, [
    settings?.syncConfig.provider,
    settings?.syncConfig.endpointUrl,
    settings?.syncConfig.realtimeEnabled,
    profile?.google_sub,
    membership?.shop_id,
    membership?.is_active,
    isOnline,
  ]);

  // 6. Live Supabase Realtime `postgres_changes` on `shop_members` (instant permission toggles & Revoke Access)
  useEffect(() => {
    if (!isOnline || !profile || !membership?.shop_id || membership.shop_id === 'local-offline-shop') return;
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
    setAvailableShops([]);
    setNeedsShopOnboarding(false);
    setManualShopChoiceRequested(false);
    setOwnerCompanySetupRequested(false);
    setOfflineLocalModeAccepted(false);
    setOfflineLocalModeAcceptedSync(false);
    setAuthError('');
    setLastError('');
  }, []);

  const continueOfflineLocalMode = useCallback(() => {
    setOfflineLocalModeAccepted(true);
    setOfflineLocalModeAcceptedSync(true);
    setManualShopChoiceRequested(false);
    setOwnerCompanySetupRequested(false);
  }, []);

  const openOnboardingModal = useCallback(() => {
    setOwnerCompanySetupRequested(false);
    setManualShopChoiceRequested(true);
  }, []);

  const dismissOnboardingModal = useCallback(() => {
    setManualShopChoiceRequested(false);
    setOwnerCompanySetupRequested(false);
  }, []);

  const chooseCreateOwnerShop = useCallback(() => {
    setManualShopChoiceRequested(false);
    setOwnerCompanySetupRequested(true);
  }, []);

  const backToShopChoice = useCallback(() => {
    setOwnerCompanySetupRequested(false);
    setManualShopChoiceRequested(true);
  }, []);

  const createShop = useCallback(
    async (payload: CreateShopPayload) => {
      const created = await createShopAsOwner({
        shopName: payload.shopName,
        gstin: payload.gstin,
        stateCode: payload.stateCode,
        stateName: payload.stateName,
        financialYear: payload.financialYear,
        openingCashBalance: payload.openingCashBalance,
        profile: profileRef.current,
      });
      setMembership(created);
      membershipRef.current = created;
      setAvailableShops((prev) => [
        created,
        ...prev.filter((s) => s.shop_id !== created.shop_id),
      ]);
      setNeedsShopOnboarding(false);
      setOwnerCompanySetupRequested(false);
      setManualShopChoiceRequested(false);
      setOfflineLocalModeAccepted(true);
      setOfflineLocalModeAcceptedSync(true);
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
      // Staff invite-code path: transition directly to READY — NEVER show Company Setup
      setMembership(joined);
      membershipRef.current = joined;
      setAvailableShops((prev) => [
        joined,
        ...prev.filter((s) => s.shop_id !== joined.shop_id),
      ]);
      setNeedsShopOnboarding(false);
      setOwnerCompanySetupRequested(false);
      setManualShopChoiceRequested(false);
      setOfflineLocalModeAccepted(true);
      setOfflineLocalModeAcceptedSync(true);
      await refreshShopTeam();
      await executeSync(profileRef.current, joined);
      return joined;
    },
    [executeSync, refreshShopTeam]
  );

  const switchActiveShop = useCallback(
    async (shopId: string) => {
      const target = availableShops.find((s) => s.shop_id === shopId);
      if (!target) return;
      setMembership(target);
      membershipRef.current = target;
      setCachedMembershipSync(target);
      await updateSyncMeta({
        active_membership: target,
        last_pulled_at: 0,
      }).catch(() => undefined);
      await applyShopMembershipToLocalSettings(target, settingsRef.current);
      setLastMessage(`Switched active shop to ${target.shop_name}`);
      await refreshShopTeam();
      await executeSync(profileRef.current, target);
    },
    [availableShops, executeSync, refreshShopTeam]
  );

  const removeQueuedItem = useCallback(async (envelopeId: string, outboxIds: string[] = []) => {
    await deleteQueuedSyncItem(envelopeId, outboxIds);
  }, []);

  const syncNow = useCallback(async () => {
    await executeSync();
    await refreshShopTeam();
  }, [executeSync, refreshShopTeam]);

  const syncState: SyncVisualState = useMemo(() => {
    if (isSyncing) return 'syncing';
    if (!isOnline) return 'offline';
    if (
      settings?.syncConfig.provider === 'supabase' &&
      (!isSupabaseConfigured || !profile || !membership || membership.shop_id === 'local-offline-shop') &&
      !settings.syncConfig.endpointUrl
    ) {
      return 'offline';
    }
    if (settings?.syncConfig.provider === 'none') return 'offline';
    if (lastError) return 'error';
    return 'synced';
  }, [isSyncing, isOnline, settings?.syncConfig.provider, settings?.syncConfig.endpointUrl, profile, membership, lastError]);

  return {
    isSupabaseConfigured,
    onboardingState,
    profile,
    membership,
    availableShops,
    needsShopOnboarding,
    onboardingModalOpen: onboardingState === 'NEEDS_SHOP_CHOICE',
    isOnline,
    isSigningIn,
    authError,
    syncState,
    pendingCount,
    queuedItems,
    lastSyncedAt,
    lastMessage,
    syncLogs,
    shopMembers,
    inviteCodes,
    signIn,
    signOut,
    syncNow,
    removeQueuedItem,
    createShop,
    joinShopWithCode,
    switchActiveShop,
    refreshShopTeam,
    continueOfflineLocalMode,
    openOnboardingModal,
    dismissOnboardingModal,
    chooseCreateOwnerShop,
    backToShopChoice,
  };
}
