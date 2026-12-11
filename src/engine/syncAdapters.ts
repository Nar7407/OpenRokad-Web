import type { SyncConfig, SyncEntityType, SyncEnvelope, SyncOutboxRecord } from '../types/models';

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

/**
 * Deterministic Last-Write-Wins comparator:
 * 1. Newer UTC `updated_at` always wins.
 * 2. Exact timestamp tie breaks deterministically by lexicographical `device_id`.
 */
export function isIncomingEnvelopeNewer(
  local: Pick<SyncEnvelope, 'updated_at' | 'device_id'>,
  incoming: Pick<SyncEnvelope, 'updated_at' | 'device_id'>
): boolean {
  if (incoming.updated_at !== local.updated_at) {
    return incoming.updated_at > local.updated_at;
  }
  return (incoming.device_id || '') > (local.device_id || '');
}

/**
 * Last-Write-Wins (LWW) deterministic merge between local and remote event-sourced envelopes.
 * Identical contract to companion Android Room `sync_events` / `sync_outbox` tables.
 */
export function mergeSyncEnvelopes(
  localEvents: SyncEnvelope[],
  incomingEvents: SyncEnvelope[]
): {
  toApplyLocally: SyncEnvelope[];
  toPushRemotely: SyncEnvelope[];
  conflictsResolved: number;
} {
  const localMap = new Map<string, SyncEnvelope>();
  for (const ev of localEvents) {
    const prev = localMap.get(ev.id);
    if (!prev || isIncomingEnvelopeNewer(prev, ev)) {
      localMap.set(ev.id, ev);
    }
  }

  const incomingMap = new Map<string, SyncEnvelope>();
  for (const ev of incomingEvents) {
    const prev = incomingMap.get(ev.id);
    if (!prev || isIncomingEnvelopeNewer(prev, ev)) {
      incomingMap.set(ev.id, ev);
    }
  }

  const toApplyLocally: SyncEnvelope[] = [];
  const toPushRemotely: SyncEnvelope[] = [];
  let conflictsResolved = 0;

  for (const [id, remoteEv] of incomingMap.entries()) {
    const localEv = localMap.get(id);
    if (!localEv) {
      toApplyLocally.push({ ...remoteEv, sync_status: 'synced' });
    } else if (isIncomingEnvelopeNewer(localEv, remoteEv)) {
      toApplyLocally.push({ ...remoteEv, sync_status: 'synced' });
      conflictsResolved++;
    } else if (isIncomingEnvelopeNewer(remoteEv, localEv)) {
      toPushRemotely.push(localEv);
      conflictsResolved++;
    }
  }

  for (const [id, localEv] of localMap.entries()) {
    if (!incomingMap.has(id) && localEv.sync_status !== 'synced') {
      toPushRemotely.push(localEv);
    }
  }

  return { toApplyLocally, toPushRemotely, conflictsResolved };
}

export interface DriveDeltaBatchFile {
  format: 'openrokad_delta_v1';
  device_id: string;
  user_id: string;
  created_at: number;
  count: number;
  deltas: SyncOutboxRecord[];
}

export interface DriveSyncManifest {
  format: 'openrokad_manifest_v1';
  user_id: string;
  updated_at: number;
  latest_device_id: string;
  files: Array<{
    fileId: string;
    name: string;
    device_id: string;
    created_at: number;
    count: number;
  }>;
}

export function buildDriveDeltaFileName(deviceId: string, timestamp: number): string {
  const safeDev = (deviceId || 'DEV').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'DEV';
  return `delta_${safeDev}_${Math.floor(timestamp)}.json`;
}

export function outboxRecordToEnvelope(rec: SyncOutboxRecord): SyncEnvelope {
  return {
    id: `${rec.entity_type}:${rec.entity_id}`,
    shop_id: rec.shop_id,
    entity_type: rec.entity_type,
    entity_id: rec.entity_id,
    updated_at: rec.updated_at,
    device_id: rec.device_id,
    user_id: rec.user_id,
    actor_email: rec.actor_email,
    actor_role: rec.actor_role,
    is_deleted: Boolean(rec.is_deleted),
    payload: rec.payload,
    sync_status: rec.sync_status,
  };
}

