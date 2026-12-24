import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

// Exercise the actual browser script embedded in the Android implementation.
const relative = 'src-tauri/plugins/tauri-plugin-native-bridge/android/src/main/java/ChatGPTPageAttachmentScript.kt';
const path = [resolve(relative), resolve('apps/readest-app', relative)].find(existsSync);
if (!path) throw new Error('Android page attachment script not found');
const kotlin = readFileSync(path, 'utf8');
const template = kotlin.split('private val SCRIPT = """')[1]!.split('"""')[0]!;
const conversation = '12345678-1234-4abc-9def-123456789abc';
const linked = '/g/g-p-test/c/' + conversation;
const ordinary = '/c/' + conversation;
const script = template
  .replace('__LINKED_PATH__', JSON.stringify(linked))
  .replace('__CONVERSATION_PATH__', JSON.stringify(ordinary))
  .replace('__PAGE_JPEG__', JSON.stringify('/9j/2Q=='));

function run(pathname = linked, origin = 'https://chatgpt.com') {
  return new Function(
    'location',
    'document',
    'DataTransfer',
    'File',
    'Event',
    'ClipboardEvent',
    'atob',
    'return ' + script.trim(),
  )({ origin, pathname }, document, DataTransfer, File, Event, ClipboardEvent, atob);
}

function composer(inputs: string) {
  document.body.innerHTML = '<form><textarea id="prompt-textarea"></textarea>' + inputs + '</form>';
  return document.querySelector('input[type=file]') as HTMLInputElement;
}

afterEach(() => { document.body.innerHTML = ''; });

it('offers the image only to the exact linked chat composer without sending a message', () => {
  const input = composer('<input type="file" accept="image/*">');
  const changed = vi.fn();
  const submitted = vi.fn();
  input.addEventListener('change', changed);
  input.form!.addEventListener('submit', submitted);
  expect(run()).toBe('offered');
  expect(input.files?.[0]?.name).toBe('Readest-current-page.jpg');
  expect(changed).toHaveBeenCalledTimes(1);
  expect(submitted).not.toHaveBeenCalled();
});

it('accepts the ordinary conversation route after a project redirect', () => {
  composer('<input type="file" accept="image/jpeg">');
  expect(run(ordinary)).toBe('offered');
});

it('rejects other chat routes and origins before exposing any file', () => {
  const input = composer('<input type="file">');
  expect(run('/c/other')).toBe('wrong-chat');
  expect(run(linked, 'https://example.com')).toBe('wrong-chat');
  expect(input.files?.length).toBe(0);
});

it('does not attach to ambiguous, camera-only, or non-composer inputs', () => {
  composer('<input type="file"><input type="file" accept="image/jpeg">');
  expect(run()).toBe('no-input');
  document.body.innerHTML = '<form><textarea></textarea><input type="file" accept="image/*" capture="environment"></form>';
  expect(run()).toBe('no-input');
  document.body.innerHTML = '<input type="file"><form><textarea></textarea></form>';
  expect(run()).toBe('no-input');
});

it('does not overwrite a selected attachment', () => {
  const input = composer('<input type="file">');
  const files = new DataTransfer();
  files.items.add(new File(['existing'], 'existing.txt'));
  input.files = files.files;
  expect(run()).toBe('busy-input');
  expect(input.files?.[0]?.name).toBe('existing.txt');
});

it('offers an image paste to the known prompt when no file input is mounted', () => {
  document.body.innerHTML = '<form><textarea id="prompt-textarea"></textarea></form>';
  const prompt = document.querySelector('textarea')!;
  const paste = vi.fn();
  prompt.addEventListener('paste', paste);
  expect(run()).toBe('paste-offered');
  expect(paste).toHaveBeenCalledTimes(1);
  expect(prompt.value).toBe('');
});
