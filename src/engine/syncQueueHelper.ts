import type {
  Language,
  SyncEntityType,
  SyncEnvelope,
  SyncOutboxRecord,
} from '../types/models';
import { formatFinancialYear } from '../i18n/translations';

export interface QueuedSyncItem {
  /** Canonical envelope key `${entity_type}:${entity_id}` */
  envelopeId: string;
  /** All backing Dexie `sync_outbox` record IDs for this queued item */
  outboxIds: string[];
  entity_type: SyncEntityType;
  entity_id: string;
  updated_at: number;
  device_id: string;
  actor_email?: string;
  actor_role?: string;
  is_deleted: boolean;
  sync_status: 'pending' | 'failed';
  last_error?: string;
  payload: Record<string, unknown>;
}

export type QueueBannerState = 'signed_out' | 'offline' | 'ready' | 'empty';

export interface FormattedQueuedEvent {
  envelopeId: string;
  outboxIds: string[];
  voucherOrId: string;
  typeLabel: string;
  typeTone: 'emerald' | 'blue' | 'amber' | 'rose' | 'indigo' | 'slate';
  detailsLabel: string;
  amount: number | null;
  formattedTime: string;
  status: 'pending' | 'failed';
  lastError?: string;
  isDeleted: boolean;
  payload: Record<string, unknown>;
}

/**
 * Unifies pending/failed rows from Dexie `sync_events` and `sync_outbox` into a single
 * deduplicated chronological list (oldest first) so the Header badge count, Sync Queue
 * Inspector Modal, and Sync Settings Local Event Store always match 100%.
 */
export function mergeQueuedSyncItems(
  syncEvents: SyncEnvelope[],
  outboxRecords: SyncOutboxRecord[]
): QueuedSyncItem[] {
  const byEnvelope = new Map<string, QueuedSyncItem>();

  for (const ev of syncEvents) {
    if (ev.sync_status !== 'pending' && ev.sync_status !== 'failed') continue;
    const entityId =
      ev.entity_id || (ev.id.includes(':') ? ev.id.split(':').slice(1).join(':') : ev.id);
    const envelopeId = ev.id || `${ev.entity_type}:${entityId}`;
    const payload =
      ev.payload && typeof ev.payload === 'object'
        ? (ev.payload as Record<string, unknown>)
        : {};
    byEnvelope.set(envelopeId, {
      envelopeId,
      outboxIds: [],
      entity_type: ev.entity_type,
      entity_id: entityId,
      updated_at: Number(ev.updated_at) || 0,
      device_id: ev.device_id || '',
      actor_email: ev.actor_email,
      actor_role: ev.actor_role,
      is_deleted: Boolean(ev.is_deleted),
      sync_status: ev.sync_status,
      last_error: ev.last_error,
      payload,
    });
  }

  for (const out of outboxRecords) {
    if (out.sync_status !== 'pending' && out.sync_status !== 'failed') continue;
    const envelopeId = `${out.entity_type}:${out.entity_id}`;
    const payload =
      out.payload && typeof out.payload === 'object'
        ? (out.payload as Record<string, unknown>)
        : {};
    const existing = byEnvelope.get(envelopeId);
    if (!existing) {
      byEnvelope.set(envelopeId, {
        envelopeId,
        outboxIds: [out.id],
        entity_type: out.entity_type,
        entity_id: out.entity_id,
        updated_at: Number(out.updated_at) || 0,
        device_id: out.device_id || '',
        actor_email: out.actor_email,
        actor_role: out.actor_role,
        is_deleted: Boolean(out.is_deleted),
        sync_status: out.sync_status,
        last_error: out.last_error,
        payload,
      });
    } else {
      existing.outboxIds.push(out.id);
      if ((Number(out.updated_at) || 0) >= existing.updated_at) {
        existing.updated_at = Number(out.updated_at) || existing.updated_at;
        existing.payload = payload;
        existing.is_deleted = Boolean(out.is_deleted);
        existing.actor_email = out.actor_email || existing.actor_email;
        existing.actor_role = out.actor_role || existing.actor_role;
      }
      if (out.sync_status === 'failed') {
        existing.sync_status = 'failed';
        existing.last_error = out.last_error || existing.last_error;
      }
    }
  }

  return Array.from(byEnvelope.values()).sort((a, b) => a.updated_at - b.updated_at);
}

