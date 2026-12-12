import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../config/supabaseClient';
import {
  attachUserIdToPendingRecords,
  db,
  generateId,
  getCachedGoogleProfileSync,
  getCachedMembershipSync,
  saveSettings,
  setCachedGoogleProfileSync,
  setCachedMembershipSync,
  updateSyncMeta,
} from '../db/database';
import {
  generateInviteCode,
  getDefaultPermissionsForRole,
  isValidInviteCodeFormat,
  normalizeInviteCode,
} from '../engine/rbac';
import type {
  CompanySettings,
  GoogleUserProfile,
  ShopInviteCode,
  ShopMemberPermissions,
  ShopMembership,
  ShopRole,
} from '../types/models';

const LOCAL_OFFLINE_SHOP_ID = 'local-offline-shop';

function extractProfileFromSupabaseUser(user: User): GoogleUserProfile {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const name =
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    user.email ||
    'Shop User';
  const avatar =
    (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
    (typeof meta.picture === 'string' && meta.picture) ||
    '';
  return {
    google_sub: user.id,
    email: (user.email ?? '').toLowerCase(),
    name,
    avatar_url: avatar,
    signed_in_at: Date.now(),
  };
}

function normalizePermissions(
  role: ShopRole,
  raw: unknown
): ShopMemberPermissions {
  const defaults = getDefaultPermissionsForRole(role);
  if (!raw || typeof raw !== 'object') return defaults;
  return {
    ...defaults,
    ...(raw as Partial<ShopMemberPermissions>),
  };
}

function mapMembershipRow(
  row: {
    id: string;
    shop_id: string;
    user_id?: string;
    email: string;
    display_name: string;
    role: ShopRole;
    device_prefix?: string;
    permissions?: unknown;
    is_active: boolean;
    joined_at?: string;
    shops?:
      | { id: string; name: string; gstin?: string; financial_year?: string }
      | Array<{ id: string; name: string; gstin?: string; financial_year?: string }>
      | null;
  },
  user: User
): ShopMembership {
  const email = (user.email ?? '').toLowerCase();
  const shopObj = Array.isArray(row.shops) ? row.shops[0] : row.shops;
  const role: ShopRole = row.role || 'COUNTER_OPERATOR';
  return {
    member_id: row.id,
    shop_id: row.shop_id,
    shop_name: shopObj?.name || 'My Shop',
    gstin: shopObj?.gstin || '',
    financial_year: shopObj?.financial_year || 'FY 2026-27',
    user_id: row.user_id || user.id,
    email: row.email || email,
    display_name: row.display_name || user.user_metadata?.full_name || email,
    role,
    device_prefix:
      row.device_prefix || (role === 'OWNER' ? 'OWN-' : role === 'ACCOUNTANT' ? 'ACC-' : 'C1-'),
    permissions: normalizePermissions(role, row.permissions),
    is_active: Boolean(row.is_active),
    joined_at: row.joined_at,
  };
}

/**
 * Fetches all shops owned or joined by the signed-in user for instant multi-shop switching.
 */
export async function fetchAllMembershipsFromSupabase(user: User): Promise<ShopMembership[]> {
  if (!supabase) return [];
  const email = (user.email ?? '').toLowerCase();
  if (!email && !user.id) return [];

  const { data, error } = await supabase
    .from('shop_members')
    .select(
      'id, shop_id, user_id, email, display_name, role, device_prefix, permissions, is_active, joined_at, shops(id, name, gstin, financial_year)'
    )
    .or(`user_id.eq.${user.id},email.ilike.${email}`)
    .order('joined_at', { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(error.message || 'Could not load shop memberships from Supabase.');
  }

  const rows = (data ?? []) as Array<Parameters<typeof mapMembershipRow>[0]>;
  const seen = new Set<string>();
  const list: ShopMembership[] = [];
  for (const row of rows) {
    if (seen.has(row.shop_id)) continue;
    seen.add(row.shop_id);
    list.push(mapMembershipRow(row, user));
  }
  return list;
}

/**
 * Queries Supabase `shop_members` + `shops` for the signed-in user's email / UID.
 */
export async function fetchMembershipFromSupabase(
  user: User
): Promise<{ membership: ShopMembership | null; memberships: ShopMembership[]; revoked: boolean }> {
  const all = await fetchAllMembershipsFromSupabase(user);
  if (all.length === 0) {
    return { membership: null, memberships: [], revoked: false };
  }
  const activeList = all.filter((m) => m.is_active);
  const cached = getCachedMembershipSync();
  const preferred =
    (cached ? activeList.find((m) => m.shop_id === cached.shop_id) : undefined) ??
    activeList[0] ??
    all[0];

  return {
    membership: preferred,
    memberships: activeList.length > 0 ? activeList : all,
    revoked: !preferred.is_active,
  };
}

/**
 * Syncs local Dexie CompanySettings with the active cloud Shop name, prefix, and setup completion.
 */
export async function applyShopMembershipToLocalSettings(
  membership: ShopMembership,
  settings?: CompanySettings
): Promise<void> {
  const current = settings ?? (await db.settings.get('default'));
  if (!current) return;

  const cleanName = membership.shop_name?.trim() || current.firmName;
  const updatedFirms = current.firms.map((f) =>
    f.id === current.activeFirmId
      ? {
          ...f,
          firmName: cleanName,
          firmNameHi: cleanName,
          gstin: membership.gstin || f.gstin,
          financialYear: membership.financial_year || f.financialYear,
        }
      : f
  );

  const nextSettings: CompanySettings = {
    ...current,
    firmName: cleanName,
    firmNameHi: cleanName,
    gstin: membership.gstin || current.gstin,
    financialYear: membership.financial_year || current.financialYear,
    deviceVoucherPrefix: membership.device_prefix || current.deviceVoucherPrefix || 'OWN-',
    firms: updatedFirms,
    setupCompleted: true,
    syncConfig: {
      ...current.syncConfig,
      provider: isSupabaseConfigured ? 'supabase' : current.syncConfig.provider,
    },
  };

  // Persist quietly so joining a shop doesn't overwrite owner's cloud settings
  await db.settings.put(nextSettings);
}

/**
 * Initializes offline-resilient Supabase Auth + Shop Membership listener.
 * Never logs out or blocks access if browser is offline or VITE_SUPABASE_* is unset.
 */
export function initSupabaseAuth(callbacks: {
  onSessionState: (state: {
    profile: GoogleUserProfile | null;
    membership: ShopMembership | null;
    memberships?: ShopMembership[];
    needsOnboarding: boolean;
    error?: string;
  }) => void;
}): () => void {
  // 1. Immediately hydrate from offline cache so zero-internet boot never logs out
  const cachedProfile = getCachedGoogleProfileSync();
  const cachedMembership = getCachedMembershipSync();
  if (cachedProfile) {
    callbacks.onSessionState({
      profile: cachedProfile,
      membership: cachedMembership,
      memberships: cachedMembership ? [cachedMembership] : [],
      needsOnboarding: isSupabaseConfigured && !cachedMembership,
    });
  }

  if (!supabase) {
    return () => {};
  }

  let unmounted = false;

  const handleSession = async (session: Session | null) => {
    if (unmounted) return;

    if (!session?.user) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        // Stay unlocked with offline cached session
        callbacks.onSessionState({
          profile: getCachedGoogleProfileSync(),
          membership: getCachedMembershipSync(),
          needsOnboarding: false,
        });
        return;
      }
      const existingCached = getCachedGoogleProfileSync();
      callbacks.onSessionState({
        profile: existingCached,
        membership: getCachedMembershipSync(),
        needsOnboarding: false,
      });
      return;
    }

    const profile = extractProfileFromSupabaseUser(session.user);
    setCachedGoogleProfileSync(profile);
    await updateSyncMeta({ cached_profile: profile }).catch(() => undefined);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      callbacks.onSessionState({
        profile,
        membership: getCachedMembershipSync(),
        needsOnboarding: false,
      });
      return;
    }

    try {
      const { membership, memberships } = await fetchMembershipFromSupabase(session.user);
      if (unmounted) return;
      setCachedMembershipSync(membership);
      await updateSyncMeta({ active_membership: membership }).catch(() => undefined);
      if (membership) {
        await applyShopMembershipToLocalSettings(membership);
        await attachUserIdToPendingRecords(
          profile.google_sub,
          membership.shop_id,
          membership.email,
          membership.role
        );
      }
      callbacks.onSessionState({
        profile,
        membership,
        memberships,
        needsOnboarding: !membership,
      });
    } catch (err) {
      if (unmounted) return;
      const fallbackMem = getCachedMembershipSync();
      callbacks.onSessionState({
        profile,
        membership: fallbackMem,
        memberships: fallbackMem ? [fallbackMem] : [],
        needsOnboarding: !fallbackMem,
        error: err instanceof Error ? err.message : 'Unable to verify shop membership.',
      });
    }
  };

  void supabase.auth.getSession().then(({ data }) => handleSession(data.session));

  const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
    void handleSession(session);
  });

  return () => {
    unmounted = true;
    authListener.subscription.unsubscribe();
  };
}

