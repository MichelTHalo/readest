import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatGPTCompanionMenu from '@/app/reader/components/ChatGPTCompanionMenu';
import { bookChatGPTLinkKey } from '@/services/companion/chatgptLink';

const mocks = vi.hoisted(() => ({
  links: new Map<string, string>(),
  invoke: vi.fn(),
  listeners: new Set<(event: { session: string }) => void>(),
  listen: vi.fn(),
  translate: (value: string) => value,
}));

// Existing menu tests cover the signed-out/device-local experience. The
// signed-in cloud path has its own account-sync tests.
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} }),
}));
vi.mock('@/services/sync/replicaSync', () => ({
  getReplicaSync: () => null,
  subscribeReplicaSyncReady: () => () => {},
}));
vi.mock('@/libs/replicaSyncClient', () => ({ ReplicaSyncClient: class {} }));
vi.mock('@/services/sync/syncCategories', () => ({ isSyncCategoryEnabled: () => false }));
vi.mock('@/utils/access', () => ({ getUserID: async () => null }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => mocks.translate }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke, addPluginListener: mocks.listen }));
vi.mock('@/utils/bridge', () => ({
  getSecureItem: async ({ key }: { key: string }) => ({ value: mocks.links.get(key) }),
  setSecureItem: async ({ key, value }: { key: string; value: string }) => {
    mocks.links.set(key, value);
    return { success: true };
  },
  clearSecureItem: async ({ key }: { key: string }) => {
    mocks.links.delete(key);
    return { success: true };
  },
}));

const firstChat = 'https://chatgpt.com/g/g-p-project-one/c/12345678-1234-4abc-9def-123456789abc';
const otherChat = 'https://chatgpt.com/c/87654321-4321-4abc-9def-123456789abc';

beforeEach(() => {
  mocks.links.clear();
  localStorage.clear();
  mocks.invoke.mockReset();
  mocks.listeners.clear();
  mocks.listen.mockReset();
  mocks.listen.mockImplementation(async (_plugin, _event, callback) => {
    mocks.listeners.add(callback);
    return {
      unregister: async () => {
        mocks.listeners.delete(callback);
      },
    };
  });
  mocks.invoke.mockResolvedValue({ success: true });
});
afterEach(cleanup);

function renderBook(
  bookHash: string,
  getPageRegion?: () => { x: number; y: number; width: number; height: number } | null,
) {
  return render(
    <ChatGPTCompanionMenu
      key={bookHash}
      bookHash={bookHash}
      bookTitle={bookHash}
      getPageRegion={getPageRegion}
    />,
  );
}
async function shortcut() {
  const button = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'Open linked ChatGPT',
  });
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
}
async function openMenu() {
  fireEvent.contextMenu(await shortcut());
}

