import { describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { parseCompanionPreferences, openReadingCompanion } from '@/services/readingCompanion';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('reading companion', () => {
  it('defaults to ChatGPT and does not auto-open without opt-in', () => {
    expect(parseCompanionPreferences(null)).toEqual({ app: 'chatgpt', autoOpen: false });
    expect(parseCompanionPreferences('invalid')).toEqual({ app: 'chatgpt', autoOpen: false });
  });

  it('restores a remembered companion and auto-open preference', () => {
    expect(parseCompanionPreferences('{"app":"gemini","autoOpen":true}')).toEqual({
      app: 'gemini',
      autoOpen: true,
    });
  });

  it('does not allow a package or non-boolean setting from stored data', () => {
    expect(parseCompanionPreferences('{"app":"other","autoOpen":"true"}')).toEqual({
      app: 'chatgpt',
      autoOpen: false,
    });
  });

  it('requests the native launch instead of opening a website', async () => {
    vi.mocked(invoke).mockResolvedValue({ success: true });
    await openReadingCompanion('chatgpt');
    expect(invoke).toHaveBeenCalledWith('plugin:native-bridge|open_reading_companion', {
      payload: { app: 'chatgpt', automatic: false },
    });
  });
});
