import { describe, expect, test } from 'vitest';
import { shouldAdoptReadingPosition } from '@/services/companion/readingPositionSync';

const base = {
  localLocation: 'page25',
  remoteLocation: 'page42',
  localSavedAt: 100,
  remoteSavedAt: 200,
  remoteIsAhead: true,
  readingChanged: false,
};

describe('Live Lab exact-file page handoff', () => {
  test('adopts the latest page from another device', () => {
    expect(shouldAdoptReadingPosition(base)).toBe(true);
  });
  test('does not jump ahead because an outdated device was further through the book', () => {
    expect(shouldAdoptReadingPosition({ ...base, remoteSavedAt: 50 })).toBe(false);
  });
  test('follows a deliberate newer rewind', () => {
    expect(shouldAdoptReadingPosition({ ...base, remoteIsAhead: false })).toBe(true);
  });
  test('never interrupts a local turn made while the pull was in flight', () => {
    expect(shouldAdoptReadingPosition({ ...base, readingChanged: true })).toBe(false);
  });
  test('keeps forward-only fallback on legacy or tied clocks', () => {
    expect(shouldAdoptReadingPosition({ ...base, remoteSavedAt: undefined })).toBe(true);
    expect(shouldAdoptReadingPosition({ ...base, remoteSavedAt: 100, remoteIsAhead: false })).toBe(
      false,
    );
  });
  test('restores a fresh copy with no position and skips a same-position reload', () => {
    expect(shouldAdoptReadingPosition({ ...base, localLocation: undefined })).toBe(true);
    expect(shouldAdoptReadingPosition({ ...base, remoteLocation: 'page25' })).toBe(false);
  });
});
