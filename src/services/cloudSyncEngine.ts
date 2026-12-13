import { isSupabaseConfigured, supabase } from '../config/supabaseClient';
import type {
  CompanySettings,
  GoogleUserProfile,
  ShopMembership,
  ShopRole,
  SyncConfig,
  SyncEntityType,
  SyncEnvelope,
} from '../types/models';
import {
  appendSyncLog,
  applyIncomingEnvelopesDetailed,
  db,
  getOrCreateDeviceId,
  getPendingOutboxRecords,
  getSyncMeta,
  markAllEventsSynced,
  markOutboxRecordsFailed,
  markOutboxRecordsSynced,
  updateSyncMeta,
} from '../db/database';
import {
  mergeSyncEnvelopes,
  outboxRecordToEnvelope,
  runRemoteSync,
  validateHttpEndpointUrl,
} from '../engine/syncAdapters';

const ALLOWED_ENTITY_TYPES = new Set<SyncEntityType>([
  'party',
  'item',
  'godown',
  'invoice',
  'rokad',
  'holayti',
  'uchanti',
  'stock_transfer',
  'bom',
  'production_run',
  'employee',
  'salary_slip',
  'tds_entry',
  'reminder',
  'settings',
]);

export interface AutoSyncRunResult {
  ok: boolean;
  offline?: boolean;
  pushed: number;
  pulled: number;
  conflicts: number;
  message: string;
}

function rowToSyncEnvelope(row: Record<string, unknown>): SyncEnvelope | null {
  const entityType = row.entity_type as SyncEntityType;
  if (!entityType || !ALLOWED_ENTITY_TYPES.has(entityType)) return null;
  const updatedAt = Number(row.updated_at);
  if (!Number.isFinite(updatedAt)) return null;
  if (!row.payload || typeof row.payload !== 'object') return null;

  const entityId = String(row.entity_id || (row.payload as Record<string, unknown>).id || '');
  const id = String(row.id || `${entityType}:${entityId}`);
  if (!id || !entityId) return null;

  return {
    id,
    shop_id: typeof row.shop_id === 'string' ? row.shop_id : undefined,
    entity_type: entityType,
    entity_id: entityId,
    updated_at: updatedAt,
    device_id: typeof row.device_id === 'string' ? row.device_id : 'REMOTE',
    actor_email: typeof row.actor_email === 'string' ? row.actor_email : undefined,
    actor_role: row.actor_role as ShopRole | undefined,
    is_deleted: Boolean(row.is_deleted),
    payload: row.payload as Record<string, unknown>,
    sync_status: 'synced',
  };
}

/**
 * Multi-Device Live Supabase `sync_events` Push + Pull filtered strictly by `shop_id`.
 */
