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
  const chat = screen.getByRole<HTMLButtonElement>('button', { name: 'Chat' });
  const voice = screen.getByRole<HTMLButtonElement>('button', { name: 'Voice chat' });
  expect(chat.disabled).toBe(true);
  expect(voice.disabled).toBe(true);
  fireEvent.click(chat);
  fireEvent.click(voice);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('saves the exact project conversation, then opens it from either Chat or Voice chat', async () => {
  renderBook('first-book');
  openMenu();
  fireEvent.click(await screen.findByRole('button', { name: 'Link conversation' }));
  fireEvent.change(screen.getByLabelText('Private conversation URL'), {
    target: { value: firstChat },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Linked to this book');
  expect(mocks.links.get(bookChatGPTLinkKey('first-book'))).toBe(firstChat);
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat },
    }),
  );
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull());
  openMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Voice chat' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke.mock.calls[1]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat } },
  ]);
});

it('keeps the links of two books separate after reopening the menu', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.links.set(bookChatGPTLinkKey('second-book'), otherChat);
  const first = renderBook('first-book');
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Voice chat' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  first.unmount();
  renderBook('second-book');
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
  expect(mocks.invoke.mock.calls[0]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat } },
  ]);
  expect(mocks.invoke.mock.calls[1]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: otherChat } },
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
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Voice chat' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not open the linked conversation',
  );
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke.mock.calls[0]).toEqual([
    'plugin:native-bridge|open_external_url',
    { payload: { url: firstChat } },
  ]);
});

it('removes only the current book link and prevents further launches', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  mocks.links.set(bookChatGPTLinkKey('second-book'), otherChat);
  renderBook('first-book');
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Edit link' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
  await screen.findByText('No conversation linked');
  expect(mocks.links.has(bookChatGPTLinkKey('first-book'))).toBe(false);
  expect(mocks.links.get(bookChatGPTLinkKey('second-book'))).toBe(otherChat);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Chat' }).disabled).toBe(true);
});