/**
 * Safely validates and extracts SyncEnvelopes from an external or cloud delta payload,
 * enforcing user_id / shop_id isolation and entity_type allowlisting.
 */
export function parseDeltaBatchPayload(
  raw: unknown,
  expectedUserId?: string,
  expectedShopId?: string
): SyncEnvelope[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as Partial<DriveDeltaBatchFile> & { events?: SyncEnvelope[] };
  const list: unknown[] = Array.isArray(obj.deltas)
    ? obj.deltas
    : Array.isArray(obj.events)
      ? obj.events
      : [];

  const result: SyncEnvelope[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<SyncOutboxRecord> & { id?: string };
    if (!rec.entity_type || !ALLOWED_ENTITY_TYPES.has(rec.entity_type)) continue;
    if (typeof rec.updated_at !== 'number' || !Number.isFinite(rec.updated_at)) continue;
    if (!rec.payload || typeof rec.payload !== 'object') continue;

    // Enforce shop isolation when expectedShopId is specified
    if (expectedShopId && rec.shop_id && rec.shop_id !== expectedShopId) {
      continue;
    }

    // Enforce account isolation when both sides specify a user_id
    if (expectedUserId && rec.user_id && rec.user_id !== expectedUserId) {
      continue;
    }

    const payloadId = String((rec.payload as Record<string, unknown>).id || '');
    const entityId = rec.entity_id || payloadId || (rec.id?.includes(':') ? rec.id.split(':')[1] : rec.id || '');
    if (!entityId) continue;

    result.push({
      id: `${rec.entity_type}:${entityId}`,
      shop_id: typeof rec.shop_id === 'string' ? rec.shop_id : expectedShopId,
      entity_type: rec.entity_type,
      entity_id: entityId,
      updated_at: rec.updated_at,
      device_id: typeof rec.device_id === 'string' ? rec.device_id : 'REMOTE',
      user_id: typeof rec.user_id === 'string' ? rec.user_id : expectedUserId || '',
      actor_email: typeof rec.actor_email === 'string' ? rec.actor_email : undefined,
      actor_role: rec.actor_role,
      is_deleted: Boolean(rec.is_deleted),
      payload: rec.payload as Record<string, unknown>,
      sync_status: 'synced',
    });
  }

  return result;
}

export function validateHttpEndpointUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Generates an Android Room compatible SQLite SQL dump script
 * with the exact `sync_events` table schema and INSERT OR REPLACE statements.
 */
export function generateRoomSqliteSqlDump(envelopes: SyncEnvelope[]): string {
  const lines: string[] = [
    '-- KhataPanna Event-Sourced SQLite Dump (Android Room Compatible)',
    `-- Generated: ${new Date().toISOString()}`,
    'BEGIN TRANSACTION;',
    'CREATE TABLE IF NOT EXISTS sync_events (',
    '  id TEXT PRIMARY KEY NOT NULL,',
    '  entity_type TEXT NOT NULL,',
    '  updated_at INTEGER NOT NULL,',
    '  device_id TEXT NOT NULL,',
    '  is_deleted INTEGER NOT NULL DEFAULT 0,',
    '  payload TEXT NOT NULL',
    ');',
    'CREATE INDEX IF NOT EXISTS idx_sync_events_updated_at ON sync_events(updated_at);',
    '',
  ];

  const esc = (s: string) => s.replace(/'/g, "''");

  for (const ev of envelopes) {
    const payloadJson = esc(JSON.stringify(ev.payload));
    lines.push(
      `INSERT OR REPLACE INTO sync_events (id, entity_type, updated_at, device_id, is_deleted, payload) VALUES ('${esc(
        ev.id
      )}', '${esc(ev.entity_type)}', ${Math.floor(ev.updated_at)}, '${esc(
        ev.device_id
      )}', ${ev.is_deleted ? 1 : 0}, '${payloadJson}');`
    );
  }

  lines.push('COMMIT;');
  return lines.join('\n');
}

/**
 * Password-based AES-GCM encryption for offline backup files using Web Crypto API.
 */
export async function encryptBackupPayload(
  envelopes: SyncEnvelope[],
  passphrase: string
): Promise<string> {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const plaintext = enc.encode(
    JSON.stringify({
      format: 'khatapanna_event_backup_v1',
      exported_at: Date.now(),
      count: envelopes.length,
      events: envelopes,
    })
  );

  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  const toB64 = (bytes: Uint8Array) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };

  return JSON.stringify(
    {
      format: 'khatapanna_encrypted_backup_v1',
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      salt: toB64(salt),
      iv: toB64(iv),
      ciphertext: toB64(new Uint8Array(cipherBuf)),
    },
    null,
    2
  );
}

