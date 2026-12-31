import { useEffect, useRef, useState } from 'react';
import { subscribeReplicaSyncReady } from '@/services/sync/replicaSync';
import { useAuth } from '@/context/AuthContext';
import { useSettingsStore } from '@/store/settingsStore';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';
import { bookChatGPTLinkKey, normalizeChatGPTConversationLink } from './chatgptLink';
import {
  chatLinkFromUrl,
  chatLinkUrl,
  readAccountChatLink,
  pickChatLink,
  sameChatLink,
  syncAccountChatLink,
  writeAccountChatLink,
  type ChatLinkRecord,
} from './chatgptLinkSync';

const SYNC_INTERVAL_MS = 20_000;
const FIRST_SYNC_TIMEOUT_MS = 4_000;

export function useBookChatGPTLink(bookHash: string) {
  const { user } = useAuth();
  const accountId = user?.id;
  const settingsEnabled = useSettingsStore((s) => s.settings?.syncCategories?.settings !== false);
  const [state, setState] = useState<{ link: string | null; loaded: boolean }>({
    link: null,
    loaded: false,
  });
  const [loadFailed, setLoadFailed] = useState(false);
  const context = useRef<{
    active: boolean;
    accountId?: string;
    record?: ChatLinkRecord;
    queue: Promise<void>;
    requestSync: () => void;
  } | null>(null);

  useEffect(() => {
    const ctx: NonNullable<typeof context.current> = {
      active: true,
      accountId,
      queue: Promise.resolve(),
      requestSync: () => {},
    };
    context.current = ctx;
    setState({ link: null, loaded: false });
    setLoadFailed(false);
    let syncing = false;
    let localReady = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      if (ctx.active) setState({ link: chatLinkUrl(ctx.record), loaded: true });
    };
    const sync = async () => {
      if (!ctx.active || !ctx.accountId || !settingsEnabled) return;
      const account = ctx.accountId;
      try {
        const received = await syncAccountChatLink(account, bookHash, ctx.record);
        if (!ctx.active || !received) return;
        // Local edits never wait on the network. Recheck the record after
        // joining the local write queue so a late pull cannot overwrite one.
        const apply = async () => {
          if (!ctx.active) return;
          const updated = pickChatLink(ctx.record, received);
          if (!updated || sameChatLink(ctx.record, updated)) return;
          await writeAccountChatLink(account, bookHash, updated);
          ctx.record = updated;
        };
        ctx.queue = ctx.queue.then(apply, apply).catch(() => {});
        await ctx.queue;
      } catch {
        // Offline/server errors keep the saved local link usable. Retry on
        // resume, reconnect, or the next visible interval.
      } finally {
        if (timer) clearTimeout(timer);
        show();
      }
    };
    ctx.requestSync = () => {
      if (!ctx.active || !localReady || syncing || !accountId || !settingsEnabled) return;
      syncing = true;
      void sync().finally(() => {
        syncing = false;
      });
    };

    ctx.queue = (async () => {
      try {
        if (accountId) {
          ctx.record = await readAccountChatLink(accountId, bookHash);
        } else {
          const saved = await getSecureItem({ key: bookChatGPTLinkKey(bookHash) });
          if (saved.error) throw new Error('Could not read saved link');
          const normalized = saved.value && normalizeChatGPTConversationLink(saved.value);
          if (normalized) ctx.record = chatLinkFromUrl(normalized, 0);
        }
        if (!ctx.active) return;
        localReady = true;
        // On a new device give the cloud a short chance to supply the link
        // before showing the first-time setup flow; offline never blocks reading.
        if (ctx.record || !accountId || !settingsEnabled) show();
        else timer = setTimeout(show, FIRST_SYNC_TIMEOUT_MS);
        ctx.requestSync();
      } catch {
        if (ctx.active) {
          setLoadFailed(true);
          show();
        }
      }
    })();

    const resume = () => {
      if (document.visibilityState === 'visible') ctx.requestSync();
    };
    const interval = setInterval(resume, SYNC_INTERVAL_MS);
    const unsubscribe = accountId && settingsEnabled ? subscribeReplicaSyncReady(resume) : () => {};
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      ctx.active = false;
      if (timer) clearTimeout(timer);
      clearInterval(interval);
      unsubscribe();
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [bookHash, accountId, settingsEnabled]);

  const saveLink = async (url: string | null) => {
    const ctx = context.current;
    if (!ctx?.active) throw new Error('Conversation unavailable');
    const write = async () => {
      if (!ctx.active) throw new Error('Conversation unavailable');
      const record = chatLinkFromUrl(url, Math.max(Date.now(), (ctx.record?.updatedAt ?? 0) + 1));
      if (ctx.accountId) {
        await writeAccountChatLink(ctx.accountId, bookHash, record);
      } else {
        const key = bookChatGPTLinkKey(bookHash);
        const result =
          url === null
            ? await clearSecureItem({ key })
            : await setSecureItem({ key, value: chatLinkUrl(record)!, deviceBound: true });
        if (!result.success) throw new Error('Could not save link');
      }
      ctx.record = record;
      if (ctx.active) {
        setLoadFailed(false);
        setState({ link: chatLinkUrl(record), loaded: true });
      }
    };
    const operation = ctx.queue.then(write, write);
    ctx.queue = operation.catch(() => {});
    await operation;
    ctx.requestSync();
  };

  return { ...state, loadFailed, saveLink };
}
