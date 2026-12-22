'use client';

import { useEffect, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Mic, Send, Settings2, Square, X } from 'lucide-react';
import { addPluginListener, invoke, type PluginListener } from '@tauri-apps/api/core';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';
import type { AIMessage } from '@/services/ai/types';
import {
  DEFAULT_GEMINI_PREFS,
  GEMINI_LIVE_KEY,
  GEMINI_LIVE_PREFS,
  GEMINI_LIVE_VOICES,
  GeminiLiveClient,
  normalizeGeminiPreferences,
  type GeminiPreferences,
  type GeminiTurn,
  type ReadingContext,
} from '@/services/companion/geminiLive';
import {
  createGeminiMessage,
  readGeminiHistory,
  saveGeminiMessage,
  syncGeminiHistory,
} from '@/services/companion/geminiHistory';

export type GeminiMode = 'voice' | 'text' | 'settings';
type Phase = 'loading' | 'setup' | 'idle' | 'connecting' | 'live' | 'error';
type Session = {
  id: string;
  voice: boolean;
  client?: GeminiLiveClient;
  listener?: PluginListener;
  playback: Promise<void>;
  generation: number;
};
type AudioEvent = { sessionId: string; type: 'pcm' | 'error' | 'stopped'; data?: string };
type Props = {
  bookHash: string;
  bookTitle: string;
  mode: GeminiMode;
  getContext: () => ReadingContext;
  onClose: () => void;
};

const audio = (sessionId: string, action: 'start' | 'stop' | 'play' | 'flush', data?: string) =>
  invoke<{ success: boolean }>('plugin:native-bridge|companion_live_audio', {
    payload: { sessionId, action, ...(data ? { data } : {}) },
  });

