import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatGPTCompanionMenu from '@/app/reader/components/ChatGPTCompanionMenu';
import { bookChatGPTLinkKey } from '@/services/companion/chatgptLink';

const mocks = vi.hoisted(() => ({
  links: new Map<string, string>(),
  invoke: vi.fn(),
  translate: (value: string) => value,
}));

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => mocks.translate }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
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
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({ success: true });
});
afterEach(cleanup);

function renderBook(bookHash: string) {
  return render(
    <ChatGPTCompanionMenu
      key={bookHash}
      bookHash={bookHash}
      bookTitle={bookHash}
      onOpenReadestAI={vi.fn()}
    />,
  );
}
function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'ChatGPT companion' }));
}

it('cannot open any ChatGPT conversation before the book has a private link', async () => {
  renderBook('first-book');
  openMenu();
  await screen.findByRole('button', { name: 'Link conversation' });
  const panel = screen.getByRole<HTMLButtonElement>('button', { name: 'Open ChatGPT panel' });
  expect(panel.disabled).toBe(true);
  fireEvent.click(panel);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('opens a real browser panel for the saved project chat and relaunches in one tap', async () => {
  renderBook('first-book');
  openMenu();
  fireEvent.click(await screen.findByRole('button', { name: 'Link conversation' }));
  fireEvent.change(screen.getByLabelText('Private conversation URL'), {
    target: { value: firstChat },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Linked to this book');
  expect(mocks.links.get(bookChatGPTLinkKey('first-book'))).toBe(firstChat);
  expect(screen.queryByRole('button', { name: 'Voice chat' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT panel' }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat, chatgptPanel: true },
    }),
  );
  const launcher = await screen.findByRole('button', { name: 'Open linked ChatGPT panel' });
  fireEvent.click(launcher);
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke.mock.calls[1]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat, chatgptPanel: true } },
  ]);
});

it('keeps the links of two books separate after reopening the menu', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.links.set(bookChatGPTLinkKey('second-book'), otherChat);
  const first = renderBook('first-book');
  fireEvent.click(await screen.findByRole('button', { name: 'Open linked ChatGPT panel' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  first.unmount();
  renderBook('second-book');
  fireEvent.click(await screen.findByRole('button', { name: 'Open linked ChatGPT panel' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke.mock.calls[0]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat, chatgptPanel: true } },
  ]);
  expect(mocks.invoke.mock.calls[1]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: otherChat, chatgptPanel: true } },
  ]);
});

it('rejects project-only and shared links rather than saving a wrong target', async () => {
  renderBook('first-book');
  openMenu();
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

it('does not open a generic chat when Android cannot launch the linked conversation', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.invoke.mockRejectedValueOnce(new Error('No activity found'));
  renderBook('first-book');
  fireEvent.click(await screen.findByRole('button', { name: 'Open linked ChatGPT panel' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not open the ChatGPT panel',
  );
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke.mock.calls[0]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat, chatgptPanel: true } },
  ]);
});

it('removes only the current book link and prevents further launches', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.links.set(bookChatGPTLinkKey('second-book'), otherChat);
  renderBook('first-book');
  fireEvent.contextMenu(await screen.findByRole('button', { name: 'Open linked ChatGPT panel' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit link' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
  await screen.findByText('No conversation linked');
  expect(mocks.links.has(bookChatGPTLinkKey('first-book'))).toBe(false);
  expect(mocks.links.get(bookChatGPTLinkKey('second-book'))).toBe(otherChat);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Open ChatGPT panel' }).disabled,
  ).toBe(true);
});

it('shows only one floating launcher and opens the same partial panel on tap', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const launcher = await screen.findByRole('button', { name: 'Open linked ChatGPT panel' });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(launcher);
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  expect(mocks.invoke.mock.calls[0]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat, chatgptPanel: true } },
  ]);
});

it('long press opens link settings without opening the browser', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const launcher = await screen.findByRole('button', { name: 'Open linked ChatGPT panel' });
  fireEvent.pointerDown(launcher, { button: 0, clientX: 12, clientY: 12 });
  await screen.findByRole('button', { name: 'Edit link' }, { timeout: 1500 });
  fireEvent.pointerUp(launcher, { button: 0 });
  fireEvent.click(launcher, { detail: 1 });
  expect(screen.getByRole('button', { name: 'Edit link' })).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('a cancelled or moved press does not open settings', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const launcher = await screen.findByRole('button', { name: 'Open linked ChatGPT panel' });
  fireEvent.pointerDown(launcher, { button: 0, clientX: 12, clientY: 12 });
  fireEvent.pointerMove(launcher, { clientX: 45, clientY: 12 });
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(screen.queryByRole('button', { name: 'Edit link' })).toBeNull();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('opens link settings with the keyboard context menu shortcut', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  renderBook('first-book');
  const launcher = await screen.findByRole('button', { name: 'Open linked ChatGPT panel' });
  fireEvent.keyDown(launcher, { key: 'F10', shiftKey: true });
  expect(screen.getByRole('button', { name: 'Edit link' })).toBeTruthy();
  expect(mocks.invoke).not.toHaveBeenCalled();
});