/**
 * Triggers Google OAuth sign-in via Supabase (`supabase.auth.signInWithOAuth({ provider: 'google' })`).
 */
export async function signInWithGoogleSupabase(): Promise<void> {
  if (!supabase) {
    throw new Error(
      'Supabase cloud sync is not configured in environment variables (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). KhataPanna is running in 100% offline local Dexie.js mode.'
    );
  }
  const redirectTo =
    typeof window !== 'undefined' ? window.location.origin : undefined;

  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });
  if (error) {
    throw new Error(error.message || 'Google Sign-In failed.');
  }
}

/**
 * Signs out of Supabase Auth and clears cached profile & active shop membership.
 */
export async function signOutSupabase(): Promise<void> {
  setCachedGoogleProfileSync(null);
  setCachedMembershipSync(null);
  await updateSyncMeta({ cached_profile: null, active_membership: null }).catch(() => undefined);
  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch {
      // Allow offline sign-out cleanly
    }
  }
}

/**
 * Onboarding Option 1: "Create My Shop (Owner)"
 * Creates `shops` and `shop_members` (`role: 'OWNER'`) in Supabase, updates header Firm Name,
 * and tags local pending Dexie records with `shop_id`.
 */
export async function createShopAsOwner(params: {
  shopName: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  financialYear?: string;
  openingCashBalance?: number;
  profile: GoogleUserProfile | null;
}): Promise<ShopMembership> {
  const cleanName = params.shopName.trim() || 'My Shop';
  const cleanGstin = (params.gstin ?? '').trim().toUpperCase();
  const fy = params.financialYear || 'FY 2026-27';
  const openCash = Math.max(0, Number(params.openingCashBalance) || 0);
  const ownerPermissions = getDefaultPermissionsForRole('OWNER');

  const applyOwnerDetailsToLocalDexie = async (shopPrefix: string) => {
    const current = await db.settings.get('default');
    if (!current) return;
    const nextStateCode = params.stateCode || current.stateCode;
    const nextStateName = params.stateName || current.stateName;
    const updatedFirms = current.firms.map((f) =>
      f.id === current.activeFirmId
        ? {
            ...f,
            firmName: cleanName,
            firmNameHi: cleanName,
            gstin: cleanGstin,
            financialYear: fy,
            stateCode: nextStateCode,
            stateName: nextStateName,
          }
        : f
    );
    await saveSettings({
      ...current,
      firmName: cleanName,
      firmNameHi: cleanName,
      gstin: cleanGstin,
      financialYear: fy,
      stateCode: nextStateCode,
      stateName: nextStateName,
      openingCashBalance: openCash,
      deviceVoucherPrefix: shopPrefix,
      firms: updatedFirms,
      setupCompleted: true,
    });
  };

  if (supabase && params.profile) {
    const { data: userRes } = await supabase.auth.getUser();
    const uid = userRes.user?.id || params.profile.google_sub;
    const email = (userRes.user?.email || params.profile.email).toLowerCase();

    const { data: shopRow, error: shopErr } = await supabase
      .from('shops')
      .insert({
        name: cleanName,
        gstin: cleanGstin,
        financial_year: fy,
        owner_user_id: uid,
        owner_email: email,
      })
      .select('id, name, gstin, financial_year')
      .single();

    if (shopErr || !shopRow) {
      throw new Error(shopErr?.message || 'Failed to create shop in Supabase.');
    }

    const { data: memberRow, error: memErr } = await supabase
      .from('shop_members')
      .insert({
        shop_id: shopRow.id,
        user_id: uid,
        email,
        display_name: params.profile.name || email,
        role: 'OWNER',
        device_prefix: 'OWN-',
        permissions: ownerPermissions,
        is_active: true,
      })
      .select('id, shop_id, user_id, email, display_name, role, device_prefix, permissions, is_active, joined_at')
      .single();

    if (memErr || !memberRow) {
      throw new Error(memErr?.message || 'Shop created, but failed to create Owner membership.');
    }

    const membership: ShopMembership = {
      member_id: memberRow.id,
      shop_id: shopRow.id,
      shop_name: shopRow.name,
      gstin: shopRow.gstin || '',
      financial_year: shopRow.financial_year || fy,
      user_id: uid,
      email,
      display_name: memberRow.display_name || params.profile.name,
      role: 'OWNER',
      device_prefix: memberRow.device_prefix || 'OWN-',
      permissions: ownerPermissions,
      is_active: true,
      joined_at: memberRow.joined_at,
    };

    setCachedMembershipSync(membership);
    await updateSyncMeta({ active_membership: membership });
    await db.staff_members.put(membership);
    await applyOwnerDetailsToLocalDexie(membership.device_prefix || 'OWN-');
    await attachUserIdToPendingRecords(uid, membership.shop_id, email, 'OWNER');
    return membership;
  }

  // Offline / Unconfigured fallback: save locally to Dexie settings & staff table
  await applyOwnerDetailsToLocalDexie('');

  const localMembership: ShopMembership = {
    member_id: 'local_owner',
    shop_id: LOCAL_OFFLINE_SHOP_ID,
    shop_name: cleanName,
    gstin: cleanGstin,
    financial_year: fy,
    email: params.profile?.email || 'owner@local.shop',
    display_name: params.profile?.name || 'Owner (Admin)',
    role: 'OWNER',
    device_prefix: 'OWN-',
    permissions: ownerPermissions,
    is_active: true,
    joined_at: new Date().toISOString(),
  };
  await db.staff_members.put(localMembership);
  return localMembership;
}

