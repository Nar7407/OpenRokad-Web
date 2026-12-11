import type {
  CompanySettings,
  GoogleUserProfile,
  SyncConfig,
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
  markOutboxRecordsSynced,
  updateSyncMeta,
} from '../db/database';
import {
  buildDriveDeltaFileName,
  mergeSyncEnvelopes,
  outboxRecordToEnvelope,
  parseDeltaBatchPayload,
  runRemoteSync,
  validateHttpEndpointUrl,
  type DriveDeltaBatchFile,
  type DriveSyncManifest,
} from '../engine/syncAdapters';
import { clearInMemoryAccessToken, getInMemoryAccessToken } from './googleAuth';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface AutoSyncRunResult {
  ok: boolean;
  needsToken?: boolean;
  offline?: boolean;
  pushed: number;
  pulled: number;
  conflicts: number;
  message: string;
}

async function driveJsonFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    clearInMemoryAccessToken();
    throw new Error('AUTH_TOKEN_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive API ${res.status}: ${errText.slice(0, 140)}`);
  }
  return (await res.json()) as T;
}

async function listAppDataFiles(accessToken: string): Promise<DriveFileMeta[]> {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    fields: 'files(id,name,modifiedTime)',
    pageSize: '200',
    orderBy: 'modifiedTime asc',
  });
  const data = await driveJsonFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_FILES_API}?${params.toString()}`,
    accessToken
  );
  return data.files ?? [];
}

async function downloadAppDataJson<T>(fileId: string, accessToken: string): Promise<T> {
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`;
  return driveJsonFetch<T>(url, accessToken);
}

async function uploadAppDataJsonFile(
  fileName: string,
  payload: unknown,
  accessToken: string,
  existingFileId?: string
): Promise<DriveFileMeta> {
  const boundary = `openrokad_boundary_${Date.now().toString(36)}`;
  const metadata = existingFileId
    ? { name: fileName, mimeType: 'application/json' }
    : { name: fileName, parents: ['appDataFolder'], mimeType: 'application/json' };

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    JSON.stringify(payload),
    `--${boundary}--`,
  ].join('\r\n');

  const url = existingFileId
    ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,modifiedTime`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime`;

  return driveJsonFetch<DriveFileMeta>(url, accessToken, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });
}

/**
 * Zero-Server Google Drive `appDataFolder` Incremental Delta Sync:
 * 1. Pulls any unseen `delta_<device_id>_<timestamp>.json` files from private `appDataFolder`.
 * 2. Applies remote changes using deterministic LWW (updated_at + device_id tie-break).
 * 3. Pushes pending local `sync_outbox` records as a new immutable delta file & updates `manifest.json`.
 */
