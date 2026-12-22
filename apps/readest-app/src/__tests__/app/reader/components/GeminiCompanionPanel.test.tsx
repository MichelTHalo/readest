import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GeminiCompanionPanel from '@/app/reader/components/GeminiCompanionPanel';
import { GEMINI_LIVE_KEY } from '@/services/companion/geminiLive';
import type { AIMessage } from '@/services/ai/types';

const mock = vi.hoisted(() => ({
  items: new Map<string, string>(),
  msgs: [] as AIMessage[],
  invoke: vi.fn(),
  listen: vi.fn(),
  unregister: vi.fn(async () => {}),
  translate: (s: string) => s,
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: { isAndroidApp: true } }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => mock.translate }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke, addPluginListener: mock.listen }));
vi.mock('@/utils/bridge', () => ({
  getSecureItem: async ({ key }: { key: string }) => ({ value: mock.items.get(key) }),
  setSecureItem: async ({ key, value }: { key: string; value: string }) => {
    mock.items.set(key, value);
    return { success: true };
  },
  clearSecureItem: async ({ key }: { key: string }) => {
    mock.items.delete(key);
    return { success: true };
  },
}));
vi.mock('@/services/ai/storage/aiStore', () => ({
  aiStore: {
    getMessages: async (id: string) => mock.msgs.filter((m) => m.conversationId === id),
    saveMessage: async (m: AIMessage) => {
      mock.msgs.push(m);
    },
  },
}));

class Socket {
  static OPEN = 1;
  static last: Socket;
  static count = 0;
  readyState = 1;
  bufferedAmount = 0;
  binaryType = '';
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    Socket.last = this;
    Socket.count++;
  }
  receive(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}
function panel(mode: 'voice' | 'text' | 'settings') {
  return render(
    <GeminiCompanionPanel
      bookHash='book-a'
      bookTitle='Book A'
      mode={mode}
      getContext={() => ({ title: 'Book A', page: '3' })}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  mock.items.clear();
  mock.msgs.length = 0;
  Socket.count = 0;
  mock.invoke.mockReset();
  mock.invoke.mockImplementation(async (command: string) =>
    command.endsWith('permission') ? { granted: true } : { success: true },
  );
  mock.listen.mockReset();
  mock.listen.mockResolvedValue({ unregister: mock.unregister });
  vi.stubGlobal('WebSocket', Socket);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('asks for a personal key and does not start a microphone before setup', async () => {
  panel('voice');
  await screen.findByRole('button', { name: 'Save and start voice' });
  expect(mock.invoke).not.toHaveBeenCalled();
  expect(Socket.count).toBe(0);
  fireEvent.change(screen.getByLabelText('Gemini API key'), {
    target: { value: 'personal-test-key' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save and start voice' }));
  await waitFor(() => expect(Socket.count).toBe(1));
  expect(mock.items.get(GEMINI_LIVE_KEY)).toBe('personal-test-key');
  expect(mock.invoke).toHaveBeenCalledWith(
    'plugin:native-bridge|companion_request_microphone_permission',
  );
  expect(mock.invoke.mock.calls.some((c) => c[1]?.payload?.action === 'start')).toBe(false);
  await act(async () => {
    Socket.last.onopen?.();
    Socket.last.receive({ setupComplete: {} });
  });
  await screen.findByText('Live voice');
  expect(mock.invoke.mock.calls.some((c) => c[1]?.payload?.action === 'start')).toBe(true);
  const start = mock.invoke.mock.calls.find((c) => c[1]?.payload?.action === 'start')![1].payload;
  fireEvent.click(screen.getByRole('button', { name: 'End Gemini voice' }));
  await waitFor(() =>
    expect(mock.invoke).toHaveBeenCalledWith('plugin:native-bridge|companion_live_audio', {
      payload: { sessionId: start.sessionId, action: 'stop' },
    }),
  );
  expect(Socket.last.close).toHaveBeenCalled();
});

it('opens text without microphone access and persists both typed and transcribed replies', async () => {
  mock.items.set(GEMINI_LIVE_KEY, 'personal-test-key');
  panel('text');
  const input = await screen.findByRole('textbox', { name: 'Ask Gemini' });
  expect(Socket.count).toBe(0);
  fireEvent.change(input, { target: { value: 'Explain this page' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(Socket.count).toBe(1));
  await act(async () => {
    Socket.last.onopen?.();
    Socket.last.receive({ setupComplete: {} });
  });
  expect(JSON.parse(Socket.last.send.mock.calls.at(-1)![0])).toEqual({
    realtimeInput: { text: 'Explain this page' },
  });
  await act(async () => {
    Socket.last.receive({
      serverContent: { outputTranscription: { text: 'A reply' }, turnComplete: true },
    });
  });
  await screen.findByText('A reply');
  await waitFor(() =>
    expect(mock.msgs.map((m) => m.content)).toEqual(['Explain this page', 'A reply']),
  );
  expect(mock.invoke).not.toHaveBeenCalled();
});

it('does not make a live connection if Android refuses microphone access', async () => {
  mock.items.set(GEMINI_LIVE_KEY, 'personal-test-key');
  mock.invoke.mockResolvedValueOnce({ granted: false });
  panel('voice');
  expect((await screen.findByRole('alert')).textContent).toContain('Allow microphone access');
  expect(Socket.count).toBe(0);
});