/**
 * Onboarding Option 2: "Join Shop with Owner's Code (Staff)"
 * Calls `supabase.rpc('redeem_invite_code', { p_code, p_display_name })`,
 * stores returned shop_id, role, permissions locally.
 */
export async function redeemShopInviteCode(params: {
  code: string;
  displayName?: string;
  profile: GoogleUserProfile | null;
}): Promise<ShopMembership> {
  const cleanCode = normalizeInviteCode(params.code);
  if (!isValidInviteCodeFormat(cleanCode)) {
    throw new Error('Please enter a valid 6-character invite code from your Shop Owner.');
  }
  const cleanName = (params.displayName || params.profile?.name || '').trim();

  if (!supabase || !params.profile) {
    // Allow local offline verification against Dexie invite_codes when signed out or offline
    const localCode = await db.invite_codes
      .where('code')
      .equals(cleanCode)
      .filter((c) => c.is_active)
      .first();
    if (!localCode) {
      throw new Error(
        isSupabaseConfigured && !params.profile
          ? 'Please sign in with Google first to join a cloud shop with your Owner\'s 6-character invite code.'
          : 'Cloud sync is offline/unconfigured and no matching local invite code was found on this device.'
      );
    }
    const role = localCode.role;
    const prefix = role === 'ACCOUNTANT' ? 'ACC-' : role === 'MANAGER' ? 'C2-' : 'C1-';
    const settings = await db.settings.get('default');
    const membership: ShopMembership = {
      member_id: generateId('mem'),
      shop_id: localCode.shop_id,
      shop_name: settings?.firmName || 'My Business',
      gstin: settings?.gstin || '',
      financial_year: settings?.financialYear || 'FY 2026-27',
      email: params.profile?.email || `${role.toLowerCase()}@local.shop`,
      display_name: cleanName || role,
      role,
      device_prefix: prefix,
      permissions: getDefaultPermissionsForRole(role),
      is_active: true,
      joined_at: new Date().toISOString(),
    };
    await db.invite_codes.put({
      ...localCode,
      used_count: localCode.used_count + 1,
      is_active: localCode.single_use ? false : localCode.is_active,
    });
    await db.staff_members.put(membership);
    setCachedMembershipSync(membership);
    await updateSyncMeta({ active_membership: membership });
    await applyShopMembershipToLocalSettings(membership);
    return membership;
  }

  const { data, error } = await supabase.rpc('redeem_invite_code', {
    p_code: cleanCode,
    p_display_name: cleanName,
  });

  if (error) {
    throw new Error(error.message || 'Could not redeem invite code.');
  }

  const res = (data ?? {}) as {
    member_id?: string;
    shop_id?: string;
    shop_name?: string;
    gstin?: string;
    financial_year?: string;
    role?: ShopRole;
    device_prefix?: string;
    permissions?: unknown;
    is_active?: boolean;
  };

  if (!res.shop_id || !res.role) {
    throw new Error('Invite code response was incomplete. Please try again.');
  }

  const role: ShopRole = res.role;
  const membership: ShopMembership = {
    member_id: res.member_id || generateId('mem'),
    shop_id: res.shop_id,
    shop_name: res.shop_name || 'Joined Shop',
    gstin: res.gstin || '',
    financial_year: res.financial_year || 'FY 2026-27',
    user_id: params.profile?.google_sub,
    email: params.profile?.email || '',
    display_name: cleanName || params.profile?.name || params.profile?.email || role,
    role,
    device_prefix: res.device_prefix || (role === 'ACCOUNTANT' ? 'ACC-' : 'C1-'),
    permissions: normalizePermissions(role, res.permissions),
    is_active: res.is_active !== false,
    joined_at: new Date().toISOString(),
  };

  setCachedMembershipSync(membership);
  await updateSyncMeta({ active_membership: membership, last_pulled_at: 0 });
  await applyShopMembershipToLocalSettings(membership);
  await attachUserIdToPendingRecords(
    params.profile?.google_sub || '',
    membership.shop_id,
    membership.email,
    membership.role
  );

  return membership;
}

