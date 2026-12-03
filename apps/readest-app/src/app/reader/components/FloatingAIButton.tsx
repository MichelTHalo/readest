'use client';

import { LuMessageCircleMore } from 'react-icons/lu';
import { useNotebookStore } from '@/store/notebookStore';
import { useSidebarStore } from '@/store/sidebarStore';

/**
 * Opens Readest's existing per-document AI notebook. Conversations continue
 * to use Readest's own session storage and provider settings.
 *
 * On narrow screens the notebook overlays the book; on wider screens users
 * can dock it using Readest's existing pin control.
 */
export default function FloatingAIButton() {
  const activeBookKey = useSidebarStore((state) => state.sideBarBookKey);
  const isNotebookVisible = useNotebookStore((state) => state.isNotebookVisible);
  const setNotebookVisible = useNotebookStore((state) => state.setNotebookVisible);
  const setNotebookActiveTab = useNotebookStore((state) => state.setNotebookActiveTab);

  // Only display while a book is active and the AI notebook is closed.
  if (!activeBookKey || isNotebookVisible) return null;

  const openAssistant = () => {
    setNotebookActiveTab('ai');
    setNotebookVisible(true);
  };

  return (
    <button
      type='button'
      onClick={openAssistant}
      aria-label='Discuss this document with AI'
      title='Discuss this document with AI'
      className='btn btn-primary btn-circle fixed right-5 z-[35] h-14 w-14 shadow-lg'
      style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}
    >
      <LuMessageCircleMore aria-hidden='true' className='h-6 w-6' />
    </button>
  );
}
