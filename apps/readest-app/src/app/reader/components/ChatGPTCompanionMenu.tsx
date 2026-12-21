'use client';

import { useEffect, useId, useState } from 'react';
import { Link2, MessageCircle, Mic, Settings2, X } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from '@/hooks/useTranslation';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';
import {
  bookChatGPTLinkKey,
  normalizeChatGPTConversationLink,
} from '@/services/companion/chatgptLink';

type Props = {
  bookHash: string;
  bookTitle: string;
  onOpenReadestAI: () => void;
  onOpenReadestVoice?: () => void;
};

/**
 * One private ChatGPT conversation per book, opened in a browser-managed
 * partial Custom Tab. Its native web controls handle text and voice.
 */
export default function ChatGPTCompanionMenu({
  bookHash,
  bookTitle,
  onOpenReadestAI,
  onOpenReadestVoice,
}: Props) {
  const _ = useTranslation();
  const menuId = useId();
  const inputId = useId();
  const storageKey = bookChatGPTLinkKey(bookHash);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    void getSecureItem({ key: storageKey })
      .then((result) => {
        if (!current) return;
        if (result.error) throw new Error('Could not read the saved link');
        const saved = result.value ? normalizeChatGPTConversationLink(result.value) : null;
        setLink(saved);
        if (result.value && !saved)
          setError(_('The saved ChatGPT link is invalid. Link the conversation again.'));
        setLoaded(true);
      })
      .catch(() => {
        if (current) {
          setError(_('Could not load your saved ChatGPT link.'));
          setLoaded(true);
        }
      });
    return () => {
      current = false;
    };
  }, [storageKey, _]);

  const edit = () => {
    setDraft(link ?? '');
    setError('');
    setEditing(true);
  };

  const save = async () => {
    const valid = normalizeChatGPTConversationLink(draft);
    if (!valid) {
      setError(
        _('Paste a private ChatGPT conversation URL, not a shared link or a project homepage.'),
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await setSecureItem({ key: storageKey, value: valid, deviceBound: true });
      if (!result.success) throw new Error('Could not save the link');
      setLink(valid);
      setEditing(false);
    } catch {
      setError(_('Could not save the ChatGPT link on this device.'));
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await clearSecureItem({ key: storageKey });
      if (!result.success) throw new Error('Could not remove the link');
      setLink(null);
      setDraft('');
      setEditing(false);
    } catch {
      setError(_('Could not remove the ChatGPT link on this device.'));
    } finally {
      setBusy(false);
    }
  };

  // The Chrome panel receives the exact saved conversation URL. Never
  // fall back to an external app or start a different conversation.
  const launchLinkedChat = async (compactVoice = false) => {
    const url = link && normalizeChatGPTConversationLink(link);
    if (!url || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await invoke<{ success: boolean }>('plugin:native-bridge|open_external_url', {
        payload: {
          url,
          chatgptPanel: true,
          ...(compactVoice ? { chatgptCompactVoice: true } : {}),
        },
      });
      if (!result.success) throw new Error('Could not open the link');
      setOpen(false);
      setEditing(false);
    } catch {
      setOpen(true);
      setError(_('Could not open the ChatGPT panel. Install or update Chrome and try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className='fixed end-5 z-[35] flex flex-col items-end gap-2'
      style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {open && (
        <section
          id={menuId}
          aria-label={_('ChatGPT companion')}
          className='eink-bordered bg-base-100 border-base-300 w-[min(20rem,calc(100vw-2.5rem))] max-h-[65dvh] overflow-y-auto rounded-2xl border p-3 shadow-xl'
        >
          <div className='flex items-center gap-2'>
            <div className='min-w-0 flex-1'>
              <h2 className='font-semibold'>{_('ChatGPT companion')}</h2>
              <p className='text-base-content/70 truncate text-xs' title={bookTitle}>
                {bookTitle}
              </p>
            </div>
            <button
              type='button'
              className='btn btn-ghost btn-circle min-h-11 min-w-11'
              aria-label={_('Close')}
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setEditing(false);
              }}
            >
              <X aria-hidden='true' className='size-5' />
            </button>
          </div>
          {loaded && editing ? (
            <div className='mt-2 space-y-2'>
              <label className='text-sm font-medium' htmlFor={inputId}>
                {_('Private conversation URL')}
              </label>
              <p className='text-base-content/70 text-xs'>
                {_(
                  'Open your existing book discussion in ChatGPT on the web and copy its address. Do not create a shared link.',
                )}
              </p>
              <input
                id={inputId}
                type='url'
                inputMode='url'
                dir='ltr'
                autoComplete='off'
                spellCheck={false}
                placeholder='https://chatgpt.com/c/…'
                className='input eink-bordered w-full'
                value={draft}
                disabled={busy}
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className='flex flex-wrap items-center justify-end gap-2'>
                {link && (
                  <button
                    type='button'
                    className='btn btn-ghost min-h-11'
                    disabled={busy}
                    onClick={() => void unlink()}
                  >
                    {_('Remove link')}
                  </button>
                )}
                <button
                  type='button'
                  className='btn btn-ghost min-h-11'
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setError('');
                  }}
                >
                  {_('Cancel')}
                </button>
                <button
                  type='button'
                  className='btn btn-contrast min-h-11'
                  disabled={busy}
                  onClick={() => void save()}
                >
                  {_('Save')}
                </button>
              </div>
            </div>
          ) : (
            <div className='mt-2 space-y-2'>
              <div className='flex items-center justify-between gap-2'>
                <p className='text-base-content/70 text-xs'>
                  {loaded
                    ? link
                      ? _('Linked to this book')
                      : _('No conversation linked')
                    : _('Loading…')}
                </p>
                {loaded && link && (
                  <button
                    type='button'
                    className='btn btn-ghost min-h-11'
                    onClick={edit}
                    disabled={busy}
                  >
                    <Settings2 aria-hidden='true' className='size-4' /> {_('Edit link')}
                  </button>
                )}
              </div>
              {loaded && !link && (
                <button
                  type='button'
                  className='btn btn-contrast min-h-11 w-full'
                  disabled={busy}
                  onClick={edit}
                >
                  <Link2 aria-hidden='true' className='size-4' /> {_('Link conversation')}
                </button>
              )}
              <button
                type='button'
                className='btn btn-contrast min-h-11 w-full justify-start'
                disabled={!link || busy || !loaded}
                onClick={() => void launchLinkedChat()}
              >
                <MessageCircle aria-hidden='true' className='size-5' /> {_('Open ChatGPT panel')}
              </button>
              <button
                type='button'
                className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                disabled={!link || busy || !loaded}
                onClick={() => void launchLinkedChat(true)}
              >
                <Mic aria-hidden='true' className='size-5' /> {_('Compact voice (experiment)')}
              </button>
              <p className='text-base-content/70 text-xs'>
                {_(
                  'For compact voice, start Voice in ChatGPT, then tap Chrome’s minimize control. Audio while minimized is experimental.',
                )}
              </p>
              <div className='border-base-300 flex flex-wrap gap-1 border-t pt-1'>
                <button
                  type='button'
                  className='btn btn-ghost min-h-11'
                  onClick={() => {
                    setOpen(false);
                    onOpenReadestAI();
                  }}
                >
                  {_('Readest AI')}
                </button>
                {onOpenReadestVoice && (
                  <button
                    type='button'
                    className='btn btn-ghost min-h-11'
                    onClick={() => {
                      setOpen(false);
                      onOpenReadestVoice();
                    }}
                  >
                    {_('Readest voice')}
                  </button>
                )}
              </div>
            </div>
          )}
          {error && (
            <p className='text-error mt-2 text-xs' role='alert'>
              {error}
            </p>
          )}
        </section>
      )}
      <div className='flex items-center gap-2'>
        {loaded && link && !open && (
          <button
            type='button'
            className='btn btn-outline btn-circle h-11 w-11 bg-base-100 shadow-lg'
            aria-label={_('ChatGPT companion settings')}
            aria-expanded={false}
            disabled={busy}
            onClick={() => {
              setOpen(true);
              setEditing(false);
            }}
          >
            <Settings2 aria-hidden='true' className='size-5' />
          </button>
        )}
        <button
          type='button'
          onClick={() => {
            if (loaded && link && !open) {
              void launchLinkedChat();
            } else {
              setOpen(!open);
              setEditing(false);
            }
          }}
          aria-label={
            loaded && link && !open ? _('Open linked ChatGPT panel') : _('ChatGPT companion')
          }
          aria-expanded={open}
          disabled={busy}
          aria-controls={open ? menuId : undefined}
          className='btn btn-contrast btn-circle h-14 w-14 shadow-lg'
        >
          {open ? (
            <X aria-hidden='true' className='size-6' />
          ) : (
            <MessageCircle aria-hidden='true' className='size-6' />
          )}
        </button>
        {loaded && link && !open && (
          <button
            type='button'
            className='btn btn-outline btn-circle h-14 w-14 bg-base-100 shadow-lg'
            aria-label={_('Open compact ChatGPT voice')}
            title={_('Compact voice (experiment)')}
            disabled={busy}
            onClick={() => void launchLinkedChat(true)}
          >
            <Mic aria-hidden='true' className='size-6' />
          </button>
        )}
      </div>
    </div>
  );
}