/**
 * Fetches all members for the active shop (Supabase when online & connected, else Dexie local cache).
 */
export async function fetchShopMembers(shopId?: string): Promise<ShopMembership[]> {
  const targetShopId = shopId || LOCAL_OFFLINE_SHOP_ID;

  if (supabase && shopId && shopId !== LOCAL_OFFLINE_SHOP_ID && navigator.onLine) {
    const { data, error } = await supabase
      .from('shop_members')
      .select('id, shop_id, user_id, email, display_name, role, device_prefix, permissions, is_active, joined_at')
      .eq('shop_id', shopId)
      .order('joined_at', { ascending: true });

    if (!error && Array.isArray(data)) {
      const activeShopName = getCachedMembershipSync()?.shop_name || 'My Shop';
      const mapped: ShopMembership[] = data.map((row) => {
        const role = (row.role as ShopRole) || 'COUNTER_OPERATOR';
        return {
          member_id: row.id as string,
          shop_id: row.shop_id as string,
          shop_name: activeShopName,
          user_id: row.user_id as string | undefined,
          email: row.email as string,
          display_name: (row.display_name as string) || (row.email as string),
          role,
          device_prefix: (row.device_prefix as string) || 'C1-',
          permissions: normalizePermissions(role, row.permissions),
          is_active: Boolean(row.is_active),
          joined_at: row.joined_at as string | undefined,
        };
      });
      await db.staff_members.bulkPut(mapped);
      return mapped;
    }
  }

  const localRows = await db.staff_members.where('shop_id').equals(targetShopId).toArray();
  return localRows;
}