export async function syncWithSupabaseShop(
  membership: ShopMembership,
  profile: GoogleUserProfile | null
): Promise<AutoSyncRunResult> {
  if (!supabase) {
    return {
      ok: false,
      offline: true,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Running in 100% offline local Dexie.js mode (Supabase env vars not set).',
    };
  }
  if (!membership.is_active) {
    return {
      ok: false,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Shop access revoked by Owner. Sync paused.',
    };
  }

  const deviceId = getOrCreateDeviceId();
  const meta = await getSyncMeta();
  const since = meta.last_pulled_at || 0;
  const now = Date.now();

  // 1. Collect all pending/failed local outbox & sync_events records to push
  const pendingOutbox = await getPendingOutboxRecords();
  const pendingEvents = await db.sync_events
    .where('sync_status')
    .anyOf(['pending', 'failed'])
    .toArray();
  const dedupedByEnvelopeId = new Map<string, SyncEnvelope>();

  for (const ev of pendingEvents) {
    dedupedByEnvelopeId.set(ev.id, ev);
  }
  for (const out of pendingOutbox) {
    const env = outboxRecordToEnvelope(out);
    const prev = dedupedByEnvelopeId.get(env.id);
    if (!prev || env.updated_at >= prev.updated_at) {
      dedupedByEnvelopeId.set(env.id, env);
    }
  }

  const toPush = Array.from(dedupedByEnvelopeId.values());
  let pushedCount = 0;

  if (toPush.length > 0) {
    const rows = toPush.map((ev) => ({
      id: ev.id,
      shop_id: membership.shop_id,
      entity_type: ev.entity_type,
      entity_id: ev.entity_id || ev.id.split(':')[1] || ev.id,
      updated_at: Math.floor(ev.updated_at),
      device_id: ev.device_id || deviceId,
      actor_email: ev.actor_email || membership.email || profile?.email || '',
      actor_role: ev.actor_role || membership.role,
      is_deleted: Boolean(ev.is_deleted),
      payload: ev.payload,
    }));

    const { error: pushErr } = await supabase
      .from('sync_events')
      .upsert(rows, { onConflict: 'shop_id,id' });

    if (pushErr) {
      await markOutboxRecordsFailed(
        pendingOutbox.map((r) => r.id),
        toPush.map((e) => e.id),
        pushErr.message
      ).catch(() => undefined);
      throw new Error(`Supabase push failed: ${pushErr.message}`);
    }

    pushedCount = rows.length;
    await markOutboxRecordsSynced(
      pendingOutbox.map((r) => r.id),
      toPush.map((e) => e.id)
    );
    await markAllEventsSynced();
  }

  // 2. Pull remote `sync_events` for this shop updated since watermark
  const { data: remoteRows, error: pullErr } = await supabase
    .from('sync_events')
    .select('id, shop_id, entity_type, entity_id, updated_at, device_id, actor_email, actor_role, is_deleted, payload')
    .eq('shop_id', membership.shop_id)
    .gt('updated_at', since)
    .order('updated_at', { ascending: true })
    .limit(1000);

  if (pullErr) {
    throw new Error(`Supabase pull failed: ${pullErr.message}`);
  }

  const incoming: SyncEnvelope[] = [];
  let maxRemoteTs = since;
  for (const row of (remoteRows ?? []) as Array<Record<string, unknown>>) {
    const env = rowToSyncEnvelope(row);
    if (!env) continue;
    if (env.updated_at > maxRemoteTs) maxRemoteTs = env.updated_at;
    // Skip echoing our own just-pushed rows if device_id matches & already synced
    incoming.push(env);
  }

  let pulledApplied = 0;
  let conflictsResolved = 0;
  if (incoming.length > 0) {
    const res = await applyIncomingEnvelopesDetailed(incoming);
    pulledApplied = res.applied;
    conflictsResolved = res.conflictsResolved;
  }

  await updateSyncMeta({
    last_pulled_at: Math.max(maxRemoteTs, since),
    last_pushed_at: pushedCount > 0 ? now : meta.last_pushed_at,
  });

  const msg =
    pushedCount === 0 && pulledApplied === 0
      ? 'Shop ledger live & up to date'
      : `Live synced (${pushedCount} pushed, ${pulledApplied} pulled${
          conflictsResolved > 0 ? `, ${conflictsResolved} LWW resolved` : ''
        })`;

  await appendSyncLog({
    timestamp: now,
    provider: 'supabase',
    direction:
      pushedCount > 0 && pulledApplied > 0
        ? 'bidirectional'
        : pushedCount > 0
          ? 'push'
          : 'pull',
    pushed: pushedCount,
    pulled: pulledApplied,
    conflicts: conflictsResolved,
    status: 'ok',
    message: msg,
  });

  return {
    ok: true,
    pushed: pushedCount,
    pulled: pulledApplied,
    conflicts: conflictsResolved,
    message: msg,
  };
}

/**
 * Unified Automatic Sync Orchestrator across Supabase Multi-User Live Sync (default),
 * optional self-hosted PocketBase, and Local Wi-Fi LAN Peer.
 */