it('shows only link setup and relevant reader controls before linking a book', async () => {
  renderBook('first-book');
  await openMenu();
  await screen.findByRole('button', { name: 'Link conversation' });
  expect(screen.queryByRole('button', { name: 'Open in Chrome instead' })).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Reset button position' }).disabled,
  ).toBe(true);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('saves the private project chat and opens it directly from a single tap', async () => {
  renderBook('first-book');
  await openMenu();
  fireEvent.click(await screen.findByRole('button', { name: 'Link conversation' }));
  fireEvent.change(screen.getByLabelText('Private conversation URL'), {
    target: { value: firstChat },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await openMenu();
  await screen.findByText('Linked to this book');
  expect(mocks.links.get(bookChatGPTLinkKey('first-book'))).toBe(firstChat);
  expect(screen.queryByRole('button', { name: 'Open in Chrome instead' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Close AI companion options' }));
  fireEvent.click(await shortcut());
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat, chatgptEmbedded: 'open', chatgptSession: expect.any(String) },
    }),
  );
});

it('rejects project-only and shared links rather than saving a wrong target', async () => {
  renderBook('first-book');
  await openMenu();
  fireEvent.click(await screen.findByRole('button', { name: 'Link conversation' }));
  for (const url of [
    'https://chatgpt.com/g/g-p-project-one/project',
    'https://chatgpt.com/share/example',
  ]) {
    fireEvent.change(screen.getByLabelText('Private conversation URL'), { target: { value: url } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');
    expect(mocks.links.has(bookChatGPTLinkKey('first-book'))).toBe(false);
  }
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('does not open a generic chat if both embedded and fallback browser fail', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.invoke.mockResolvedValueOnce({ granted: true });
  mocks.invoke.mockRejectedValueOnce(new Error('Embedded browser unavailable'));
  renderBook('first-book');
  fireEvent.click(await shortcut());
  await screen.findByRole('alert');
  mocks.invoke.mockRejectedValueOnce(new Error('No activity found'));
  fireEvent.click(screen.getByRole('button', { name: 'Open in Chrome instead' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain('Could not open the ChatGPT panel'),
  );
  expect(mocks.invoke.mock.calls.at(-1)).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat, chatgptPanel: true } },
  ]);
});

it('removes only the current book link and prevents further launches', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.links.set(bookChatGPTLinkKey('second-book'), otherChat);
  renderBook('first-book');
  await openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Edit link' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
  await screen.findByText('No conversation linked');
  expect(mocks.links.has(bookChatGPTLinkKey('first-book'))).toBe(false);
  expect(mocks.links.get(bookChatGPTLinkKey('second-book'))).toBe(otherChat);
  expect(screen.queryByRole('button', { name: 'Open in Chrome instead' })).toBeNull();
});

it('shows a compact ChatGPT settings menu without other AI providers or duplicate launchers', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book', () => ({ x: 0, y: 0, width: 300, height: 600 }));
  await openMenu();
  expect(screen.getByRole('region', { name: 'ChatGPT settings' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Edit link' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Share current page with ChatGPT' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Reset button position' })).toBeTruthy();
  for (const label of [
    'Gemini Live voice',
    'Gemini text chat',
    'Gemini settings',
    'Readest AI',
    'Embedded ChatGPT (experimental)',
    'Open ChatGPT panel',
    'Open in Chrome instead',
  ]) {
    expect(screen.queryByRole('button', { name: label })).toBeNull();
  }
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('only opens the isolated embedded panel with a linked private conversation', async () => {
  const view = renderBook('first-book');
  await openMenu();
  await screen.findByRole('button', { name: 'Link conversation' });
  expect(screen.queryByRole('button', { name: 'Open in Chrome instead' })).toBeNull();
  view.unmount();
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const linked = renderBook('first-book');
  fireEvent.click(await shortcut());
  expect(screen.queryByText('Gemini Live voice')).toBeNull();
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke.mock.calls[0]).toEqual([
    'plugin:native-bridge|companion_request_microphone_permission',
  ]);
  const payload = mocks.invoke.mock.calls[1]![1].payload;
  expect(payload).toEqual({
    url: firstChat,
    chatgptEmbedded: 'open',
    chatgptSession: expect.any(String),
  });
  await waitFor(() => expect(screen.queryByText('Linked to this book')).toBeNull());
  linked.unmount();
  expect(mocks.invoke.mock.calls[2]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { ...payload, chatgptEmbedded: 'close' } },
  ]);
});

it('permits text-only embedded mode when microphone permission is denied', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.invoke.mockResolvedValueOnce({ granted: false });
  renderBook('first-book');
  fireEvent.click(await shortcut());
  expect(screen.queryByText('Gemini Live voice')).toBeNull();
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat, chatgptEmbedded: 'open', chatgptSession: expect.any(String) },
    }),
  );
});

it('keeps Chrome available if embedded WebView cannot open', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.invoke.mockResolvedValueOnce({ granted: true });
  mocks.invoke.mockRejectedValueOnce(new Error('Isolated profile unavailable'));
  renderBook('first-book');
  fireEvent.click(await shortcut());
  expect(screen.queryByText('Gemini Live voice')).toBeNull();
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Embedded ChatGPT could not open',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open in Chrome instead' }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat, chatgptPanel: true },
    }),
  );
});

