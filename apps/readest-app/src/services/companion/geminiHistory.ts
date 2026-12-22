import { aiStore } from '@/services/ai/storage/aiStore';
import type { AIMessage } from '@/services/ai/types';
import type { AppService } from '@/types/system';
import { getBookDataDestinations } from '@/services/sync/bookData/destinationsFor';
import { pullBookData, pushBookData, type BookDataKind } from '@/services/sync/bookData/engine';
import type { GeminiTurn } from './geminiLive';

const kindId = 'gemini-discussion';
const validId = /^gl-[a-f0-9]{32}$/;
const conversationId = (bookHash: string) => `gemini-live:${bookHash}`;

export function createGeminiMessage(bookHash: string, turn: GeminiTurn): AIMessage {
  const id =
    'gl-' +
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('');
  return {
    id,
    conversationId: conversationId(bookHash),
    role: turn.role,
    content: turn.content,
    createdAt: Date.now(),
  };
}

export const readGeminiHistory = (bookHash: string) =>
  aiStore.getMessages(conversationId(bookHash));
export const saveGeminiMessage = (message: AIMessage) => aiStore.saveMessage(message);

// Unique, immutable message files make concurrent conversations on two devices merge
// without replacing a whole transcript. No credential, recorded audio or raw page is synced.
export function createGeminiHistoryKind(bookHash: string): BookDataKind {
  const read = () => readGeminiHistory(bookHash);
  const fileOf = (unit: string) => unit + '.json';
  return {
    id: kindId,
    listLocal: async () => (await read()).map((m) => m.id).filter((id) => validId.test(id)),
    filesOf: (unit) => [fileOf(unit)],
    contentTypeOf: () => 'application/json',
    async readLocal(unit) {
      const message = (await read()).find((m) => m.id === unit);
      return message
        ? (new TextEncoder().encode(JSON.stringify(message)).buffer as ArrayBuffer)
        : null;
    },
    unitOf(file) {
      const id = file.endsWith('.json') ? file.slice(0, -5) : '';
      return validId.test(id) ? id : null;
    },
    hasLocal: async (unit) => (await read()).some((m) => m.id === unit),
    async importUnit(unit, readRemote) {
      if (!validId.test(unit)) return false;
      const bytes = await readRemote(fileOf(unit));
      if (!bytes || bytes.byteLength > 262144) return false;
      let m: Partial<AIMessage>;
      try {
        m = JSON.parse(new TextDecoder().decode(bytes)) as Partial<AIMessage>;
      } catch {
        return false;
      }
      if (
        !m ||
        m.id !== unit ||
        m.conversationId !== conversationId(bookHash) ||
        (m.role !== 'user' && m.role !== 'assistant') ||
        typeof m.content !== 'string' ||
        !m.content.trim() ||
        m.content.length > 64000 ||
        typeof m.createdAt !== 'number' ||
        !Number.isFinite(m.createdAt) ||
        m.createdAt < 0
      )
        return false;
      if ((await read()).some((local) => local.id === unit)) return false;
      await saveGeminiMessage({
        id: unit,
        conversationId: m.conversationId,
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
      });
      return true;
    },
  };
}

export async function syncGeminiHistory(appService: AppService, bookHash: string) {
  const destinations = await getBookDataDestinations(appService, bookHash);
  if (!destinations.length) return false;
  const kind = createGeminiHistoryKind(bookHash);
  await pullBookData(kind, bookHash, destinations);
  await pushBookData(kind, bookHash, destinations);
  return true; // a destination was configured; the engine logs individual transfer failures.
}
