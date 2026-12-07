'use client';

import { LuMessageCircleMore } from 'react-icons/lu';
import { Mic } from 'lucide-react';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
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
  const { appService } = useEnv();
  const { settings } = useSettingsStore();
  const openVoiceDock = useNotebookStore((state) => state.openVoiceDock);
  const canVoice = !!appService?.isAndroidApp && settings?.aiSettings?.enabled && settings?.aiSettings?.provider === 'chatgpt-plan';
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
    <div
      className='fixed right-5 z-[35] flex items-center gap-2'
      style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {canVoice && (
        <button
          type='button'
          onClick={openVoiceDock}
          aria-label='Start voice discussion now'
          title='Start voice discussion now'
          className='btn btn-primary btn-circle h-14 w-14 shadow-lg'
        >
          <Mic aria-hidden='true' className='h-6 w-6' />
        </button>
      )}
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