it('opens the link form directly on an unlinked book without showing provider choices', async () => {
  renderBook('new-book');
  fireEvent.click(await shortcut());
  expect(await screen.findByLabelText('Private conversation URL')).toBeTruthy();
  expect(screen.queryByText('Gemini Live voice')).toBeNull();
  expect(mocks.invoke).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Private conversation URL'), {
    target: { value: firstChat },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(await shortcut());
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat, chatgptEmbedded: 'open', chatgptSession: expect.any(String) },
    }),
  );
  expect(screen.queryByText('Gemini Live voice')).toBeNull();
});

it('reuses the same native session on repeated taps without showing the chooser', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const view = renderBook('first-book');
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  const firstPayload = mocks.invoke.mock.calls[1]![1].payload;
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(4));
  expect(mocks.invoke.mock.calls[3]![1].payload).toEqual(firstPayload);
  expect(screen.queryByText('Gemini Live voice')).toBeNull();
  view.unmount();
  expect(mocks.invoke.mock.calls[4]![1].payload).toEqual({
    ...firstPayload,
    chatgptEmbedded: 'close',
  });
});

it('opens the correct embedded chat when switching books', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.links.set(bookChatGPTLinkKey('second-book'), otherChat);
  const first = renderBook('first-book');
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  const firstPayload = mocks.invoke.mock.calls[1]![1].payload;
  first.unmount();
  expect(mocks.invoke.mock.calls[2]![1].payload).toEqual({
    ...firstPayload,
    chatgptEmbedded: 'close',
  });
  renderBook('second-book');
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(5));
  const otherPayload = mocks.invoke.mock.calls[4]![1].payload;
  expect(otherPayload.url).toBe(otherChat);
  expect(otherPayload.chatgptSession).not.toBe(firstPayload.chatgptSession);
});

it('opens options on a long press without launching ChatGPT on release', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const button = await shortcut();
  fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(screen.queryByRole('button', { name: 'Edit link' })).toBeNull();
  fireEvent.pointerUp(button, { button: 0, pointerId: 1 });
  fireEvent.click(button);
  expect(screen.getByRole('region', { name: 'ChatGPT settings' })).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('prepares the visible page only after an explicit action and keeps the existing linked session', async () => {
  const region = { x: 8, y: 12, width: 350, height: 720 };
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const getRegion = vi.fn(() => region);
  renderBook('first-book', getRegion);
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  const previous = mocks.invoke.mock.calls[1]![1].payload;
  await openMenu();
  expect(getRegion).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Share current page with ChatGPT' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(3));
  expect(mocks.invoke.mock.calls[2]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { ...previous, chatgptEmbedded: 'preparePage', chatgptPageRegion: region } },
  ]);
  expect(getRegion).toHaveBeenCalledTimes(1);
});

it('does not prepare a page without a linked conversation', async () => {
  const getRegion = vi.fn(() => ({ x: 0, y: 0, width: 300, height: 600 }));
  renderBook('unlinked', getRegion);
  await openMenu();
  const button = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Share current page with ChatGPT',
  });
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(getRegion).not.toHaveBeenCalled();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('does not prepare a page when the visible reader region is missing', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book', () => null);
  await openMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Share current page with ChatGPT' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not prepare this page');
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('holds and drags the launcher without opening ChatGPT, then remembers the new position', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const first = renderBook('first-book');
  const button = await shortcut();
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(window.innerWidth - 64, window.innerHeight - 64, 56, 56),
  );
  const originX = window.innerWidth - 36;
  const originY = window.innerHeight - 36;
  fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientX: originX, clientY: originY });
  await new Promise((resolve) => setTimeout(resolve, 500));
  fireEvent.pointerMove(button, { pointerId: 1, clientX: 50, clientY: 100 });
  fireEvent.pointerUp(button, { pointerId: 1 });
  fireEvent.click(button);
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Edit link' })).toBeNull();
  expect(button.parentElement?.style.left).toBe('22px');
  expect(button.parentElement?.style.top).toBe('72px');
  first.unmount();
  renderBook('second-book');
  const restored = await shortcut();
  expect(restored.parentElement?.style.left).toBe('22px');
  expect(restored.parentElement?.style.top).toBe('72px');
});