/**
 * Determines which status banner to display at the top of the Sync Queue Inspector modal.
 */
export function resolveQueueBannerState(params: {
  isSignedIn: boolean;
  isOnline: boolean;
  queuedCount: number;
}): QueueBannerState {
  if (!params.isSignedIn) return 'signed_out';
  if (!params.isOnline) return 'offline';
  if (params.queuedCount === 0) return 'empty';
  return 'ready';
}

function readString(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  return typeof v === 'string' ? v.trim() : '';
}

function readNumber(obj: Record<string, unknown>, key: string): number | null {
  const v = obj[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

function compactShortId(entityType: SyncEntityType, entityId: string): string {
  const clean = entityId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) return entityType.toUpperCase();
  if (clean.length <= 12) return clean.toUpperCase();
  const prefix = entityType.slice(0, 4).toUpperCase();
  return `${prefix}-${clean.slice(-6).toUpperCase()}`;
}

export function formatQueuedTimestamp(ts: number, lang: Language): string {
  if (!ts || !Number.isFinite(ts)) {
    return lang === 'hi' ? 'अज्ञात समय' : 'Unknown time';
  }
  const date = new Date(ts);
  if (lang === 'hi') {
    const dayMonth = date.toLocaleDateString('hi-IN', {
      day: 'numeric',
      month: 'short',
    });
    const hours24 = date.getHours();
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    const mins = String(date.getMinutes()).padStart(2, '0');
    const period = hours24 < 12 ? 'सुबह' : hours24 < 17 ? 'दोपहर' : hours24 < 20 ? 'शाम' : 'रात';
    return `${dayMonth}, ${period} ${hours12}:${mins}`;
  }
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function resolveTypeMeta(
  item: QueuedSyncItem,
  lang: Language
): { label: string; tone: FormattedQueuedEvent['typeTone'] } {
  const p = item.payload;
  const hi = lang === 'hi';

  switch (item.entity_type) {
    case 'invoice': {
      const invType = readString(p, 'type');
      switch (invType) {
        case 'sale':
          return { label: hi ? 'बिक्री बिल' : 'Sales Bill', tone: 'emerald' };
        case 'purchase':
          return { label: hi ? 'खरीद बिल' : 'Purchase Bill', tone: 'blue' };
        case 'estimate':
          return { label: hi ? 'अनुमान' : 'Estimate', tone: 'amber' };
        case 'challan':
          return { label: hi ? 'डिलीवरी चालान' : 'Delivery Challan', tone: 'indigo' };
        case 'vikray_parchi':
          return { label: hi ? 'विक्रय पर्ची' : 'Vikray Parchi', tone: 'amber' };
        case 'stock_only':
          return { label: hi ? 'स्टॉक प्रविष्टि' : 'Stock Entry', tone: 'slate' };
        case 'sales_order':
          return { label: hi ? 'बिक्री ऑर्डर' : 'Sales Order', tone: 'indigo' };
        case 'purchase_order':
          return { label: hi ? 'खरीद ऑर्डर' : 'Purchase Order', tone: 'blue' };
        default:
          return { label: hi ? 'बिल वाउचर' : 'Invoice', tone: 'emerald' };
      }
    }
    case 'rokad': {
      const vType = readString(p, 'voucherType');
      if (vType === 'BYAJ_DEBIT') {
        return { label: hi ? 'ब्याज प्रविष्टि' : 'Byaj Entry', tone: 'amber' };
      }
      const side = readString(p, 'side');
      if (side === 'jama') {
        return { label: hi ? 'रोकड़ जमा' : 'Rokad Jama', tone: 'emerald' };
      }
      return { label: hi ? 'रोकड़ नाम' : 'Rokad Naam', tone: 'rose' };
    }
    case 'party':
      return { label: hi ? 'पार्टी खाता' : 'Party', tone: 'indigo' };
    case 'item':
      return { label: hi ? 'स्टॉक आइटम' : 'Stock Item', tone: 'blue' };
    case 'godown':
      return { label: hi ? 'गोदाम' : 'Godown', tone: 'slate' };
    case 'holayti':
      return { label: hi ? 'होलायती' : 'Holayti', tone: 'amber' };
    case 'uchanti':
      return { label: hi ? 'उचंती' : 'Uchanti', tone: 'amber' };
    case 'stock_transfer':
      return { label: hi ? 'स्टॉक स्थानांतरण' : 'Stock Transfer', tone: 'blue' };
    case 'bom':
      return { label: hi ? 'निर्माण सूत्र' : 'BOM Recipe', tone: 'slate' };
    case 'production_run':
      return { label: hi ? 'उत्पादन प्रविष्टि' : 'Production', tone: 'indigo' };
    case 'employee':
      return { label: hi ? 'कर्मचारी' : 'Employee', tone: 'slate' };
    case 'salary_slip':
      return { label: hi ? 'वेतन पर्ची' : 'Salary Slip', tone: 'rose' };
    case 'tds_entry':
      return { label: hi ? 'टीडीएस प्रविष्टि' : 'TDS Entry', tone: 'amber' };
    case 'reminder':
      return { label: hi ? 'अनुस्मारक' : 'Reminder', tone: 'slate' };
    case 'settings':
      return { label: hi ? 'दुकान सेटिंग्स' : 'Shop Settings', tone: 'slate' };
  }
}

/**
 * Formats a raw QueuedSyncItem into clean human-readable fields for the Sync Queue Inspector.
 */
export function formatQueuedEventSummary(
  item: QueuedSyncItem,
  lang: Language
): FormattedQueuedEvent {
  const p = item.payload;
  const hi = lang === 'hi';
  const { label: typeLabel, tone: typeTone } = resolveTypeMeta(item, lang);

  let voucherOrId = '';
  let detailsLabel = '';
  let amount: number | null = null;

  switch (item.entity_type) {
    case 'invoice': {
      voucherOrId = readString(p, 'invoiceNo') || compactShortId('invoice', item.entity_id);
      const partyName = hi
        ? readString(p, 'partyNameHi') || readString(p, 'partyName')
        : readString(p, 'partyName');
      detailsLabel = partyName || (hi ? 'नकद ग्राहक' : 'Walk-in Customer');
      amount = readNumber(p, 'grandTotal');
      break;
    }
    case 'rokad': {
      voucherOrId = readString(p, 'voucherNo') || compactShortId('rokad', item.entity_id);
      const partyName = hi
        ? readString(p, 'partyNameHi') || readString(p, 'partyName')
        : readString(p, 'partyName');
      const narration = readString(p, 'narration');
      detailsLabel = partyName || narration || (hi ? 'रोकड़ प्रविष्टि' : 'Cash Entry');
      const cash = readNumber(p, 'cashAmount') ?? 0;
      const exp = readNumber(p, 'interestOrExpenseAmount') ?? 0;
      const disc = readNumber(p, 'discountAmount') ?? 0;
      const total = cash > 0 ? cash : exp > 0 ? exp : disc;
      amount = total > 0 ? total : null;
      break;
    }
    case 'party': {
      voucherOrId =
        readString(p, 'alias') || readString(p, 'phone') || compactShortId('party', item.entity_id);
      detailsLabel =
        (hi ? readString(p, 'nameHi') || readString(p, 'name') : readString(p, 'name')) ||
        (hi ? 'पार्टी खाता' : 'Party Account');
      const ob = readNumber(p, 'openingBalance');
      amount = ob !== null && ob !== 0 ? Math.abs(ob) : null;
      break;
    }
    case 'item': {
      voucherOrId =
        readString(p, 'articleNo') ||
        readString(p, 'barcode') ||
        compactShortId('item', item.entity_id);
      const brand = readString(p, 'brand');
      const name =
        (hi ? readString(p, 'nameHi') || readString(p, 'name') : readString(p, 'name')) ||
        (hi ? 'स्टॉक आइटम' : 'Stock Item');
      detailsLabel = brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} · ${name}` : name;
      const rate = readNumber(p, 'retailRate') ?? readNumber(p, 'wholesaleRate');
      amount = rate !== null && rate > 0 ? rate : null;
      break;
    }
    case 'godown': {
      voucherOrId = compactShortId('godown', item.entity_id);
      detailsLabel =
        (hi ? readString(p, 'nameHi') || readString(p, 'name') : readString(p, 'name')) ||
        (hi ? 'गोदाम' : 'Godown');
      break;
    }
    case 'holayti': {
      voucherOrId = compactShortId('holayti', item.entity_id);
      detailsLabel =
        readString(p, 'head') || readString(p, 'notes') || (hi ? 'होलायती प्रविष्टि' : 'Holayti Entry');
      amount = readNumber(p, 'amount');
      break;
    }
    case 'uchanti': {
      voucherOrId = compactShortId('uchanti', item.entity_id);
      const holder = readString(p, 'holderName');
      const purpose = readString(p, 'purpose');
      detailsLabel = holder
        ? purpose
          ? `${holder} — ${purpose}`
          : holder
        : hi
          ? 'उचंती प्रविष्टि'
          : 'Uchanti Entry';
      amount = readNumber(p, 'amountGiven');
      break;
    }
    case 'stock_transfer': {
      voucherOrId = compactShortId('stock_transfer', item.entity_id);
      const itemName = readString(p, 'itemName');
      const qty = readNumber(p, 'qty');
      detailsLabel = itemName
        ? qty !== null
          ? `${itemName} (${qty})`
          : itemName
        : hi
          ? 'गोदाम स्थानांतरण'
          : 'Godown Transfer';
      break;
    }
    case 'salary_slip': {
      voucherOrId = readString(p, 'month') || compactShortId('salary_slip', item.entity_id);
      detailsLabel = readString(p, 'employeeName') || (hi ? 'वेतन पर्ची' : 'Salary Slip');
      amount = readNumber(p, 'netPay');
      break;
    }
    case 'tds_entry': {
      voucherOrId = readString(p, 'section') || compactShortId('tds_entry', item.entity_id);
      detailsLabel = readString(p, 'partyName') || (hi ? 'टीडीएस प्रविष्टि' : 'TDS Entry');
      amount = readNumber(p, 'tdsAmount');
      break;
    }
    case 'employee': {
      voucherOrId = compactShortId('employee', item.entity_id);
      detailsLabel = readString(p, 'name') || (hi ? 'कर्मचारी' : 'Employee');
      amount = readNumber(p, 'baseRate');
      break;
    }
    case 'reminder': {
      voucherOrId = readString(p, 'dueDate') || compactShortId('reminder', item.entity_id);
      detailsLabel = readString(p, 'title') || (hi ? 'अनुस्मारक' : 'Reminder');
      amount = readNumber(p, 'amount');
      break;
    }
    case 'bom': {
      voucherOrId = compactShortId('bom', item.entity_id);
      detailsLabel = readString(p, 'name') || (hi ? 'निर्माण सूत्र' : 'BOM Recipe');
      break;
    }
    case 'production_run': {
      voucherOrId = readString(p, 'date') || compactShortId('production_run', item.entity_id);
      detailsLabel = readString(p, 'bomName') || (hi ? 'उत्पादन बैच' : 'Production Batch');
      break;
    }
    case 'settings': {
      const fy = readString(p, 'financialYear');
      voucherOrId = fy
        ? formatFinancialYear(lang, fy)
        : hi
          ? 'सेटिंग्स'
          : 'SETTINGS';
      detailsLabel =
        (hi ? readString(p, 'firmNameHi') || readString(p, 'firmName') : readString(p, 'firmName')) ||
        (hi ? 'फर्म सेटिंग्स' : 'Firm Settings');
      break;
    }
  }

  return {
    envelopeId: item.envelopeId,
    outboxIds: item.outboxIds,
    voucherOrId,
    typeLabel,
    typeTone,
    detailsLabel,
    amount,
    formattedTime: formatQueuedTimestamp(item.updated_at, lang),
    status: item.sync_status,
    lastError: item.last_error,
    isDeleted: item.is_deleted,
    payload: item.payload,
  };
}