export default function GeminiCompanionPanel({
  bookHash,
  bookTitle,
  mode,
  getContext,
  onClose,
}: Props) {
  const _ = useTranslation();
  const { appService } = useEnv();
  const [phase, setPhase] = useState<Phase>('loading');
  const [expanded, setExpanded] = useState(mode !== 'voice');
  const [configured, setConfigured] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [prefs, setPrefs] = useState<GeminiPreferences>(DEFAULT_GEMINI_PREFS);
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [liveDraft, setLiveDraft] = useState({ user: '', assistant: '' });
  const [error, setError] = useState('');
  const [syncStatus, setSyncStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const mounted = useRef(false);
  const key = useRef('');
  const preferences = useRef(DEFAULT_GEMINI_PREFS);
  const history = useRef<AIMessage[]>([]);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const session = useRef<Session | null>(null);
  const context = useRef(getContext);
  const transcriptEnd = useRef<HTMLDivElement>(null);
  context.current = getContext;

  const updateHistory = (loaded: AIMessage[]) => {
    history.current = loaded.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    if (mounted.current) setMessages([...history.current]);
  };

  const persist = (turn: GeminiTurn) => {
    const m = createGeminiMessage(bookHash, turn);
    updateHistory([...history.current, m]);
    writes.current = writes.current
      .then(() => saveGeminiMessage(m))
      .catch(() => {
        if (mounted.current) setError(_('Could not save the Gemini discussion on this device.'));
      });
  };

  const syncHistory = async (reload = true) => {
    if (!preferences.current.sync || !appService) return;
    await writes.current;
    try {
      const configuredDestination = await syncGeminiHistory(appService, bookHash);
      if (reload && mounted.current) {
        updateHistory(await readGeminiHistory(bookHash));
        setSyncStatus(
          configuredDestination
            ? _('Sync attempted using your book-data providers.')
            : _('No enabled book-data sync destination. History stays on this device.'),
        );
      }
    } catch {
      if (mounted.current)
        setSyncStatus(_('Could not sync. Your local discussion is still saved.'));
    }
  };

  const isCurrent = (s: Session) => mounted.current && session.current === s;

  const release = (s: Session) => {
    s.generation++;
    if (session.current === s) session.current = null;
    if (s.listener) void s.listener.unregister().catch(() => undefined);
    if (s.voice) void audio(s.id, 'stop').catch(() => undefined);
  };

  const endSession = () => {
    const s = session.current;
    if (!s) return;
    if (s.client) s.client.close();
    else release(s);
  };

  const failAudio = (s: Session) => {
    if (!isCurrent(s)) return;
    s.client?.close();
    release(s);
    setPhase('error');
    setError(
      _(
        'Could not stream microphone or speaker audio. Check Android microphone access and try again.',
      ),
    );
  };

  const sendText = (s: Session, text: string) => {
    if (!isCurrent(s) || !s.client?.sendText(text)) return;
    persist({ role: 'user', content: text });
    setDraft('');
  };

  const startSession = async (voice: boolean, initialText?: string) => {
    if (!mounted.current || session.current || !key.current) return;
    const id =
      'gemini-' +
      Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('');
    const s: Session = { id, voice, playback: Promise.resolve(), generation: 0 };
    session.current = s;
    setPhase('connecting');
    setError('');
    try {
      if (voice) {
        const permission = await invoke<{ granted: boolean }>(
          'plugin:native-bridge|companion_request_microphone_permission',
        );
        if (!isCurrent(s)) return;
        if (!permission.granted) {
          release(s);
          setPhase('error');
          setError(_('Allow microphone access in Android settings to use Gemini Live.'));
          return;
        }
        const listener = await addPluginListener<AudioEvent>(
          'native-bridge',
          'companion-live-audio',
          (e) => {
            if (!isCurrent(s) || e.sessionId !== s.id) return;
            if (e.type === 'pcm' && e.data) s.client?.sendAudio(e.data);
            else if (e.type === 'error') failAudio(s);
            else if (e.type === 'stopped') s.client?.close();
          },
        );
        if (!isCurrent(s)) {
          await listener.unregister();
          return;
        }
        s.listener = listener;
      }
      const client = new GeminiLiveClient({
        getContext: () => context.current(),
        onConnected: () => {
          if (!isCurrent(s)) return;
          if (voice) {
            void audio(s.id, 'start')
              .then((result) => {
                if (!isCurrent(s)) {
                  void audio(s.id, 'stop').catch(() => undefined);
                  return;
                }
                if (!result.success) failAudio(s);
                else setPhase('live');
              })
              .catch(() => failAudio(s));
          } else {
            setPhase('live');
            if (initialText) sendText(s, initialText);
          }
        },
        onAudio: (data) => {
          if (!voice || !isCurrent(s)) return;
          const generation = s.generation;
          s.playback = s.playback
            .then(async () => {
              if (!isCurrent(s) || generation !== s.generation) return;
              if (!(await audio(s.id, 'play', data)).success) failAudio(s);
            })
            .catch(() => failAudio(s));
        },
        onInterrupt: () => {
          if (!voice || !isCurrent(s)) return;
          s.generation++;
          // Drain previously scheduled calls, then clear the actual native speaker queue.
          s.playback = s.playback
            .then(async () => {
              if (isCurrent(s)) await audio(s.id, 'flush');
            })
            .catch(() => failAudio(s));
        },
        onDraft: (user, assistant) => {
          if (isCurrent(s)) setLiveDraft({ user, assistant });
        },
        onTurn: (turn) => persist(turn),
        onClosed: (reason) => {
          const current = isCurrent(s);
          release(s);
          void syncHistory(false);
          if (!current) return;
          setLiveDraft({ user: '', assistant: '' });
          setPhase(reason === 'closed' ? 'idle' : 'error');
          if (reason === 'timeout')
            setError(_('Gemini did not connect. Check your key and internet connection.'));
          else if (reason === 'connection')
            setError(
              _(
                'Gemini connection failed. Check your API key, free-tier quota and internet connection.',
              ),
            );
          else if (reason === 'session-ended')
            setError(_('Gemini ended this session. Reconnect to continue your saved discussion.'));
        },
      });
      s.client = client;
      client.connect(key.current, history.current, preferences.current.voice);
    } catch {
      if (!isCurrent(s)) return;
      s.client?.close();
      release(s);
      setPhase('error');
      setError(
        _(
          'Could not connect to Gemini Live. Check your key, microphone access and internet connection.',
        ),
      );
    }
  };

  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    void (async () => {
      try {
        const [savedKey, savedPrefs] = await Promise.all([
          getSecureItem({ key: GEMINI_LIVE_KEY }),
          getSecureItem({ key: GEMINI_LIVE_PREFS }),
        ]);
        if (cancelled) return;
        if (savedKey.error || savedPrefs.error) throw new Error('Secure storage failed');
        key.current = savedKey.value ?? '';
        setConfigured(!!key.current);
        preferences.current = normalizeGeminiPreferences(savedPrefs.value);
        setPrefs(preferences.current);
        updateHistory(await readGeminiHistory(bookHash));
        if (cancelled) return;
        if (preferences.current.sync) await syncHistory();
        if (cancelled) return;
        if (!key.current || mode === 'settings') setPhase('setup');
        else if (mode === 'voice') void startSession(true);
        else setPhase('idle');
      } catch {
        if (!cancelled) {
          setPhase('error');
          setError(_('Could not load your saved Gemini settings or discussion.'));
        }
      }
    })();
    const onHidden = () => {
      if (document.visibilityState === 'hidden') endSession();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      cancelled = true;
      mounted.current = false;
      document.removeEventListener('visibilitychange', onHidden);
      endSession();
      key.current = '';
    };
    // This component is keyed by book and mode; the reading context is live via its ref.
  }, [bookHash, mode]);

  useEffect(() => {
    const panel = transcriptEnd.current?.closest('section');
    if (expanded && panel) panel.scrollTop = panel.scrollHeight;
  }, [expanded, messages, liveDraft]);

  const saveSettings = async () => {
    const nextKey = keyDraft.trim() || key.current;
    if (!nextKey || nextKey.length > 240 || /\s/.test(nextKey)) {
      setError(_('Enter your personal Gemini API key.'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      const p = await setSecureItem({
        key: GEMINI_LIVE_PREFS,
        value: JSON.stringify(prefs),
        deviceBound: true,
      });
      if (!p.success) throw new Error('Settings');
      if (keyDraft.trim()) {
        const result = await setSecureItem({
          key: GEMINI_LIVE_KEY,
          value: nextKey,
          deviceBound: true,
        });
        if (!result.success) throw new Error('Key');
      }
      if (!mounted.current) return;
      key.current = nextKey;
      preferences.current = prefs;
      setConfigured(true);
      setKeyDraft('');
      if (prefs.sync) await syncHistory();
      if (!mounted.current) return;
      if (mode === 'voice') {
        setExpanded(false);
        void startSession(true);
      } else if (mode === 'text') setPhase('idle');
      else onClose();
    } catch {
      if (mounted.current) setError(_('Could not save Gemini settings securely.'));
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const removeKey = async () => {
    setSaving(true);
    try {
      const result = await clearSecureItem({ key: GEMINI_LIVE_KEY });
      if (!result.success) throw new Error('Storage');
      if (!mounted.current) return;
      key.current = '';
      setConfigured(false);
      setKeyDraft('');
      setPhase('setup');
    } catch {
      if (mounted.current) setError(_('Could not remove the Gemini API key.'));
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const submit = () => {
    const text = draft.trim();
    if (!text || phase === 'connecting' || phase === 'loading') return;
    if (session.current) sendText(session.current, text);
    else void startSession(mode === 'voice', text);
  };

  const close = () => {
    endSession();
    onClose();
  };
  const retry = () => {
    if (!key.current) setPhase('setup');
    else if (mode === 'voice') void startSession(true);
    else setPhase('idle');
  };
  const compact =
    mode === 'voice' &&
    !expanded &&
    (phase === 'connecting' || phase === 'live' || phase === 'idle');
  const stateLabel =
    phase === 'connecting'
      ? _('Connecting…')
      : phase === 'live'
        ? _('Live voice')
        : _('Voice stopped');

  return (
    <div
      className='fixed end-5 z-[35] flex flex-col items-end gap-2'
      style={{ bottom: 'calc(5.25rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {compact ? (
        <div className='eink-bordered bg-base-100 border-base-300 flex items-center gap-2 rounded-full border p-1.5 shadow-xl'>
          <button
            type='button'
            className='btn btn-contrast btn-circle h-14 w-14'
            aria-label={_('Show Gemini discussion')}
            onClick={() => setExpanded(true)}
          >
            <AudioLines
              aria-hidden='true'
              className={phase === 'live' ? 'size-7 motion-safe:animate-pulse' : 'size-7'}
            />
          </button>
          <div className='min-w-0 max-w-28'>
            <p className='text-sm font-semibold'>{_('Gemini')}</p>
            <p className='text-base-content/70 text-xs' role='status'>
              {stateLabel}
            </p>
          </div>
          {phase === 'idle' ? (
            <button
              type='button'
              className='btn btn-ghost btn-circle min-h-11 min-w-11'
              aria-label={_('Start voice')}
              onClick={retry}
            >
              <Mic className='size-5' />
            </button>
          ) : null}
          <button
            type='button'
            className='btn btn-ghost btn-circle min-h-11 min-w-11'
            aria-label={_('End Gemini voice')}
            onClick={close}
          >
            <Square aria-hidden='true' className='size-5' />
          </button>
        </div>
      ) : (
        <section
          aria-label={_('Gemini companion')}
          className='eink-bordered bg-base-100 border-base-300 flex max-h-[65dvh] w-[min(24rem,calc(100vw-2.5rem))] flex-col overflow-y-auto rounded-2xl border p-3 shadow-xl'
        >
          <header className='flex items-center gap-2'>
            <div className='min-w-0 flex-1'>
              <h2 className='font-semibold'>
                {phase === 'setup' || mode === 'settings'
                  ? _('Gemini settings')
                  : _('Gemini discussion')}
              </h2>
              <p className='text-base-content/70 truncate text-xs'>{bookTitle}</p>
            </div>
            {mode === 'voice' && phase === 'live' && (
              <button
                type='button'
                className='btn btn-ghost btn-circle min-h-11 min-w-11'
                aria-label={_('Minimize voice')}
                onClick={() => setExpanded(false)}
              >
                <ChevronDown className='size-5' />
              </button>
            )}
            <button
              type='button'
              className='btn btn-ghost btn-circle min-h-11 min-w-11'
              aria-label={_('Close Gemini')}
              onClick={close}
            >
              <X className='size-5' />
            </button>
          </header>
          {phase === 'loading' && (
            <p className='py-3 text-sm' role='status'>
              {_('Loading discussion…')}
            </p>
          )}
          {phase === 'setup' && (
            <div className='mt-2 space-y-3'>
              <p className='text-base-content/70 text-xs'>
                {_(
                  'Use your own Gemini API key from a free-tier Google AI Studio project. The key is saved on this device. Readest cannot verify your billing tier. Audio, discussion and available current-page context are sent to Google. Avoid sensitive content.',
                )}
              </p>
              <button
                type='button'
                className='btn btn-outline min-h-11 w-full'
                onClick={() =>
                  void invoke('plugin:native-bridge|open_external_url', {
                    payload: { url: 'https://aistudio.google.com/apikey' },
                  }).catch(() => setError(_('Could not open Google AI Studio.')))
                }
              >
                {_('Get Gemini API key')}
              </button>
              <label className='block text-sm font-medium'>
                {_('Gemini API key')}
                <input
                  className='input eink-bordered mt-1 w-full'
                  type='password'
                  autoComplete='off'
                  spellCheck={false}
                  value={keyDraft}
                  placeholder={configured ? _('Saved key (leave blank to keep)') : 'AIza…'}
                  onChange={(e) => setKeyDraft(e.target.value)}
                />
              </label>
              <label className='block text-sm font-medium'>
                {_('Voice')}
                <select
                  className='select eink-bordered mt-1 w-full'
                  value={prefs.voice}
                  onChange={(e) =>
                    setPrefs({ ...prefs, voice: e.target.value as GeminiPreferences['voice'] })
                  }
                >
                  {GEMINI_LIVE_VOICES.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>
              </label>
              <label className='flex items-start gap-2 text-sm'>
                <input
                  className='checkbox mt-0.5'
                  type='checkbox'
                  checked={prefs.sync}
                  onChange={(e) => setPrefs({ ...prefs, sync: e.target.checked })}
                />
                <span>
                  {_(
                    'Sync Gemini text history using my enabled book-data sync providers. API keys and recordings are never synced.',
                  )}
                </span>
              </label>
              <div className='flex flex-wrap gap-2'>
                <button
                  type='button'
                  className='btn btn-contrast min-h-11 flex-1'
                  disabled={saving}
                  onClick={() => void saveSettings()}
                >
                  {mode === 'voice' ? _('Save and start voice') : _('Save settings')}
                </button>
                {configured && (
                  <button
                    type='button'
                    className='btn btn-ghost min-h-11'
                    disabled={saving}
                    onClick={() => void removeKey()}
                  >
                    {_('Remove key')}
                  </button>
                )}
              </div>
            </div>
          )}
          {phase !== 'loading' && phase !== 'setup' && mode !== 'settings' && (
            <>
              <div className='space-y-2 py-2 text-sm' aria-label={_('Book conversation')}>
                {messages.length === 0 && (
                  <p className='text-base-content/70'>
                    {_('Ask about your book. Your conversation will be saved here.')}
                  </p>
                )}
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={
                      m.role === 'user'
                        ? 'bg-base-200 ms-6 rounded-xl p-2 whitespace-pre-wrap [overflow-wrap:anywhere]'
                        : 'me-6 rounded-xl p-2 whitespace-pre-wrap [overflow-wrap:anywhere]'
                    }
                  >
                    {m.content}
                  </div>
                ))}
                {liveDraft.user && (
                  <p className='bg-base-200 ms-6 rounded-xl p-2 whitespace-pre-wrap'>
                    {liveDraft.user}
                  </p>
                )}
                {liveDraft.assistant && (
                  <p className='me-6 rounded-xl p-2 whitespace-pre-wrap'>{liveDraft.assistant}</p>
                )}
                <div ref={transcriptEnd} />
              </div>
              {mode === 'voice' && (
                <p className='text-base-content/70 text-xs' role='status'>
                  {stateLabel}
                </p>
              )}
              {phase === 'error' || (phase === 'idle' && mode === 'voice') ? (
                <button type='button' className='btn btn-outline min-h-11 w-full' onClick={retry}>
                  {_('Reconnect')}
                </button>
              ) : (
                <form
                  className='mt-2 flex items-center gap-2'
                  onSubmit={(e) => {
                    e.preventDefault();
                    submit();
                  }}
                >
                  <input
                    className='input eink-bordered min-w-0 flex-1'
                    aria-label={_('Ask Gemini')}
                    placeholder={_('Ask about your book')}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={phase === 'connecting'}
                  />
                  <button
                    type='submit'
                    className='btn btn-contrast btn-circle min-h-11 min-w-11'
                    disabled={!draft.trim() || phase === 'connecting'}
                    aria-label={_('Send')}
                  >
                    <Send className='size-5' />
                  </button>
                </form>
              )}
            </>
          )}
          {error && (
            <p className='text-error mt-2 text-xs' role='alert'>
              {error}
            </p>
          )}
          {syncStatus && <p className='text-base-content/70 mt-2 text-xs'>{syncStatus}</p>}
          {phase === 'error' && mode === 'settings' && (
            <button
              type='button'
              className='btn btn-ghost min-h-11'
              onClick={() => setPhase('setup')}
            >
              <Settings2 className='size-4' />
              {_('Edit Gemini settings')}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
