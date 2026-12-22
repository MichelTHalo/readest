import { afterEach, expect, it, vi } from 'vitest';
import {
  buildGeminiSetup,
  GeminiLiveClient,
  geminiEndpoint,
  normalizeGeminiPreferences,
} from '@/services/companion/geminiLive';

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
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
    FakeSocket.last = this;
  }
  receive(obj: object) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }
}
afterEach(() => vi.unstubAllGlobals());

it('seeds recent history and requests native audio with input and output transcription', () => {
  const setup = buildGeminiSetup(
    { title: 'Book', excerpt: 'Private visible page' },
    [{ role: 'user', content: 'Previous question' }],
    'Kore',
  );
  expect(setup.setup.model).toBe('models/gemini-live-1');
  expect(setup.setup.generationConfig.responseModalities).toEqual(['AUDIO']);
  expect(setup.setup.inputAudioTranscription).toEqual({});
  expect(setup.setup.outputAudioTranscription).toEqual({});
  expect(JSON.stringify(setup)).toContain('Previous question');
  expect(JSON.stringify(setup)).not.toContain('Private visible page');
  expect(new URL(geminiEndpoint('key&other=1')).searchParams.get('key')).toBe('key&other=1');
  expect(normalizeGeminiPreferences('{"voice":"bad","sync":true}')).toEqual({
    voice: 'Zephyr',
    sync: true,
  });
});

it('waits for setup, streams PCM, returns fresh page context, saves turns and clears playback on interruption', () => {
  vi.stubGlobal('WebSocket', FakeSocket);
  let page = '2';
  const c = {
    onConnected: vi.fn(),
    onClosed: vi.fn(),
    onAudio: vi.fn(),
    onInterrupt: vi.fn(),
    onTurn: vi.fn(),
    onDraft: vi.fn(),
    getContext: () => ({ title: 'Book', page }),
  };
  const client = new GeminiLiveClient(c);
  client.connect('personal-key', [], 'Zephyr');
  const ws = FakeSocket.last;
  ws.onopen?.();
  expect(client.sendAudio('abc')).toBe(false);
  ws.receive({ setupComplete: {} });
  expect(c.onConnected).toHaveBeenCalledTimes(1);
  expect(client.sendAudio('pcm')).toBe(true);
  expect(JSON.parse(ws.send.mock.calls.at(-1)![0])).toEqual({
    realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: 'pcm' } },
  });
  page = '3';
  ws.receive({ toolCall: { functionCalls: [{ id: '1', name: 'get_reading_context' }] } });
  expect(
    JSON.parse(ws.send.mock.calls.at(-1)![0]).toolResponse.functionResponses[0].response.page,
  ).toBe('3');
  ws.receive({
    serverContent: {
      inputTranscription: { text: 'Hello' },
      outputTranscription: { text: 'Hi' },
      modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'aabb' } }] },
    },
  });
  expect(c.onAudio).toHaveBeenCalledWith('aabb');
  ws.receive({ serverContent: { interrupted: true, turnComplete: true } });
  expect(c.onInterrupt).toHaveBeenCalledTimes(1);
  expect(c.onTurn.mock.calls).toEqual([
    [{ role: 'user', content: 'Hello' }],
    [{ role: 'assistant', content: 'Hi' }],
  ]);
  ws.bufferedAmount = 300000;
  expect(client.sendAudio('overflow')).toBe(false);
  client.close();
  expect(c.onClosed).toHaveBeenCalledWith('closed');
  expect(client.sendAudio('after')).toBe(false);
});
