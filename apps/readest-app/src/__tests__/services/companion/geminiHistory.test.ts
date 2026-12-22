import { beforeEach, expect, it, vi } from 'vitest';
import type { AIMessage } from '@/services/ai/types';
import {
  createGeminiHistoryKind,
  createGeminiMessage,
  readGeminiHistory,
  saveGeminiMessage,
} from '@/services/companion/geminiHistory';

const db = vi.hoisted(() => new Map<string, AIMessage>());
vi.mock('@/services/ai/storage/aiStore', () => ({
  aiStore: {
    getMessages: async (id: string) => [...db.values()].filter((m) => m.conversationId === id),
    saveMessage: async (m: AIMessage) => {
      db.set(m.id, m);
    },
  },
}));
beforeEach(() => db.clear());

it('keeps Gemini discussions separate by book and merges immutable messages across devices', async () => {
  const a = createGeminiMessage('book-a', { role: 'user', content: 'My first question' });
  const b = createGeminiMessage('book-b', { role: 'assistant', content: 'A different book' });
  await saveGeminiMessage(a);
  await saveGeminiMessage(b);
  expect(await readGeminiHistory('book-a')).toEqual([a]);
  const kind = createGeminiHistoryKind('book-a');
  const remote = await kind.readLocal(a.id, a.id + '.json');
  expect(remote).not.toBeNull();
  db.delete(a.id);
  expect(await createGeminiHistoryKind('book-b').importUnit(a.id, async () => remote)).toBe(false);
  expect(await kind.importUnit(a.id, async () => remote)).toBe(true);
  expect(await kind.importUnit(a.id, async () => remote)).toBe(false);
  expect(await readGeminiHistory('book-a')).toEqual([a]);
  expect(await readGeminiHistory('book-b')).toEqual([b]);
});