it('moves the existing minimized panel anchor without opening another session', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const button = await shortcut();
  const originX = window.innerWidth - 36;
  const originY = window.innerHeight - 36;
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(originX - 28, originY - 28, 56, 56),
  );
  fireEvent.click(button);
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  const previous = mocks.invoke.mock.calls[1]![1].payload;
  expect(previous.chatgptAnchor).toEqual({
    x: originX - 28,
    y: originY - 28,
    width: 56,
    height: 56,
  });
  await shortcut();
  fireEvent.pointerDown(button, { button: 0, pointerId: 2, clientX: originX, clientY: originY });
  await new Promise((resolve) => setTimeout(resolve, 500));
  fireEvent.pointerMove(button, { pointerId: 2, clientX: 50, clientY: 100 });
  fireEvent.pointerUp(button, { pointerId: 2 });
  fireEvent.click(button);
  expect(mocks.invoke).toHaveBeenCalledTimes(3);
  expect(mocks.invoke.mock.calls[2]).toEqual([
    'plugin:native-bridge|open_external_url',
    {
      payload: {
        ...previous,
        chatgptEmbedded: 'position',
        chatgptAnchor: { x: 22, y: 72, width: 56, height: 56 },
      },
    },
  ]);
  fireEvent.pointerDown(button, { button: 0, pointerId: 3, clientX: 50, clientY: 100 });
  fireEvent.pointerUp(button, { pointerId: 3 });
  fireEvent.click(button);
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(5));
});

it('resets a saved launcher position to the bottom-right default without launching ChatGPT', async () => {
  localStorage.setItem('readest-chatgpt-launcher-position-v1', JSON.stringify({ x: 0, y: 0 }));
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const button = await shortcut();
  expect(button.parentElement?.style.left).toBe('8px');
  await openMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Reset button position' }));
  expect(button.parentElement?.style.left).toBe('');
  expect(button.parentElement?.style.top).toBe('');
  expect(localStorage.getItem('readest-chatgpt-launcher-position-v1')).toBeNull();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('ignores the old native mode preference and returns to the embedded linked chat', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  localStorage.setItem('readest-companion-launch-mode-v1', 'native');
  renderBook('first-book', () => ({ x: 0, y: 0, width: 300, height: 600 }));
  await openMenu();
  expect(screen.queryByText('Live page awareness (experimental)')).toBeNull();
  expect(screen.getByRole('button', { name: 'Share current page with ChatGPT' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close AI companion options' }));
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke.mock.calls[1]![1].payload).toMatchObject({
    url: firstChat,
    chatgptEmbedded: 'open',
  });
});

it('captures the current reader region through the native page button, in the same chat', async () => {
  const region = { x: 0, y: 20, width: 340, height: 600 };
  const getRegion = vi.fn(() => region);
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book', getRegion);
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  const previous = mocks.invoke.mock.calls[1]![1].payload;
  for (const callback of mocks.listeners) callback({ session: 'a-different-book' });
  expect(getRegion).not.toHaveBeenCalled();
  for (const callback of mocks.listeners) callback({ session: previous.chatgptSession });
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(3));
  expect(mocks.invoke.mock.calls[2]![1].payload).toEqual({
    ...previous,
    chatgptEmbedded: 'attachPage',
    chatgptPageRegion: region,
  });
  expect(getRegion).toHaveBeenCalledTimes(1);
});

it('does not allow queued toolbar requests to capture a different book after unmount', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const getRegion = vi.fn(() => ({ x: 0, y: 0, width: 300, height: 600 }));
  const first = renderBook('first-book', getRegion);
  fireEvent.click(await shortcut());
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  const previous = mocks.invoke.mock.calls[1]![1].payload;
  const oldCallbacks = [...mocks.listeners];
  first.unmount();
  for (const callback of oldCallbacks) callback({ session: previous.chatgptSession });
  expect(getRegion).not.toHaveBeenCalled();
  expect(mocks.invoke.mock.calls).toHaveLength(3);
});
