import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HlcGenerator, mergeFields } from '@/libs/crdt';
import type { ReplicaRow } from '@/types/replica';

const m = vi.hoisted(() => ({
  secure: new Map<string, string>(),
  rows: [] as ReplicaRow[],
  account: 'reader-account',
  enabled: true,
  failPull: false,
  pushCount: 0,
  ctx: null as unknown,
}));

vi.mock('@/utils/bridge', () => ({
  getSecureItem: async ({ key }: { key: string }) => ({ value: m.secure.get(key) }),
  clearSecureItem: async ({ key }: { key: string }) => {
    m.secure.delete(key);
    return { success: true };
  },
  setSecureItem: async ({ key, value }: { key: string; value: string }) => {
    m.secure.set(key, value);
    return { success: true };
  },
}));
vi.mock('@/utils/access', () => ({ getUserID: async () => m.account }));
vi.mock('@/services/sync/syncCategories', () => ({ isSyncCategoryEnabled: () => m.enabled }));
vi.mock('@/services/sync/replicaSync', () => ({ getReplicaSync: () => m.ctx }));
vi.mock('@/libs/replicaSyncClient', () => ({
  ReplicaSyncClient: class {
    async pull() {
      if (m.failPull) throw new Error('offline');
      return m.rows.filter((r) => r.user_id === m.account);
    }
    async push(rows: ReplicaRow[]) {
      m.pushCount++;
      for (const row of rows) {
        const prior = m.rows.find((r) => r.user_id === row.user_id);
        const merged = {
          ...row,
          fields_jsonb: mergeFields(prior?.fields_jsonb ?? {}, row.fields_jsonb),
        };
        m.rows = [...m.rows.filter((r) => r.user_id !== row.user_id), merged];
      }
      return m.rows.filter((r) => r.user_id === m.account);
    }
  },
}));

import { bookChatGPTLinkKey } from '@/services/companion/chatgptLink';
import {
  CHAT_LINKS_FIELD,
  chatLinkFromUrl,
  chatLinkUrl,
  parseChatLinkRecord,
  pickChatLink,
  readAccountChatLink,
  readChatLinkMap,
  syncAccountChatLink,
  writeAccountChatLink,
} from '@/services/companion/chatgptLinkSync';

const book = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const otherBook = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const url = 'https://chatgpt.com/g/g-p-example/c/12345678-abcd-1234-abcd-123456789abc';
const secondUrl = 'https://chatgpt.com/c/87654321-abcd-1234-abcd-123456789abc';

beforeEach(() => {
  m.secure.clear();
  m.rows = [];
  m.account = 'reader-account';
  m.enabled = true;
  m.failPull = false;
  m.pushCount = 0;
  m.ctx = { hlc: new HlcGenerator('device1'), deviceId: 'device1' };
});

describe('Live Lab conversation reference sync', () => {
  test('normalizes a private reference without tracking parameters or credentials', () => {
    expect(chatLinkUrl(chatLinkFromUrl(url + '?utm_source=test', 1))).toBe(url);
    expect(() => chatLinkFromUrl('https://chatgpt.com/share/example', 1)).toThrow();
    expect(parseChatLinkRecord({ updatedAt: 1, path: '//evil.example/c/abc' })).toBeUndefined();
  });

  test('migrates an existing local link and restores it on a second device', async () => {
    m.secure.set(bookChatGPTLinkKey(book), url);
    const local = await readAccountChatLink(m.account, book);
    expect(local?.updatedAt).toBe(0);
    await syncAccountChatLink(m.account, book, local);
    expect(m.pushCount).toBe(1);
    m.secure.clear();
    const tablet = await syncAccountChatLink(m.account, book, undefined);
    expect(chatLinkUrl(tablet)).toBe(url);
    await writeAccountChatLink(m.account, book, tablet!);
    expect(chatLinkUrl(await readAccountChatLink(m.account, book))).toBe(url);
    expect(m.pushCount).toBe(1);
  });

  test('never lets a stale migration replace a newer peer link or unlink', async () => {
    const old = chatLinkFromUrl(url, 0);
    const newer = chatLinkFromUrl(secondUrl, 50);
    await syncAccountChatLink(m.account, book, newer);
    expect(await syncAccountChatLink(m.account, book, old)).toEqual(newer);
    const removed = chatLinkFromUrl(null, 60);
    await syncAccountChatLink(m.account, book, removed);
    expect(await syncAccountChatLink(m.account, book, newer)).toEqual(removed);
    expect(pickChatLink(newer, chatLinkFromUrl(null, 50))?.path).toBeNull();
  });

  test('updates only the selected book, preserving other books and settings fields', async () => {
    const first = chatLinkFromUrl(url, 20);
    await syncAccountChatLink(m.account, book, first);
    const row = m.rows[0]!;
    row.fields_jsonb['globalViewSettings.userStylesheet'] = {
      v: 'body {}',
      t: row.updated_at_ts,
      s: 'device1',
    };
    const second = chatLinkFromUrl(secondUrl, 30);
    await syncAccountChatLink(m.account, otherBook, second);
    const map = readChatLinkMap(m.rows[0]?.fields_jsonb[CHAT_LINKS_FIELD]?.v);
    expect(map).toEqual({ [book]: first, [otherBook]: second });
    expect(m.rows[0]?.fields_jsonb['globalViewSettings.userStylesheet']?.v).toBe('body {}');
  });

  test('does not migrate another account’s legacy link or sync when disabled', async () => {
    m.secure.set(bookChatGPTLinkKey(book), url);
    await readAccountChatLink(m.account, book);
    m.account = 'different-account';
    expect(await readAccountChatLink(m.account, book)).toBeUndefined();
    m.enabled = false;
    await syncAccountChatLink(m.account, book, chatLinkFromUrl(url, 5));
    m.enabled = true;
    await syncAccountChatLink('wrong-account', book, chatLinkFromUrl(url, 5));
    expect(m.pushCount).toBe(0);
  });

  test('an offline record remains locally saved and syncs on retry', async () => {
    const record = chatLinkFromUrl(url, 42);
    await writeAccountChatLink(m.account, book, record);
    m.failPull = true;
    await expect(syncAccountChatLink(m.account, book, record)).rejects.toThrow('offline');
    expect(await readAccountChatLink(m.account, book)).toEqual(record);
    m.failPull = false;
    expect(await syncAccountChatLink(m.account, book, record)).toEqual(record);
  });

  test('rejects malformed maps rather than deleting unknown incoming fields', () => {
    expect(() => readChatLinkMap({ [book]: { path: '/share/link', updatedAt: 1 } })).toThrow();
  });
});
