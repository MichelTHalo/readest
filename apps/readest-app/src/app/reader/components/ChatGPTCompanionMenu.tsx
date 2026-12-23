'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ImagePlus, Link2, RotateCcw, Settings2, Sparkles, X } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from '@/hooks/useTranslation';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';
import {
  bookChatGPTLinkKey,
  normalizeChatGPTConversationLink,
} from '@/services/companion/chatgptLink';

const BUTTON_SIZE = 56;
const EDGE = 8;
const HOLD_MS = 450;
const POSITION_KEY = 'readest-chatgpt-launcher-position-v1';
const MODE_KEY = 'readest-companion-launch-mode-v1';
type LaunchMode = 'embedded' | 'native';

function loadLaunchMode(): LaunchMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'native' ? 'native' : 'embedded';
  } catch {
    return 'embedded';
  }
}

type Position = { x: number; y: number };
type LauncherRect = Position & { width: number; height: number };
type Gesture = {
  pointerId: number;
  start: Position;
  origin: Position;
  held: boolean;
  dragged: boolean;
  canceled: boolean;
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function travel() {
  return {
    x: Math.max(0, window.innerWidth - BUTTON_SIZE - EDGE * 2),
    y: Math.max(0, window.innerHeight - BUTTON_SIZE - EDGE * 2),
  };
}

function loadPosition(): Position | null {
  try {
    const value = JSON.parse(localStorage.getItem(POSITION_KEY) ?? 'null');
    if (value && Number.isFinite(value.x) && Number.isFinite(value.y)) {
      return { x: clamp(value.x, 0, 1), y: clamp(value.y, 0, 1) };
    }
  } catch {
    // A disabled storage area must not prevent the shortcut from opening.
  }
  return null;
}

function positionPixels(position: Position) {
  const range = travel();
  return { x: EDGE + position.x * range.x, y: EDGE + position.y * range.y };
}

type Props = {
  bookHash: string;
  bookTitle: string;
  getPageRegion?: () => { x: number; y: number; width: number; height: number } | null;
};

/**
 * A tap opens the linked chat; hold and drag to move, or hold and release for options.
 */
export default function ChatGPTCompanionMenu({ bookHash, bookTitle, getPageRegion }: Props) {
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
  const [embeddedFailed, setEmbeddedFailed] = useState(false);
  const [mode, setMode] = useState<LaunchMode>(loadLaunchMode);
  const embeddedLink = useRef<string | null>(null);
  const mounted = useRef(true);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<Position | null>(loadPosition);
  const latestPosition = useRef(position);
  const [viewportVersion, setViewportVersion] = useState(0);
  const suppressClick = useRef(false);

  const cancelHold = () => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    gesture.current = null;
  };

  useEffect(
    () => () => {
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    },
    [],
  );

  const launcherRect = (): LauncherRect | undefined => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    }
    return undefined;
  };

  const updateEmbeddedPosition = (anchor = launcherRect()) => {
    const url = embeddedLink.current;
    if (url && anchor) {
      void invoke('plugin:native-bridge|open_external_url', {
        payload: {
          url,
          chatgptEmbedded: 'position',
          chatgptSession: menuId,
          chatgptAnchor: anchor,
        },
      }).catch(() => {});
    }
  };

  useEffect(() => {
    const resize = () => setViewportVersion((version) => version + 1);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    if (!viewportVersion) return;
    const frame = requestAnimationFrame(() => updateEmbeddedPosition());
    return () => cancelAnimationFrame(frame);
    // Position updates must never reopen the linked WebView.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewportVersion]);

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

  const selectMode = (next: LaunchMode) => {
    if (next === mode) return;
    setMode(next);
    setError('');
    setEmbeddedFailed(false);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // The selection remains usable for this reader instance.
    }
  };

  const launchNative = async () => {
    const url = link && normalizeChatGPTConversationLink(link);
    if (!url || busy) return;
    setBusy(true);
    setError('');
    setEmbeddedFailed(false);
    try {
      // Android opens the validated URL in the official app, not in a browser.
      // Voice and screen sharing are started manually by the user there.
      const result = await invoke<{ success: boolean }>('plugin:native-bridge|open_external_url', {
        payload: { url, chatgptEmbedded: 'nativeApp', chatgptSession: menuId },
      });
      if (!result.success) throw new Error('Could not open the native app');
      if (!mounted.current) return;
      embeddedLink.current = null;
      setOpen(false);
      setEditing(false);
    } catch {
      if (mounted.current) {
        setOpen(true);
        setError(
          _(
            'Could not open this linked conversation in the official ChatGPT app. You can switch back to Embedded ChatGPT.',
          ),
        );
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const launchEmbedded = async () => {
    const url = link && normalizeChatGPTConversationLink(link);
    if (!url || busy) return;
    setBusy(true);
    setError('');
    setEmbeddedFailed(false);
    try {
      // Android's permission is optional for text. Web content must still
      // request and receive its own origin-scoped microphone permission.
      await invoke('plugin:native-bridge|companion_request_microphone_permission').catch(() => {});
      if (!mounted.current) return;
      embeddedLink.current = url;
      const result = await invoke<{ success: boolean }>('plugin:native-bridge|open_external_url', {
        payload: {
          url,
          chatgptEmbedded: 'open',
          chatgptSession: menuId,
          ...(launcherRect() ? { chatgptAnchor: launcherRect() } : {}),
        },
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
        setEmbeddedFailed(true);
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
          ...(launcherRect() ? { chatgptAnchor: launcherRect() } : {}),
        },
      });
      if (!result.success) throw new Error('Could not prepare page');
      if (!mounted.current) {
        void invoke('plugin:native-bridge|open_external_url', {
          payload: { url, chatgptEmbedded: 'close', chatgptSession: menuId },
        }).catch(() => {});
      }
    } catch (cause) {
      if (mounted.current) {
        setOpen(true);
        const detail =
          typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '';
        setError(
          _('Could not prepare this page. Open a book and try again.') +
            (detail ? ` (${detail})` : ''),
        );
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

  const resetPosition = () => {
    try {
      localStorage.removeItem(POSITION_KEY);
    } catch {
      // Reset the current reader even if storage is unavailable.
    }
    latestPosition.current = null;
    setPosition(null);
    setOpen(false);
    setEditing(false);
    // Read the new CSS-safe-area-aware location after React lays it out.
    requestAnimationFrame(() => requestAnimationFrame(() => updateEmbeddedPosition()));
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
      if (mode === 'native') void launchNative();
      else void launchEmbedded();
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

  // Position the menu independently of the button, including near the top/left edges.
  const pixels = position ? positionPixels(position) : null;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 320;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 640;
  const menuWidth = Math.min(320, Math.max(0, viewportWidth - EDGE * 2));
  const above = pixels ? pixels.y >= viewportHeight - pixels.y - BUTTON_SIZE : true;
  const menuLeft = pixels
    ? clamp(pixels.x + BUTTON_SIZE - menuWidth, EDGE, viewportWidth - EDGE - menuWidth) - pixels.x
    : undefined;
  const menuSpace = pixels
    ? Math.max(0, (above ? pixels.y : viewportHeight - pixels.y - BUTTON_SIZE) - EDGE * 2)
    : undefined;

  return (
    <div
      className='fixed z-[35] h-14 w-14'
      style={{
        ...(pixels
          ? { left: pixels.x, top: pixels.y }
          : {
              right: 'calc(8px + env(safe-area-inset-right, 0px))',
              bottom: 'calc(8px + env(safe-area-inset-bottom, 0px))',
            }),
        visibility: captureHidden ? 'hidden' : undefined,
      }}
    >
      {open && (
        <section
          id={menuId}
          aria-label={_('ChatGPT settings')}
          className='eink-bordered bg-base-100 border-base-300 absolute w-[min(20rem,calc(100vw-1rem))] max-h-[65dvh] overflow-y-auto rounded-2xl border p-3 shadow-xl'
          style={{
            ...(above ? { bottom: 'calc(100% + 8px)' } : { top: 'calc(100% + 8px)' }),
            ...(menuLeft === undefined ? { right: 0 } : { left: menuLeft }),
            maxHeight:
              menuSpace === undefined ? undefined : Math.min(menuSpace, viewportHeight * 0.65),
          }}
        >
          <div className='flex items-center gap-2'>
            <div className='min-w-0 flex-1'>
              <h2 className='font-semibold'>{_('ChatGPT settings')}</h2>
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
              <fieldset className='space-y-2' disabled={busy}>
                <legend className='text-base-content/70 mb-1 text-xs'>{_('Companion mode')}</legend>
                <label className='border-base-300 flex cursor-pointer items-center gap-3 rounded-xl border p-3'>
                  <input
                    type='radio'
                    name={menuId + '-launch-mode'}
                    className='radio radio-sm'
                    checked={mode === 'embedded'}
                    onChange={() => selectMode('embedded')}
                  />
                  <span className='flex min-w-0 flex-col'>
                    <span className='text-sm font-medium'>{_('Embedded ChatGPT')}</span>
                    <span className='text-base-content/70 text-xs'>
                      {_('Reader-controlled floating panel')}
                    </span>
                  </span>
                </label>
                <label className='border-base-300 flex cursor-pointer items-center gap-3 rounded-xl border p-3'>
                  <input
                    type='radio'
                    name={menuId + '-launch-mode'}
                    className='radio radio-sm'
                    checked={mode === 'native'}
                    onChange={() => selectMode('native')}
                  />
                  <span className='flex min-w-0 flex-col'>
                    <span className='text-sm font-medium'>
                      {_('Live page awareness (experimental)')}
                    </span>
                    <span className='text-base-content/70 text-xs'>
                      {_('Official ChatGPT app with screen sharing')}
                    </span>
                  </span>
                </label>
                {mode === 'native' && (
                  <p className='text-base-content/70 px-1 text-xs'>
                    {_(
                      'Tap the AI button to open your linked chat in the official app. Start voice and Share screen there, then select Readest Live Lab. Use Samsung pop-up view if the app opens full screen.',
                    )}
                  </p>
                )}
              </fieldset>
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
              {mode === 'embedded' && getPageRegion && (
                <div className='border-base-300 space-y-1.5 border-t pt-2'>
                  <button
                    type='button'
                    className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                    disabled={!link || busy || !loaded}
                    onClick={() => void shareCurrentPage()}
                  >
                    <ImagePlus aria-hidden='true' className='size-5' />
                    {_('Share current page with ChatGPT')}
                  </button>
                  <p className='text-base-content/70 px-1 text-xs'>
                    {_('Prepares an image of the current page. In ChatGPT, tap + to attach it.')}
                  </p>
                </div>
              )}
              <div className='border-base-300 border-t pt-2'>
                <button
                  type='button'
                  className='btn btn-ghost min-h-11 w-full justify-start'
                  disabled={busy || position === null}
                  onClick={resetPosition}
                >
                  <RotateCcw aria-hidden='true' className='size-4' /> {_('Reset button position')}
                </button>
              </div>
              {embeddedFailed && (
                <button
                  type='button'
                  className='btn btn-outline eink-bordered min-h-11 w-full justify-start'
                  disabled={!link || busy || !loaded}
                  onClick={() => void launchLinkedChat()}
                >
                  <Sparkles aria-hidden='true' className='size-5' /> {_('Open in Chrome instead')}
                </button>
              )}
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
        ref={buttonRef}
        onPointerDown={(event) => {
          if (event.button !== 0 || gesture.current) return;
          const rect = event.currentTarget.getBoundingClientRect();
          suppressClick.current = false;
          gesture.current = {
            pointerId: event.pointerId,
            start: { x: event.clientX, y: event.clientY },
            origin: { x: rect.left, y: rect.top },
            held: false,
            dragged: false,
            canceled: false,
          };
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Pointer capture may be unavailable with some input devices.
          }
          holdTimer.current = setTimeout(() => {
            if (gesture.current && !gesture.current.canceled) gesture.current.held = true;
          }, HOLD_MS);
        }}
        onPointerMove={(event) => {
          const active = gesture.current;
          if (!active || active.pointerId !== event.pointerId || active.canceled) return;
          const dx = event.clientX - active.start.x;
          const dy = event.clientY - active.start.y;
          if (!active.dragged && Math.hypot(dx, dy) <= 10) return;
          if (!active.held) {
            active.canceled = true;
            suppressClick.current = true;
            return;
          }
          active.dragged = true;
          suppressClick.current = true;
          setOpen(false);
          setEditing(false);
          const range = travel();
          const next = {
            x: range.x ? clamp((active.origin.x + dx - EDGE) / range.x, 0, 1) : 0,
            y: range.y ? clamp((active.origin.y + dy - EDGE) / range.y, 0, 1) : 0,
          };
          latestPosition.current = next;
          setPosition(next);
        }}
        onPointerUp={(event) => {
          const active = gesture.current;
          if (!active || active.pointerId !== event.pointerId) return;
          if (active.dragged && latestPosition.current) {
            const next = latestPosition.current;
            try {
              localStorage.setItem(POSITION_KEY, JSON.stringify(next));
            } catch {
              // Moving still works if local storage is disabled.
            }
            updateEmbeddedPosition({
              ...positionPixels(next),
              width: BUTTON_SIZE,
              height: BUTTON_SIZE,
            });
          } else if (active.held && !active.canceled) {
            suppressClick.current = true;
            showOptions();
          }
          cancelHold();
        }}
        onPointerCancel={() => {
          if (gesture.current?.dragged) setPosition(loadPosition());
          latestPosition.current = loadPosition();
          suppressClick.current = true;
          cancelHold();
        }}
        onLostPointerCapture={() => {
          // A normal pointer-up already cleared the gesture.
          if (gesture.current) {
            if (gesture.current.dragged) setPosition(loadPosition());
            latestPosition.current = loadPosition();
            suppressClick.current = true;
            cancelHold();
          }
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (gesture.current) return;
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
        title={_('Tap to open ChatGPT. Hold and drag to move, or hold and release for options.')}
        aria-expanded={open}
        disabled={busy || !loaded}
        aria-controls={open ? menuId : undefined}
        className='btn btn-contrast btn-circle h-14 w-14 touch-none select-none shadow-lg'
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