/**
 * Updates live permission switches (`canEditBills`, `canDeleteBills`, `canGiveDiscount`, `canViewGST`, `canViewProfit`)
 * for a staff member in Supabase `shop_members` (broadcast instantly via Realtime) + Dexie cache.
 */
export async function updateShopMemberPermissions(
  member: ShopMembership,
  patch: Partial<ShopMemberPermissions>
): Promise<ShopMembership> {
  const nextPermissions: ShopMemberPermissions = {
    ...member.permissions,
    ...patch,
  };
  const updated: ShopMembership = { ...member, permissions: nextPermissions };

  if (supabase && member.shop_id !== LOCAL_OFFLINE_SHOP_ID) {
    const { error } = await supabase
      .from('shop_members')
      .update({
        permissions: nextPermissions,
        updated_at: new Date().toISOString(),
      })
      .eq('id', member.member_id)
      .eq('shop_id', member.shop_id);
    if (error) {
      throw new Error(error.message || 'Failed to update staff permissions.');
    }
  }

  await db.staff_members.put(updated);
  return updated;
}

/**
 * Revokes or restores a staff member's access immediately (`is_active: false/true`).
 */
export async function setShopMemberActive(
  member: ShopMembership,
  isActive: boolean
): Promise<ShopMembership> {
  const updated: ShopMembership = { ...member, is_active: isActive };

  if (supabase && member.shop_id !== LOCAL_OFFLINE_SHOP_ID) {
    const { error } = await supabase
      .from('shop_members')
      .update({
        is_active: isActive,
        updated_at: new Date().toISOString(),
      })
      .eq('id', member.member_id)
      .eq('shop_id', member.shop_id);
    if (error) {
      throw new Error(error.message || 'Failed to update staff access status.');
    }
  }

  await db.staff_members.put(updated);
  return updated;
}

