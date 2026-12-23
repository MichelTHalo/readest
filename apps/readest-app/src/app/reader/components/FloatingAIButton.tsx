'use client';

import { LuMessageCircleMore } from 'react-icons/lu';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useNotebookStore } from '@/store/notebookStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useBookData } from '@/store/bookDataStore';
import { getBookProgress } from '@/store/readerProgressStore';
import ChatGPTCompanionMenu from './ChatGPTCompanionMenu';

/**
 * Android uses a per-book ChatGPT companion menu. Other platforms retain
 * the existing Readest AI notebook shortcut.
 */
export default function FloatingAIButton() {
  const activeBookKey = useSidebarStore((state) => state.sideBarBookKey);
  const { appService } = useEnv();
  const bookData = useBookData(activeBookKey);
  const book = bookData?.book;
  const { settings } = useSettingsStore();
  const openVoiceDock = useNotebookStore((state) => state.openVoiceDock);
  const canVoice =
    !!appService?.isAndroidApp &&
    settings?.aiSettings?.enabled &&
    settings?.aiSettings?.provider === 'chatgpt-plan';
  const isNotebookVisible = useNotebookStore((state) => state.isNotebookVisible);
  const setNotebookVisible = useNotebookStore((state) => state.setNotebookVisible);
  const setNotebookActiveTab = useNotebookStore((state) => state.setNotebookActiveTab);

  // Only display while a book is active and the AI notebook is closed.
  if (!activeBookKey || isNotebookVisible) return null;

  const openAssistant = () => {
    setNotebookActiveTab('ai');
    setNotebookVisible(true);
  };

  if (appService?.isAndroidApp) {
    if (!book?.hash) return null;
    return (
      <ChatGPTCompanionMenu
        key={book.hash}
        bookHash={book.hash}
        bookTitle={book.title}
        getPageRegion={() => {
          const reader = document.getElementById(`foliate-view-${activeBookKey}`);
          if (!reader?.isConnected) return null;
          const rect = reader.getBoundingClientRect();
          const x = Math.max(0, rect.left);
          const y = Math.max(0, rect.top);
          const right = Math.min(window.innerWidth, rect.right);
          const bottom = Math.min(window.innerHeight, rect.bottom);
          if (right - x < 16 || bottom - y < 16) return null;
          return { x, y, width: right - x, height: bottom - y };
        }}
        getReadingContext={() => {
          const progress = getBookProgress(activeBookKey);
          const excerpt = progress?.range?.toString().trim().slice(0, 4000);
          const total = bookData?.isFixedLayout
            ? progress?.section.total
            : progress?.pageinfo.total;
          return {
            title: book.title,
            author: book.author,
            page:
              progress?.pageItem?.label ||
              (progress?.pageinfo ? `${progress.page} / ${total}` : undefined),
            section: progress?.sectionLabel,
            excerpt: excerpt || undefined,
          };
        }}
        onOpenReadestAI={openAssistant}
        onOpenReadestVoice={canVoice ? openVoiceDock : undefined}
      />
    );
  }

  return (
    <div
      className='fixed right-5 z-[35] flex items-center gap-2'
      style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}
    >
      <button
        type='button'
        onClick={openAssistant}
        aria-label='Open AI text conversation'
        title='Open AI text conversation'
        className='btn btn-outline btn-circle h-12 w-12 bg-base-100 shadow-lg'
      >
        <LuMessageCircleMore aria-hidden='true' className='h-6 w-6' />
      </button>
    </div>
  );
}
