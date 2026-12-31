import { setField } from '@/libs/crdt';
import { ReplicaSyncClient } from '@/libs/replicaSyncClient';
import { getReplicaSync } from '@/services/sync/replicaSync';
import { isSyncCategoryEnabled } from '@/services/sync/syncCategories';
import { getUserID } from '@/utils/access';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';
import { bookChatGPTLinkKey, normalizeChatGPTConversationLink } from './chatgptLink';
import type { ReplicaRow } from '@/types/replica';

// One account-private settings field, independent of book rows and reading progress.
// The server supports opaque settings fields; no API/schema change is needed.
// Only the conversation path is sent, never cookies, tokens, or chat contents.
export const CHAT_LINKS_FIELD = 'liveLabChatLinksV1';
const MAX_MAP_BYTES = 48 * 1024;

export interface ChatLinkRecord {
  path: string | null;
  updatedAt: number;
}
export type ChatLinkMap = Record<string, ChatLinkRecord>;

const validHash = (hash: string) => /^[a-z0-9]{16,128}$/i.test(hash);
const normalizePath = (path: string): string | null => {
  const normalized = normalizeChatGPTConversationLink('https://chatgpt.com' + path);
  return normalized && normalized.slice('https://chatgpt.com'.length);
};

export function parseChatLinkRecord(raw: unknown): ChatLinkRecord | undefined {
  if (!raw || typeof raw !== 'object') return;
  const record = raw as Partial<ChatLinkRecord>;
  if (!Number.isSafeInteger(record.updatedAt) || record.updatedAt! < 0) return;
  if (record.path === null) return { path: null, updatedAt: record.updatedAt! };
  if (typeof record.path !== 'string' || record.path.length > 512) return;
  const path = normalizePath(record.path);
  if (!path) return;
  return { path, updatedAt: record.updatedAt! };
}

export function chatLinkFromUrl(url: string | null, updatedAt: number): ChatLinkRecord {
  const canonical = url === null ? null : normalizeChatGPTConversationLink(url);
  if (url !== null && !canonical) throw new Error('Invalid ChatGPT conversation reference');
  return {
    path: canonical ? canonical.slice('https://chatgpt.com'.length) : null,
    updatedAt,
  };
}

export function chatLinkUrl(record: ChatLinkRecord | undefined): string | null {
  return record?.path ? 'https://chatgpt.com' + record.path : null;
}

// An existing legacy link has timestamp zero: a real peer edit or unlink always wins.
// Ties resolve consistently, preferring deletion to prevent accidental resurrection.
export function pickChatLink(
  local: ChatLinkRecord | undefined,
  remote: ChatLinkRecord | undefined,
): ChatLinkRecord | undefined {
  if (!local) return remote;
  if (!remote) return local;
  if (local.updatedAt !== remote.updatedAt)
    return local.updatedAt > remote.updatedAt ? local : remote;
  if (local.path === null) return local;
  if (remote.path === null) return remote;
  return local.path >= remote.path ? local : remote;
}

export const sameChatLink = (a?: ChatLinkRecord, b?: ChatLinkRecord) =>
  a?.updatedAt === b?.updatedAt && a?.path === b?.path;

export function readChatLinkMap(raw: unknown): ChatLinkMap {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid cloud conversation references');
  const output: ChatLinkMap = {};
  for (const [hash, value] of Object.entries(raw)) {
    const parsed = parseChatLinkRecord(value);
    // Fail closed on unknown values rather than silently deleting someone else's link.
    if (!validHash(hash) || !parsed) throw new Error('Invalid cloud conversation reference');
    output[hash] = parsed;
  }
  return output;
}

const accountKey = (accountId: string, bookHash: string) =>
  bookChatGPTLinkKey(bookHash) + '-account-' + accountId;
const ownerKey = (bookHash: string) => bookChatGPTLinkKey(bookHash) + '-owner';
const readSecure = async (key: string): Promise<string | undefined> => {
  const result = await getSecureItem({ key });
  if (result.error) throw new Error('Could not read saved conversation reference');
  return result.value ?? undefined;
};
const writeSecure = async (key: string, value: string) => {
  const result = await setSecureItem({ key, value, deviceBound: true });
  if (!result.success) throw new Error('Could not save conversation reference');
};