/**
 * Fetches all owner-generated invite codes for the active shop.
 */
export async function fetchShopInviteCodes(shopId?: string): Promise<ShopInviteCode[]> {
  const targetShopId = shopId || LOCAL_OFFLINE_SHOP_ID;

  if (supabase && shopId && shopId !== LOCAL_OFFLINE_SHOP_ID && navigator.onLine) {
    const { data, error } = await supabase
      .from('invite_codes')
      .select('id, shop_id, code, role, label, single_use, used_count, is_active, created_by_email, created_at')
      .eq('shop_id', shopId)
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      const mapped: ShopInviteCode[] = data.map((row) => ({
        id: row.id as string,
        shop_id: row.shop_id as string,
        code: row.code as string,
        role: row.role as Exclude<ShopRole, 'OWNER'>,
        label: (row.label as string) || '',
        single_use: Boolean(row.single_use),
        used_count: Number(row.used_count ?? 0),
        is_active: Boolean(row.is_active),
        created_by_email: (row.created_by_email as string) || '',
        created_at: (row.created_at as string) || new Date().toISOString(),
      }));
      await db.invite_codes.bulkPut(mapped);
      return mapped;
    }
  }

  const localRows = await db.invite_codes.where('shop_id').equals(targetShopId).toArray();
  return localRows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * Generates an UNLIMITED number of 6-character invite codes for COUNTER_OPERATOR, ACCOUNTANT, or MANAGER.
 */