export async function decryptBackupPayload(
  encryptedJson: string,
  passphrase: string
): Promise<SyncEnvelope[]> {
  const parsed = JSON.parse(encryptedJson) as {
    format?: string;
    salt?: string;
    iv?: string;
    ciphertext?: string;
    events?: SyncEnvelope[];
  };

  // Support plain event JSON files as well
  if (Array.isArray(parsed.events)) {
    return parsed.events;
  }

  if (parsed.format !== 'khatapanna_encrypted_backup_v1' || !parsed.salt || !parsed.iv || !parsed.ciphertext) {
    throw new Error('Unrecognized backup file format');
  }

  const fromB64 = (str: string) => {
    const bin = atob(str);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  };

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const salt = fromB64(parsed.salt);
  const iv = fromB64(parsed.iv);
  const ciphertext = fromB64(parsed.ciphertext);

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  const inner = JSON.parse(dec.decode(plainBuf)) as { events: SyncEnvelope[] };
  return inner.events ?? [];
}

/**
 * PocketBase / Supabase / Local Wi-Fi LAN HTTP Delta Sync Adapter.
 * Pushes dirty local envelopes and pulls remote envelopes updated since `lastSyncedAt`,
 * filtered by `userId` when signed in with Google.
 */
export async function runRemoteSync(
  config: SyncConfig,
  localEvents: SyncEnvelope[],
  userId?: string
): Promise<{
  ok: boolean;
  message: string;
  pulledEvents: SyncEnvelope[];
  pushedCount: number;
}> {
  const since = config.lastSyncedAt ?? 0;
  const dirty = localEvents.filter((e) => e.sync_status !== 'synced');

  if (config.provider === 'none') {
    return {
      ok: false,
      message: 'Select Supabase Realtime, PocketBase, or Local Wi-Fi LAN Peer to run live sync.',
      pulledEvents: [],
      pushedCount: 0,
    };
  }

  const rawBaseUrl = config.provider === 'lan_peer' ? config.lanPeerUrl : config.endpointUrl;
  const baseUrl = validateHttpEndpointUrl(rawBaseUrl);
  if (!baseUrl) {
    return {
      ok: false,
      message: 'Please enter a valid http:// or https:// server or LAN peer URL before syncing.',
      pulledEvents: [],
      pushedCount: 0,
    };
  }

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.provider === 'supabase' && config.apiKeyOrToken) {
      headers['apikey'] = config.apiKeyOrToken;
      headers['Authorization'] = `Bearer ${config.apiKeyOrToken}`;
    } else if (config.apiKeyOrToken) {
      headers['Authorization'] = `Bearer ${config.apiKeyOrToken}`;
    }

    if (config.provider === 'pocketbase') {
      for (const ev of dirty) {
        await fetch(`${baseUrl}/api/collections/sync_events/records`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: ev.id,
            entity_type: ev.entity_type,
            entity_id: ev.entity_id || ev.id.split(':')[1] || ev.id,
            updated_at: ev.updated_at,
            device_id: ev.device_id,
            user_id: userId || ev.user_id || '',
            is_deleted: ev.is_deleted,
            payload: ev.payload,
          }),
        });
      }
      const safeUserFilter = userId
        ? `&&user_id='${userId.replace(/[^a-zA-Z0-9_@.-]/g, '')}'`
        : '';
      const filterExpr = encodeURIComponent(`(updated_at>${since}${safeUserFilter})`);
      const res = await fetch(
        `${baseUrl}/api/collections/sync_events/records?filter=${filterExpr}&perPage=500`,
        { headers }
      );
      if (!res.ok) throw new Error(`PocketBase responded with ${res.status}`);
      const data = (await res.json()) as { items?: SyncEnvelope[] };
      return {
        ok: true,
        message: `Synced with PocketBase (${dirty.length} pushed, ${data.items?.length ?? 0} pulled).`,
        pulledEvents: data.items ?? [],
        pushedCount: dirty.length,
      };
    }

    if (config.provider === 'supabase') {
      if (dirty.length > 0) {
        const pushRes = await fetch(`${baseUrl}/rest/v1/sync_events`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify(
            dirty.map(({ sync_status: _s, ...rest }) => ({
              ...rest,
              entity_id: rest.entity_id || rest.id.split(':')[1] || rest.id,
              user_id: userId || rest.user_id || '',
            }))
          ),
        });
        if (!pushRes.ok) throw new Error(`Supabase push failed (${pushRes.status})`);
      }
      const userQuery = userId ? `&user_id=eq.${encodeURIComponent(userId)}` : '';
      const pullRes = await fetch(
        `${baseUrl}/rest/v1/sync_events?updated_at=gt.${since}${userQuery}&order=updated_at.asc`,
        { headers }
      );
      if (!pullRes.ok) throw new Error(`Supabase pull failed (${pullRes.status})`);
      const pulled = (await pullRes.json()) as SyncEnvelope[];
      return {
        ok: true,
        message: `Synced with Supabase (${dirty.length} pushed, ${pulled.length} pulled).`,
        pulledEvents: pulled,
        pushedCount: dirty.length,
      };
    }

    // Local Wi-Fi LAN Peer Sync (HTTP endpoint /sync/delta exposed by companion Android or PC peer)
    const res = await fetch(`${baseUrl}/sync/delta`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ since, user_id: userId || '', events: dirty }),
    });
    if (!res.ok) throw new Error(`LAN peer responded with ${res.status}`);
    const body = (await res.json()) as { events?: SyncEnvelope[] };
    return {
      ok: true,
      message: `LAN Wi-Fi peer synced (${dirty.length} sent, ${body.events?.length ?? 0} received).`,
      pulledEvents: body.events ?? [],
      pushedCount: dirty.length,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Offline or unreachable endpoint (${err instanceof Error ? err.message : 'Network error'}). All entries remain safely queued locally.`,
      pulledEvents: [],
      pushedCount: 0,
    };
  }
}

export interface PenDriveDeltaPackage {
  format: 'khatapanna_pendrive_delta_v1';
  source_device_id: string;
  exported_at: number;
  checksum: string;
  auto_wipe_requested: boolean;
  events: SyncEnvelope[];
}

export function computeSimpleChecksum(events: SyncEnvelope[]): string {
  let hash = 2166136261;
  const raw = events.map((e) => `${e.id}:${e.updated_at}:${e.is_deleted ? 1 : 0}`).join('|');
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

/**
 * Creates a portable USB Pen-Drive delta transfer package containing only
 * unsynced (or all) event envelopes with an integrity checksum for verified merge & auto-wipe.
 */
export function buildPenDriveDeltaPackage(
  deviceId: string,
  envelopes: SyncEnvelope[],
  onlyPending: boolean,
  autoWipeRequested: boolean
): PenDriveDeltaPackage {
  const selected = onlyPending
    ? envelopes.filter((e) => e.sync_status !== 'synced')
    : envelopes;
  return {
    format: 'khatapanna_pendrive_delta_v1',
    source_device_id: deviceId,
    exported_at: Date.now(),
    checksum: computeSimpleChecksum(selected),
    auto_wipe_requested: autoWipeRequested,
    events: selected,
  };
}

export function verifyPenDriveDeltaPackage(pkg: PenDriveDeltaPackage): {
  valid: boolean;
  expectedChecksum: string;
  eventCount: number;
} {
  if (!pkg || pkg.format !== 'khatapanna_pendrive_delta_v1' || !Array.isArray(pkg.events)) {
    return { valid: false, expectedChecksum: '', eventCount: 0 };
  }
  const expectedChecksum = computeSimpleChecksum(pkg.events);
  return {
    valid: expectedChecksum === pkg.checksum,
    expectedChecksum,
    eventCount: pkg.events.length,
  };
}

