import { useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useEnv } from '@/context/EnvContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTransferStore } from '@/store/transferStore';
import { isReadestCloudStorageActive } from '@/services/sync/cloudSyncProvider';
import { isSyncCategoryEnabled } from '@/services/sync/syncCategories';
import { isDemoBook } from '@/services/demoBooks';
import { isFeedBook } from '@/services/rss/feedBookUrl';
import { isAudiobook } from '@/utils/audiobook';
import { transferManager } from '@/services/transferManager';

// Ingest already queues books imported while signed in. Recover the ones
// imported before login, or before the transfer manager had initialized.
// Downloads remain on-demand (opening a cloud book downloads it automatically)
// to avoid downloading an entire library onto a phone without asking.
export function useLiveLabAutoUpload(libraryLoaded: boolean) {
  const { user } = useAuth();
  const { appService } = useEnv();
  const library = useLibraryStore((s) => s.library);
  const cloudEnabled = useSettingsStore((s) => isReadestCloudStorageActive(s.settings));
  const booksEnabled = useSettingsStore((s) => s.settings?.syncCategories?.book !== false);
  useEffect(() => {
    if (!appService?.isMobile || !user || !libraryLoaded || !cloudEnabled || !booksEnabled) return;
    let cancelled = false;
    const run = async () => {
      await transferManager.waitUntilReady();
      for (const book of useLibraryStore.getState().library) {
        if (cancelled || !isSyncCategoryEnabled('book')) return;
        if (
          book.deletedAt ||
          book.uploadedAt ||
          book.liveLabCloudUploadSuppressed ||
          isDemoBook(book) ||
          isFeedBook(book) ||
          isAudiobook(book)
        )
          continue;
        const transfers = Object.values(useTransferStore.getState().transfers);
        // The queue owns retries and user cancellation. Never create a fresh
        // upload loop when a remote quota failure or explicit removal occurred.
        if (
          transfers.some(
            (item) =>
              item.kind === 'book' &&
              item.bookHash === book.hash &&
              (item.type === 'upload' || item.type === 'delete'),
          )
        )
          continue;
        let available = false;
        try {
          available = await appService.isBookAvailable(book);
        } catch {
          continue;
        }
        if (cancelled || !isSyncCategoryEnabled('book')) return;
        const current = useLibraryStore.getState().getBookByHash(book.hash);
        if (
          available &&
          current &&
          !current.deletedAt &&
          !current.uploadedAt &&
          !current.liveLabCloudUploadSuppressed
        ) {
          transferManager.queueUpload(current);
        }
      }
    };
    // Let login/library hydration settle and collapse a burst of imports.
    const timer = setTimeout(() => {
      void run().catch(() => {});
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [user, appService, libraryLoaded, library, cloudEnabled, booksEnabled]);
}