export async function syncWithGoogleDriveAppData(
  profile: GoogleUserProfile,
  accessToken: string
): Promise<AutoSyncRunResult> {
  const deviceId = getOrCreateDeviceId();
  const meta = await getSyncMeta();
  const seenFileIds = new Set<string>(meta.synced_file_ids ?? []);

  // 1. List private appDataFolder files
  const files = await listAppDataFiles(accessToken);
  const manifestFile = files.find((f) => f.name === 'manifest.json');
  const deltaFiles = files.filter(
    (f) => f.name.startsWith('delta_') && f.name.endsWith('.json')
  );

  // 2. Pull unseen remote delta files (including from companion Android app under same Google account)
  const incomingEnvelopes: SyncEnvelope[] = [];
  const newlyReadFileIds: string[] = [];
  let maxRemoteTs = meta.last_pulled_at || 0;

  for (const file of deltaFiles) {
    if (seenFileIds.has(file.id)) continue;
    try {
      const rawJson = await downloadAppDataJson<unknown>(file.id, accessToken);
      const parsed = parseDeltaBatchPayload(rawJson, profile.google_sub);
      for (const env of parsed) {
        incomingEnvelopes.push(env);
        if (env.updated_at > maxRemoteTs) maxRemoteTs = env.updated_at;
      }
      newlyReadFileIds.push(file.id);
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_TOKEN_EXPIRED') throw err;
      // Skip malformed external file safely
    }
  }

  let pulledApplied = 0;
  let conflictsResolved = 0;
  if (incomingEnvelopes.length > 0) {
    const res = await applyIncomingEnvelopesDetailed(incomingEnvelopes);
    pulledApplied = res.applied;
    conflictsResolved = res.conflictsResolved;
  }

  // 3. Flush local pending outbox records into an immutable delta file
  const pendingOutbox = await getPendingOutboxRecords();
  // Also catch any pending sync_events that weren't in outbox (e.g. upgraded from v3)
  const pendingEvents = await db.sync_events.where('sync_status').equals('pending').toArray();
  const outboxEntityKeys = new Set(pendingOutbox.map((o) => `${o.entity_type}:${o.entity_id}`));
  const fallbackOutbox = pendingEvents
    .filter((e) => !outboxEntityKeys.has(e.id))
    .map((e) => ({
      id: `out_mig_${e.id}`,
      entity_type: e.entity_type,
      entity_id: e.entity_id || e.id.split(':')[1] || e.id,
      updated_at: e.updated_at,
      device_id: e.device_id || deviceId,
      user_id: e.user_id || profile.google_sub,
      is_deleted: e.is_deleted,
      payload: e.payload,
      sync_status: 'pending' as const,
    }));

  const toPush = [...pendingOutbox, ...fallbackOutbox].map((r) => ({
    ...r,
    user_id: r.user_id || profile.google_sub,
  }));

  let pushedCount = 0;
  let uploadedFileMeta: DriveFileMeta | null = null;
  const now = Date.now();

  if (toPush.length > 0) {
    const batchFileName = buildDriveDeltaFileName(deviceId, now);
    const batchPayload: DriveDeltaBatchFile = {
      format: 'openrokad_delta_v1',
      device_id: deviceId,
      user_id: profile.google_sub,
      created_at: now,
      count: toPush.length,
      deltas: toPush,
    };
    uploadedFileMeta = await uploadAppDataJsonFile(batchFileName, batchPayload, accessToken);
    pushedCount = toPush.length;

    // Mark pushed records as synced locally
    await markOutboxRecordsSynced(
      pendingOutbox.map((r) => r.id),
      toPush.map((r) => outboxRecordToEnvelope(r).id)
    );
    await markAllEventsSynced();

    // Update manifest.json with the latest index of delta files
    let prevManifestFiles: DriveSyncManifest['files'] = [];
    if (manifestFile) {
      try {
        const existingManifest = await downloadAppDataJson<DriveSyncManifest>(
          manifestFile.id,
          accessToken
        );
        if (Array.isArray(existingManifest?.files)) {
          prevManifestFiles = existingManifest.files;
        }
      } catch {
        // Reconstruct manifest cleanly if unreadable
      }
    }

    const nextManifest: DriveSyncManifest = {
      format: 'openrokad_manifest_v1',
      user_id: profile.google_sub,
      updated_at: now,
      latest_device_id: deviceId,
      files: [
        ...prevManifestFiles.filter((f) => f.fileId !== uploadedFileMeta!.id),
        {
          fileId: uploadedFileMeta.id,
          name: batchFileName,
          device_id: deviceId,
          created_at: now,
          count: pushedCount,
        },
      ].slice(-500),
    };

    const savedManifest = await uploadAppDataJsonFile(
      'manifest.json',
      nextManifest,
      accessToken,
      manifestFile?.id || meta.manifest_file_id
    );
    seenFileIds.add(uploadedFileMeta.id);
    for (const id of newlyReadFileIds) seenFileIds.add(id);

    await updateSyncMeta({
      last_pulled_at: Math.max(maxRemoteTs, now),
      last_pushed_at: now,
      synced_file_ids: Array.from(seenFileIds),
      manifest_file_id: savedManifest.id,
    });
  } else {
    for (const id of newlyReadFileIds) seenFileIds.add(id);
    await updateSyncMeta({
      last_pulled_at: Math.max(maxRemoteTs, now),
      synced_file_ids: Array.from(seenFileIds),
      manifest_file_id: manifestFile?.id || meta.manifest_file_id,
    });
  }

  const msg =
    pushedCount === 0 && pulledApplied === 0
      ? 'Google Drive up to date'
      : `Google Drive synced (${pushedCount} pushed, ${pulledApplied} pulled${
          conflictsResolved > 0 ? `, ${conflictsResolved} LWW resolved` : ''
        })`;

  await appendSyncLog({
    timestamp: now,
    provider: 'google_drive',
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
 * Unified Automatic Sync Orchestrator across Google Drive (Zero-Server Default),
 * Supabase, PocketBase, and Local Wi-Fi LAN Peer.
 */
export async function runUnifiedAutoSync(
  settings: CompanySettings,
  profile: GoogleUserProfile | null
): Promise<AutoSyncRunResult> {
  const provider = settings.syncConfig.provider;

  if (provider === 'none') {
    return {
      ok: true,
      pushed: 0,
      pulled: 0,
      conflicts: 0,
      message: 'Offline-only mode active.',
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

  // Default: Zero-Server Google Drive appDataFolder Sync
  if (provider === 'google_drive') {
    if (!profile) {
      return {
        ok: false,
        needsToken: true,
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        message: 'Sign in with Google to enable automatic Drive sync.',
      };
    }

    const token = getInMemoryAccessToken();
    if (!token) {
      return {
        ok: false,
        needsToken: true,
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        message: 'Session resumed offline. Click Resume Drive Sync to refresh Google Drive access.',
      };
    }

    try {
      const result = await syncWithGoogleDriveAppData(profile, token);
      // Persist lastSyncedAt quietly without emitting a recursive pending sync loop
      await db.settings.put({
        ...settings,
        syncConfig: { ...settings.syncConfig, lastSyncedAt: Date.now() },
      });
      return result;
    } catch (err) {
      const isAuthErr = err instanceof Error && err.message === 'AUTH_TOKEN_EXPIRED';
      const msg = isAuthErr
        ? 'Google Drive token expired — click Resume Drive Sync to reconnect.'
        : err instanceof Error
          ? err.message
          : 'Google Drive sync error';
      await appendSyncLog({
        timestamp: Date.now(),
        provider: 'google_drive',
        direction: 'bidirectional',
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        status: 'error',
        message: msg,
      });
      return {
        ok: false,
        needsToken: isAuthErr,
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        message: msg,
      };
    }
  }

  // Optional: Real-time Cloud Sync (Supabase / PocketBase / Local Wi-Fi LAN Peer)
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
 * Optional sub-second real-time listener for PocketBase (SSE) or Supabase (Realtime WebSocket).
 * Triggers `onRemoteEvent()` silently when remote mutations arrive for the same user_id.
 */
export function subscribeRealtimeCloudSync(
  config: SyncConfig,
  userId: string | undefined,
  onRemoteEvent: () => void
): () => void {
  if (!config.realtimeEnabled) return () => {};
  const baseUrl = validateHttpEndpointUrl(config.endpointUrl);
  if (!baseUrl) return () => {};

  // PocketBase Server-Sent Events (/api/realtime)
  if (config.provider === 'pocketbase' && typeof EventSource !== 'undefined') {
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
      const handleDelta = () => onRemoteEvent();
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

  // Supabase Realtime Phoenix WebSocket
  if (config.provider === 'supabase' && config.apiKeyOrToken && typeof WebSocket !== 'undefined') {
    try {
      const wsBase = baseUrl.replace(/^http/, 'ws');
      const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(config.apiKeyOrToken)}&vsn=1.0.0`;
      const ws = new WebSocket(wsUrl);
      let hbTimer: ReturnType<typeof setInterval> | null = null;
      let ref = 1;

      ws.onopen = () => {
        const filter = userId ? `user_id=eq.${userId}` : undefined;
        ws.send(
          JSON.stringify({
            topic: 'realtime:public:sync_events',
            event: 'phx_join',
            payload: {
              config: {
                postgres_changes: [
                  {
                    event: '*',
                    schema: 'public',
                    table: 'sync_events',
                    ...(filter ? { filter } : {}),
                  },
                ],
              },
            },
            ref: String(ref++),
          })
        );
        hbTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(ref++) }));
          }
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as { event?: string };
          if (msg.event === 'postgres_changes') {
            onRemoteEvent();
          }
        } catch {
          // Ignore non-JSON frames
        }
      };

      return () => {
        if (hbTimer) clearInterval(hbTimer);
        ws.close();
      };
    } catch {
      return () => {};
    }
  }

  return () => {};
}
