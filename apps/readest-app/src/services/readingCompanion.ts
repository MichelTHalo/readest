import { invoke } from '@tauri-apps/api/core';

export type CompanionApp = 'chatgpt' | 'gemini';
export type CompanionPreferences = { app: CompanionApp; autoOpen: boolean };
export const COMPANION_PREFS_KEY = 'readest.readingCompanion.v1';

export function parseCompanionPreferences(raw: string | null): CompanionPreferences {
  try {
    const value = raw ? JSON.parse(raw) : null;
    return { app: value?.app === 'gemini' ? 'gemini' : 'chatgpt', autoOpen: value?.autoOpen === true };
  } catch {
    return { app: 'chatgpt', autoOpen: false };
  }
}

export function getCompanionPreferences(): CompanionPreferences {
  return parseCompanionPreferences(localStorage.getItem(COMPANION_PREFS_KEY));
}

export function saveCompanionPreferences(prefs: CompanionPreferences) {
  localStorage.setItem(COMPANION_PREFS_KEY, JSON.stringify(prefs));
}

export function openReadingCompanion(app: CompanionApp, automatic = false) {
  return invoke<{ success: boolean }>('plugin:native-bridge|open_reading_companion', {
    payload: { app, automatic },
  });
}
