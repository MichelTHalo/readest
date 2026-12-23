'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  ImagePlus,
  Link2,
  MessageCircle,
  Mic,
  PanelTop,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from '@/hooks/useTranslation';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';
import {
  bookChatGPTLinkKey,
  normalizeChatGPTConversationLink,
} from '@/services/companion/chatgptLink';
import type { ReadingContext } from '@/services/companion/geminiLive';
import GeminiCompanionPanel, { type GeminiMode } from './GeminiCompanionPanel';

type Props = {
  bookHash: string;
  bookTitle: string;
  getReadingContext?: () => ReadingContext;
  getPageRegion?: () => { x: number; y: number; width: number; height: number } | null;
  onOpenReadestAI: () => void;
  onOpenReadestVoice?: () => void;
};

/**
 * Single per-book ChatGPT shortcut. Long-press opens the companion settings and fallbacks.
 */
export default function ChatGPTCompanionMenu({
  bookHash,
  bookTitle,
  getReadingContext,
  getPageRegion,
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
  const [captureHidden, setCaptureHidden] = useState(false);
  const [error, setError] = useState('');
  const [geminiMode, setGeminiMode] = useState<GeminiMode | null>(null);
  const embeddedLink = useRef<string | null>(null);
  const mounted = useRef(true);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);

  const cancelHold = () => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    holdStart.current = null;
  };

  useEffect(
    () => () => {
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    },
    [],
  );

  const closeEmbedded = () => {
    const url = embeddedLink.current;
    embeddedLink.current = null;
    if (url) {
      void invoke('plugin:native-bridge|open_external_url', {
        payload: { url, chatgptEmbedded: 'close', chatgptSession: menuId },
      }).catch(() => {});
    }
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const url = embeddedLink.current;
      embeddedLink.current = null;
      if (url) {
        void invoke('plugin:native-bridge|open_external_url', {
          payload: { url, chatgptEmbedded: 'close', chatgptSession: menuId },
        }).catch(() => {});
      }
    };
  }, [menuId]);

  const launchEmbedded = async () => {
    const url = link && normalizeChatGPTConversationLink(link);
    if (!url || busy) return;
    setBusy(true);
    setError('');
    try {
      // Android's permission is optional for text. Web content must still
      // request and receive its own origin-scoped microphone permission.
      await invoke('plugin:native-bridge|companion_request_microphone_permission').catch(() => {});
      if (!mounted.current) return;
      embeddedLink.current = url;
      const result = await invoke<{ success: boolean }>('plugin:native-bridge|open_external_url', {
        payload: { url, chatgptEmbedded: 'open', chatgptSession: menuId },
      });
      if (!result.success) throw new Error('Could not open embedded panel');
      if (!mounted.current) {
        void invoke('plugin:native-bridge|open_external_url', {
          payload: { url, chatgptEmbedded: 'close', chatgptSession: menuId },
        }).catch(() => {});
        return;
      }
      setOpen(false);
      setEditing(false);
    } catch {
      if (mounted.current) {
        closeEmbedded();
        setOpen(true);
        setError(
          _(
            'Embedded ChatGPT could not open. Update Android System WebView or use the Chrome panel.',
          ),
        );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const shareCurrentPage = async () => {
    const url = link && normalizeChatGPTConversationLink(link);
    if (!url || busy || !getPageRegion) return;
    setBusy(true);
    setError('');
    setOpen(false);
    setCaptureHidden(true);
    try {
      // Hide the reader's companion button and menu before the native
      // window capture. The native side also hides the embedded overlay.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      if (!mounted.current) return;
      const region = getPageRegion();
      if (!region || region.width < 16 || region.height < 16) {
        throw new Error('Reader page is not visible');
      }
      embeddedLink.current = url;
      const result = await invoke<{ success: boolean }>('plugin:native-bridge|open_external_url', {
        payload: {
          url,
          chatgptEmbedded: 'preparePage',
          chatgptSession: menuId,
          chatgptPageRegion: region,
        },
      });
      if (!result.success) throw new Error('Could not prepare page');
      if (!mounted.current) {
        void invoke('plugin:native-bridge|open_external_url', {
          payload: { url, chatgptEmbedded: 'close', chatgptSession: menuId },
        }).catch(() => {});
      }
    } catch {
      if (mounted.current) {
        setOpen(true);
        setError(_('Could not prepare this page. Open a book and try again.'));
      }
    } finally {
      if (mounted.current) {
        setCaptureHidden(false);
        setBusy(false);
      }
    }
  };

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
    closeEmbedded();
    setDraft(link ?? '');
    setError('');
    setEditing(true);
  };

  const showOptions = () => {
    setOpen(true);
    setEditing(false);
  };

  const activateShortcut = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (busy || !loaded) return;
    if (open) {
      setOpen(false);
      setEditing(false);
      return;
    }
    if (link) {
      void launchEmbedded();
    } else {
      setOpen(true);
      edit();
    }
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
      setOpen(false);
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
  const launchLinkedChat = async () => {
    const url = link && normalizeChatGPTConversationLink(link);
    if (!url || busy) return;
    closeEmbedded();
    setBusy(true);
    setError('');
    try {
      const result = await invoke<{ success: boolean }>('plugin:native-bridge|open_external_url', {
        payload: { url, chatgptPanel: true },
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

  if (geminiMode) {
    return (
      <GeminiCompanionPanel
        key={geminiMode}
        bookHash={bookHash}
        bookTitle={bookTitle}
        mode={geminiMode}
        getContext={getReadingContext ?? (() => ({ title: bookTitle }))}
        onClose={() => {
          setGeminiMode(null);
          setOpen(false);
        }}
      />
    );
  }

  return (
    <div
      className='fixed end-5 z-[35] flex flex-col items-end gap-2'
      style={{
        bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))',
        visibility: captureHidden ? 'hidden' : undefined,
      }}
    >
      {open && (
        <section
          id={menuId}
          aria-label={_('AI companion')}
          className='eink-bordered bg-base-100 border-base-300 w-[min(20rem,calc(100vw-2.5rem))] max-h-[65dvh] overflow-y-auto rounded-2xl border p-3 shadow-xl'
        >
          <div className='flex items-center gap-2'>
            <div className='min-w-0 flex-1'>
              <h2 className='font-semibold'>{_('AI companion')}</h2>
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
              <button
                type='button'
                className='btn btn-contrast min-h-11 w-full justify-start'
                onClick={() => {
                  closeEmbedded();
                  setGeminiMode('voice');
                }}
              >
                <Mic aria-hidden='true' className='size-5' /> {_('Gemini Live voice')}
              </button>
              <button
                type='button'
                className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                onClick={() => {
                  closeEmbedded();
                  setGeminiMode('text');
                }}
              >
                <MessageCircle aria-hidden='true' className='size-5' /> {_('Gemini text chat')}
              </button>
              <button
                type='button'
                className='btn btn-ghost min-h-11 w-full justify-start'
                onClick={() => {
                  closeEmbedded();
                  setGeminiMode('settings');
                }}
              >
                <Settings2 aria-hidden='true' className='size-4' /> {_('Gemini settings')}
              </button>
              <div className='border-base-300 flex items-center justify-between gap-2 border-t pt-2'>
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
                className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                disabled={!link || busy || !loaded}
                onClick={() => void launchLinkedChat()}
              >
                <Sparkles aria-hidden='true' className='size-5' /> {_('Open ChatGPT panel')}
              </button>
              <button
                type='button'
                className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                disabled={!link || busy || !loaded}
                onClick={() => void launchEmbedded()}
              >
                <PanelTop aria-hidden='true' className='size-5' />{' '}
                {_('Embedded ChatGPT (experimental)')}
              </button>
              {getPageRegion && (
                <button
                  type='button'
                  className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                  disabled={!link || busy || !loaded}
                  onClick={() => void shareCurrentPage()}
                >
                  <ImagePlus aria-hidden='true' className='size-5' />
                  {_('Share current page with ChatGPT')}
                </button>
              )}
              <div className='border-base-300 flex flex-wrap gap-1 border-t pt-1'>
                <button
                  type='button'
                  className='btn btn-ghost min-h-11'
                  onClick={() => {
                    closeEmbedded();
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
                      closeEmbedded();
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
      <button
        type='button'
        onClick={activateShortcut}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          cancelHold();
          suppressClick.current = false;
          holdStart.current = { x: event.clientX, y: event.clientY };
          holdTimer.current = setTimeout(() => {
            suppressClick.current = true;
            cancelHold();
            showOptions();
          }, 550);
        }}
        onPointerMove={(event) => {
          const start = holdStart.current;
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
            cancelHold();
          }
        }}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onPointerLeave={cancelHold}
        onContextMenu={(event) => {
          event.preventDefault();
          if (holdStart.current) suppressClick.current = true;
          cancelHold();
          showOptions();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            suppressClick.current = false;
            showOptions();
          }
        }}
        aria-label={open ? _('Close AI companion options') : _('Open linked ChatGPT')}
        title={_('Tap to open ChatGPT. Long-press for companion options.')}
        aria-expanded={open}
        disabled={busy || !loaded}
        aria-controls={open ? menuId : undefined}
        className='btn btn-contrast btn-circle h-14 w-14 select-none shadow-lg'
      >
        {open ? (
          <X aria-hidden='true' className='size-6' />
        ) : (
          <Sparkles aria-hidden='true' className='size-6' />
        )}
      </button>
    </div>
  );
}
