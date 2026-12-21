import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import FloatingAIButton from '@/app/reader/components/FloatingAIButton';

const reader = vi.hoisted(() => ({
  key: 'hash-one-view-one',
  book: { hash: 'hash-one', title: 'First book' },
  android: true,
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { isAndroidApp: reader.android } }),
}));
vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: (select: (state: { sideBarBookKey: string }) => unknown) =>
    select({ sideBarBookKey: reader.key }),
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: { aiSettings: { enabled: true, provider: 'chatgpt-plan' } },
  }),
}));
vi.mock('@/store/notebookStore', () => ({
  useNotebookStore: (select: (state: Record<string, unknown>) => unknown) =>
    select({
      openVoiceDock: vi.fn(),
      isNotebookVisible: false,
      setNotebookVisible: vi.fn(),
      setNotebookActiveTab: vi.fn(),
    }),
}));
vi.mock('@/store/bookDataStore', () => ({ useBookData: () => ({ book: reader.book }) }));
vi.mock('@/app/reader/components/ChatGPTCompanionMenu', () => ({
  default: ({ bookHash, bookTitle }: { bookHash: string; bookTitle: string }) => (
    <div data-testid='linked-companion'>
      {bookHash}:{bookTitle}
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  reader.key = 'hash-one-view-one';
  reader.book = { hash: 'hash-one', title: 'First book' };
  reader.android = true;
});

it('uses a linked ChatGPT companion for the active Android book rather than generic AI shortcuts', () => {
  const view = render(<FloatingAIButton />);
  expect(screen.getByTestId('linked-companion').textContent).toBe('hash-one:First book');
  reader.key = 'hash-one-another-window';
  view.rerender(<FloatingAIButton />);
  expect(screen.getByTestId('linked-companion').textContent).toBe('hash-one:First book');
  reader.key = 'hash-two-view-one';
  reader.book = { hash: 'hash-two', title: 'Second book' };
  view.rerender(<FloatingAIButton />);
  expect(screen.getByTestId('linked-companion').textContent).toBe('hash-two:Second book');
});

it('leaves the existing AI text shortcut intact on non-Android platforms', () => {
  reader.android = false;
  render(<FloatingAIButton />);
  expect(screen.queryByTestId('linked-companion')).toBeNull();
  expect(screen.getByRole('button', { name: 'Open AI text conversation' })).toBeTruthy();
});