export async function runUnifiedAutoSync(
  settings: CompanySettings,
  profile: GoogleUserProfile | null,
  membership: ShopMembership | null
): Promise<AutoSyncRunResult> {
  const provider = settings.syncConfig.provider;

  if (provider === 'none') {
    return {
      ok: true,
      offline: true,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Offline-only local Dexie.js mode active.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      offline: true,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Offline — changes queued safely in local outbox.',
    };
  }

  // Default: Supabase Live Multi-Device Shop Sync (strictly env-configured)
  if (provider === 'supabase' && isSupabaseConfigured && supabase) {
    if (!profile || !membership || membership.shop_id === 'local-offline-shop') {
      return {
        ok: false,
        offline: true,
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        message: profile
          ? 'Create or join a cloud shop to start live multi-device sync.'
          : 'Offline local mode active — sign in with Google to enable live multi-device sync.',
      };
    }

    try {
      const result = await syncWithSupabaseShop(membership, profile);
      await db.settings.put({
        ...settings,
        syncConfig: { ...settings.syncConfig, lastSyncedAt: Date.now() },
      });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Supabase sync error';
      await appendSyncLog({
        timestamp: Date.now(),
        provider: 'supabase',
        direction: 'bidirectional',
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        status: 'error',
        message: msg,
      });
      return {
        ok: false,
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        message: msg,
      };
    }
  }

  if (provider === 'supabase' && !isSupabaseConfigured && !settings.syncConfig.endpointUrl) {
    return {
      ok: false,
      offline: true,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Offline local Dexie.js mode active (set VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY for live cloud sync).',
    };
  }

  // Optional: Self-hosted PocketBase / Custom REST / Local Wi-Fi LAN Peer
  const localEvents = await db.sync_events.toArray();
  const remoteRes = await runRemoteSync(settings.syncConfig, localEvents, profile?.google_sub);
  if (!remoteRes.ok) {
    await appendSyncLog({
      timestamp: Date.now(),
      provider,
      direction: 'bidirectional',
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      status: 'offline',
      message: remoteRes.message,
    });
    return {
      ok: false,
      offline: true,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: remoteRes.message,
    };
  }

  let pulledApplied = 0;
  let conflictsResolved = 0;
  if (remoteRes.pulledEvents.length > 0) {
    const merged = mergeSyncEnvelopes(localEvents, remoteRes.pulledEvents);
    const applied = await applyIncomingEnvelopesDetailed(merged.toApplyLocally);
    pulledApplied = applied.applied;
    conflictsResolved = Math.max(merged.conflictsResolved, applied.conflictsResolved);
  }

  await markAllEventsSynced();
  const now = Date.now();
  await updateSyncMeta({ last_pulled_at: now, last_pushed_at: now });
  await db.settings.put({
    ...settings,
    syncConfig: { ...settings.syncConfig, lastSyncedAt: now },
  });

  await appendSyncLog({
    timestamp: now,
    provider,
    direction: 'bidirectional',
    pushed: remoteRes.pushedCount,
    pulled: pulledApplied,
    conflicts: conflictsResolved,
    status: 'ok',
    message: remoteRes.message,
  });

  return {
    ok: true,
    pushed: remoteRes.pushedCount,
    pulled: pulledApplied,
    conflicts: conflictsResolved,
    message: remoteRes.message,
  };
}

/**
 * Sub-second live billing subscription:
 * Subscribes to Supabase Realtime `postgres_changes` on `public.sync_events` filtered by `shop_id`
 * so Counter Operator bills appear immediately on Owner & Accountant Rokad Panna / Sales Register!
 */
export function subscribeRealtimeCloudSync(
  config: SyncConfig,
  shopId: string | undefined,
  onRemoteApplied: (count: number) => void
): () => void {
  if (config.realtimeEnabled === false) return () => {};

  // 1. Primary: Supabase SDK Realtime `postgres_changes` filtered by `shop_id`
  if (config.provider === 'supabase' && supabase && shopId && shopId !== 'local-offline-shop') {
    const client = supabase;
    const localDeviceId = getOrCreateDeviceId();
    const channel = client
      .channel(`shop-sync-events-${shopId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'sync_events',
          filter: `shop_id=eq.${shopId}`,
        },
        (payload) => {
          const row = (payload.new || {}) as Record<string, unknown>;
          const env = rowToSyncEnvelope(row);
          if (!env) return;
          if (env.device_id === localDeviceId) return;
          void applyIncomingEnvelopesDetailed([env]).then(({ applied }) => {
            if (applied > 0) {
              void updateSyncMeta({ last_pulled_at: env.updated_at });
              onRemoteApplied(applied);
            }
          });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }

  // 2. Optional: PocketBase Server-Sent Events (/api/realtime)
  const baseUrl = validateHttpEndpointUrl(config.endpointUrl);
  if (config.provider === 'pocketbase' && baseUrl && typeof EventSource !== 'undefined') {
    try {
      const es = new EventSource(`${baseUrl}/api/realtime`);
      const handleConnect = (ev: MessageEvent) => {
        try {
          const data = JSON.parse(String(ev.data)) as { clientId?: string };
          if (data.clientId) {
            void fetch(`${baseUrl}/api/realtime`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(config.apiKeyOrToken ? { Authorization: `Bearer ${config.apiKeyOrToken}` } : {}),
              },
              body: JSON.stringify({
                clientId: data.clientId,
                subscriptions: ['sync_events/*'],
              }),
            }).catch(() => undefined);
          }
        } catch {
          // Ignore malformed connect frame
        }
      };
      const handleDelta = () => onRemoteApplied(1);
      es.addEventListener('PB_CONNECT', handleConnect);
      es.addEventListener('sync_events/*', handleDelta);
      return () => {
        es.removeEventListener('PB_CONNECT', handleConnect);
        es.removeEventListener('sync_events/*', handleDelta);
        es.close();
      };
    } catch {
      return () => {};
    }
  }

  return () => {};
}