export async function readAccountChatLink(
  accountId: string,
  bookHash: string,
): Promise<ChatLinkRecord | undefined> {
  const value = await readSecure(accountKey(accountId, bookHash));
  if (value) {
    const parsed = parseChatLinkRecord(JSON.parse(value));
    if (!parsed) throw new Error('Invalid saved conversation reference');
    return parsed;
  }
  // Claim a pre-update device-local link for the first signed-in account only.
  const owner = await readSecure(ownerKey(bookHash));
  if (owner && owner !== accountId) return;
  const legacy = await readSecure(bookChatGPTLinkKey(bookHash));
  const url = legacy && normalizeChatGPTConversationLink(legacy);
  if (!url) return;
  await writeSecure(ownerKey(bookHash), accountId);
  const migrated = chatLinkFromUrl(url, 0);
  await writeAccountChatLink(accountId, bookHash, migrated);
  return migrated;
}

export const writeAccountChatLink = async (
  accountId: string,
  bookHash: string,
  record: ChatLinkRecord,
) => {
  await writeSecure(accountKey(accountId, bookHash), JSON.stringify(record));
  // Keep a claimed pre-upgrade device link consistent on explicit edit/unlink.
  // A different account must never modify that legacy device key.
  try {
    if ((await readSecure(ownerKey(bookHash))) === accountId) {
      const key = bookChatGPTLinkKey(bookHash);
      const url = chatLinkUrl(record);
      if (url) await writeSecure(key, url);
      else await clearSecureItem({ key });
    }
  } catch {
    // The account-scoped secure record is authoritative.
  }
};

const getAccountRow = (rows: ReplicaRow[], accountId: string) =>
  rows.find(
    (row) =>
      row.kind === 'settings' &&
      row.replica_id === 'singleton' &&
      row.user_id === accountId &&
      !row.deleted_at_ts,
  );

export async function syncAccountChatLink(
  accountId: string,
  bookHash: string,
  local: ChatLinkRecord | undefined,
): Promise<ChatLinkRecord | undefined> {
  if (!validHash(bookHash) || !isSyncCategoryEnabled('settings')) return local;
  const ctx = getReplicaSync();
  if (!ctx || (await getUserID()) !== accountId) return local;
  const client = new ReplicaSyncClient();
  const rows = await client.pull('settings', null);
  if ((await getUserID()) !== accountId || !isSyncCategoryEnabled('settings')) return local;
  const current = getAccountRow(rows, accountId);
  const links = readChatLinkMap(current?.fields_jsonb[CHAT_LINKS_FIELD]?.v);
  const remote = links[bookHash];
  const winner = pickChatLink(local, remote);
  if (!winner || sameChatLink(winner, remote)) return winner;
  const next = { ...links, [bookHash]: winner };
  if (new TextEncoder().encode(JSON.stringify(next)).byteLength > MAX_MAP_BYTES)
    throw new Error('Conversation reference sync storage is full');

  // Use the same HLC and singleton row protocol as Readest's settings sync,
  // but publish only our field. Existing settings, credentials and books stay untouched.
  if (current) ctx.hlc.observe(current.updated_at_ts);
  const stamp = ctx.hlc.next();
  if ((await getUserID()) !== accountId || !isSyncCategoryEnabled('settings')) return local;
  const written = await client.push([
    {
      user_id: accountId,
      kind: 'settings',
      replica_id: 'singleton',
      schema_version: 1,
      fields_jsonb: setField({}, CHAT_LINKS_FIELD, next, stamp, ctx.deviceId),
      manifest_jsonb: null,
      deleted_at_ts: null,
      reincarnation: null,
      updated_at_ts: stamp,
    },
  ]);
  if ((await getUserID()) !== accountId) return local;
  const accepted = getAccountRow(written, accountId);
  const authoritative = readChatLinkMap(accepted?.fields_jsonb[CHAT_LINKS_FIELD]?.v)[bookHash];
  // Retain a pending newer local edit for the next retry if a peer's whole-map
  // write raced with ours. Local timestamps (not push time) determine the winner.
  return pickChatLink(winner, authoritative);
}
