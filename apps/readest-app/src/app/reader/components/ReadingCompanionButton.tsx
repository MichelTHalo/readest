'use client';

import { useEffect, useRef } from 'react';
import { LuMessageCircleMore } from 'react-icons/lu';
import { getCompanionPreferences, openReadingCompanion } from '@/services/readingCompanion';
import { eventDispatcher } from '@/utils/event';

const launch = async (automatic = false) => {
  try {
    const prefs = getCompanionPreferences();
    if (automatic && !prefs.autoOpen) return;
    const result = await openReadingCompanion(prefs.app, automatic);
    if (!result.success) throw new Error('Could not open the companion app.');
  } catch (error) {
    eventDispatcher.dispatch('toast', {
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
      timeout: 3500,
    });
  }
};

export default function ReadingCompanionButton({ bookKey }: { bookKey: string }) {
  const openedBook = useRef<string | null>(null);

  useEffect(() => {
    if (openedBook.current === bookKey) return;
    openedBook.current = bookKey;
    void launch(true);
  }, [bookKey]);

  return (
    <button
      type='button'
      aria-label='Open reading companion in split screen'
      title='Open reading companion in split screen'
      onClick={() => void launch()}
      className='btn btn-circle btn-outline bg-base-100 fixed right-5 z-[35] h-12 w-12 shadow-lg'
      style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}
    >
      <LuMessageCircleMore aria-hidden='true' className='h-6 w-6' />
    </button>
  );
}