export async function createShopInviteCode(params: {
  shopId?: string;
  role: Exclude<ShopRole, 'OWNER'>;
  singleUse: boolean;
  label?: string;
  createdByEmail: string;
}): Promise<ShopInviteCode> {
  const targetShopId = params.shopId || LOCAL_OFFLINE_SHOP_ID;
  const code = generateInviteCode();
  const cleanLabel = (params.label || '').trim().slice(0, 60);

  if (supabase && params.shopId && params.shopId !== LOCAL_OFFLINE_SHOP_ID) {
    const { data, error } = await supabase
      .from('invite_codes')
      .insert({
        shop_id: params.shopId,
        code,
        role: params.role,
        label: cleanLabel,
        single_use: params.singleUse,
        is_active: true,
        created_by_email: params.createdByEmail,
      })
      .select('id, shop_id, code, role, label, single_use, used_count, is_active, created_by_email, created_at')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Could not generate invite code.');
    }

    const created: ShopInviteCode = {
      id: data.id as string,
      shop_id: data.shop_id as string,
      code: data.code as string,
      role: data.role as Exclude<ShopRole, 'OWNER'>,
      label: (data.label as string) || '',
      single_use: Boolean(data.single_use),
      used_count: Number(data.used_count ?? 0),
      is_active: Boolean(data.is_active),
      created_by_email: (data.created_by_email as string) || params.createdByEmail,
      created_at: (data.created_at as string) || new Date().toISOString(),
    };
    await db.invite_codes.put(created);
    return created;
  }

  // Offline / Local Dexie persistence so unlimited code generation works smoothly offline too
  const localInvite: ShopInviteCode = {
    id: generateId('invcode'),
    shop_id: targetShopId,
    code,
    role: params.role,
    label: cleanLabel,
    single_use: params.singleUse,
    used_count: 0,
    is_active: true,
    created_by_email: params.createdByEmail || 'owner@local.shop',
    created_at: new Date().toISOString(),
  };
  await db.invite_codes.put(localInvite);
  return localInvite;
}

export async function revokeShopInviteCode(invite: ShopInviteCode): Promise<void> {
  if (supabase && invite.shop_id !== LOCAL_OFFLINE_SHOP_ID) {
    const { error } = await supabase
      .from('invite_codes')
      .update({ is_active: false })
      .eq('id', invite.id)
      .eq('shop_id', invite.shop_id);
    if (error) {
      throw new Error(error.message || 'Could not revoke invite code.');
    }
  }
  await db.invite_codes.put({ ...invite, is_active: false });
}

/**
 * Subscribes to Supabase Realtime `postgres_changes` on `shop_members` filtered by `shop_id`.
 * Enables live permission switches and instant access revocation across all counters!
 */
export function subscribeToShopMembersRealtime(
  shopId: string,
  onMemberUpdate: (updatedMember: ShopMembership) => void
): () => void {
  if (!supabase || !shopId || shopId === LOCAL_OFFLINE_SHOP_ID) {
    return () => {};
  }

  const client = supabase;
  const channel = client
    .channel(`shop-members-${shopId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'shop_members',
        filter: `shop_id=eq.${shopId}`,
      },
      (payload) => {
        const row = (payload.new || {}) as Record<string, unknown>;
        if (!row || typeof row.id !== 'string' || typeof row.role !== 'string') return;
        const role = row.role as ShopRole;
        const activeShopName = getCachedMembershipSync()?.shop_name || 'My Shop';
        const mapped: ShopMembership = {
          member_id: row.id,
          shop_id: String(row.shop_id || shopId),
          shop_name: activeShopName,
          user_id: typeof row.user_id === 'string' ? row.user_id : undefined,
          email: String(row.email || ''),
          display_name: String(row.display_name || row.email || ''),
          role,
          device_prefix: String(row.device_prefix || 'C1-'),
          permissions: normalizePermissions(role, row.permissions),
          is_active: row.is_active !== false,
          joined_at: typeof row.joined_at === 'string' ? row.joined_at : undefined,
        };
        void db.staff_members.put(mapped);
        onMemberUpdate(mapped);
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
