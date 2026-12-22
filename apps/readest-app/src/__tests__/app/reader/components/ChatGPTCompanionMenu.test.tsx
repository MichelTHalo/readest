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
vi.mock('@/app/reader/components/GeminiCompanionPanel', () => ({
  default: ({ mode, bookHash }: { mode: string; bookHash: string }) => (
    <div data-testid='gemini-panel'>
      {mode}:{bookHash}
    </div>
  ),
}));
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
  fireEvent.click(screen.getByRole('button', { name: 'AI companion' }));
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

it('opens a real browser panel for the saved project chat and relaunches from the single chooser', async () => {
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
  openMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT panel' }));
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
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT panel' }));
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
  first.unmount();
  renderBook('second-book');
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT panel' }));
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
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT panel' }));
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
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Edit link' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
  await screen.findByText('No conversation linked');
  expect(mocks.links.has(bookChatGPTLinkKey('first-book'))).toBe(false);
  expect(mocks.links.get(bookChatGPTLinkKey('second-book'))).toBe(otherChat);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Open ChatGPT panel' }).disabled,
  ).toBe(true);
});

it('offers both integrated Gemini modes from a single floating launcher without launching a browser', async () => {
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const view = renderBook('first-book');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  openMenu();
  await screen.findByText('Linked to this book');
  expect(screen.getByRole('button', { name: 'Gemini text chat' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Gemini Live voice' }));
  expect(screen.getByTestId('gemini-panel').textContent).toBe('voice:first-book');
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(mocks.links.get(bookChatGPTLinkKey('first-book'))).toBe(firstChat);
  view.unmount();
  renderBook('second-book');
  openMenu();
  fireEvent.click(screen.getByRole('button', { name: 'Gemini text chat' }));
  expect(screen.getByTestId('gemini-panel').textContent).toBe('text:second-book');
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it('only opens the isolated embedded panel with a linked private conversation', async () => {
  const view = renderBook('first-book');
  openMenu();
  await screen.findByRole('button', { name: 'Link conversation' });
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Embedded ChatGPT (experimental)' })
      .disabled,
  ).toBe(true);
  view.unmount();
  mocks.links.set(bookChatGPTLinkKey('first-book'), firstChat);
  const linked = renderBook('first-book');
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Embedded ChatGPT (experimental)' }));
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
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Embedded ChatGPT (experimental)' }));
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
  openMenu();
  await screen.findByText('Linked to this book');
  fireEvent.click(screen.getByRole('button', { name: 'Embedded ChatGPT (experimental)' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Embedded ChatGPT could not open',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT panel' }));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:native-bridge|open_external_url', {
      payload: { url: firstChat, chatgptPanel: true },
    }),
  );
});
