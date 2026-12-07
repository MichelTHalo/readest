'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { addPluginListener, invoke, type PluginListener } from '@tauri-apps/api/core';
import { useAssistantRuntime, useThread } from '@assistant-ui/react';
import { Mic, MicOff, X, Volume2, RotateCcw, Maximize2 } from 'lucide-react';
import { NativeTTSClient } from '@/services/tts/NativeTTSClient';
import type { TTSVoice } from '@/services/tts/types';

type VoiceStage = 'ready' | 'listening' | 'thinking' | 'speaking' | 'previewing' | 'error';

// Some on-device neural engines reject long utterances. Divide the response
// into speech-sized phrases, preferably at a sentence or word boundary.
function splitSpeech(text: string, maxLength = 280): string[] {
  const segments: string[] = [];
  let remaining = text.trim();
  while (remaining.length > 0) {
    if (remaining.length <= maxLength) {
      segments.push(remaining);
      break;
    }
    const candidate = remaining.slice(0, maxLength + 1);
    const sentenceBoundary = Math.max(
      candidate.lastIndexOf('. '), candidate.lastIndexOf('! '),
      candidate.lastIndexOf('? '), candidate.lastIndexOf('؟ '),
    );
    const wordBoundary = candidate.lastIndexOf(' ');
    const cut = sentenceBoundary >= maxLength * 0.4
      ? sentenceBoundary + 1
      : wordBoundary >= maxLength * 0.4 ? wordBoundary : maxLength;
    segments.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  return segments.filter(Boolean);
}

const VOICE_LANGUAGES: Record<string, string> = { 'en-US': 'English', 'fr-FR': 'Français', 'ar-LB': 'العربية' };
type NativeSpeechEvent = {
  type: 'listening' | 'speaking-input' | 'partial' | 'processing' | 'final' | 'error' | 'stopped';
  text?: string;
};

/**
 * Voice Conversation MVP:
 * - Uses Android's on-device SpeechRecognizer (via Readest native bridge)
 * - Runs the exact same assistant-ui thread and ChatGPT-plan text provider
 * - Uses Readest's existing native TextToSpeech client
 * - Interrupt speech by pressing the mic; auto-relisten after each response
 *
 * Half-duplex, foreground-only. This is free on-device speech processing,
 * not OpenAI's separately billed Realtime voice API. The installed Android
 * recognition service may be proprietary, even though our app code is OSS.
 */
export default function NativeVoiceChat({
  onClose,
  autoStart = false,
  compact = false,
  onExpand,
}: {
  onClose: () => void;
  autoStart?: boolean;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const assistant = useAssistantRuntime();
  const running = useThread((t) => t.isRunning);
  const last = useThread((t) => t.messages.at(-1));
  const [stage, setStage] = useState<VoiceStage>('ready');
  const [transcript, setTranscript] = useState('');
  const [lastAnswer, setLastAnswer] = useState('');
  const [error, setError] = useState('');
  const [autoListen, setAutoListen] = useState(true);
  const [language, setLanguage] = useState('en-US');
  const [voices, setVoices] = useState<TTSVoice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState('');
  const [voiceRate, setVoiceRate] = useState(1);
  const [loadingVoices, setLoadingVoices] = useState(true);

  const alive = useRef(true);
  const pendingAnswer = useRef(false);
  const priorMessageId = useRef<string | null>(null);
  const latestMessageId = useRef<string | null>(last?.id ?? null);
  const speakController = useRef<AbortController | null>(null);
  const speechClient = useRef<NativeTTSClient | null>(null);
  const stageRef = useRef<VoiceStage>('ready');
  const autoRef = useRef(autoListen);
  const voiceRef = useRef(selectedVoice);
  const rateRef = useRef(voiceRate);
  const handlerRef = useRef<(event: NativeSpeechEvent) => void>(() => undefined);

  latestMessageId.current = last?.id ?? null;
  stageRef.current = stage;
  autoRef.current = autoListen;
  voiceRef.current = selectedVoice;
  rateRef.current = voiceRate;

  useEffect(() => {
    // Voice settings are local to this reader app, not the ChatGPT account.
    try {
      setSelectedVoice(localStorage.getItem('readest-companion-voice-' + language) ?? '');
    } catch { setSelectedVoice(''); }
  }, [language]);

  useEffect(() => {
    let active = true;
    const speaker = speechClient.current ?? new NativeTTSClient();
    speechClient.current = speaker;
    void (async () => {
      try {
        if (!speaker.initialized && !(await speaker.init())) {
          throw new Error('Android TTS is not available');
        }
        const available = await speaker.getAllVoices();
        if (active) setVoices(available);
      } catch {
        if (active) setVoices([]);
      } finally {
        if (active) setLoadingVoices(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const availableVoices = voices
    .filter((voice) => !voice.disabled && voice.lang.toLowerCase().startsWith(language.slice(0, 2).toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  const chooseVoice = (id: string) => {
    setSelectedVoice(id);
    try { localStorage.setItem('readest-companion-voice-' + language, id); } catch { /* optional */ }
  };

  const previewVoice = async () => {
    if (!alive.current || !['ready', 'error'].includes(stageRef.current)) return;
    const sample = language.startsWith('fr')
      ? 'Bonjour, nous pouvons discuter de ce passage ensemble.'
      : language.startsWith('ar')
        ? 'مرحباً، يمكننا مناقشة هذه الفقرة معاً.'
        : 'Hello, we can discuss this passage together.';
    setStage('previewing');
    setError('');
    const controller = new AbortController();
    speakController.current = controller;
    try {
      const speaker = speechClient.current ?? new NativeTTSClient();
      speechClient.current = speaker;
      if (!speaker.initialized && !(await speaker.init())) throw new Error('Android TTS is not available');
      speaker.setPrimaryLang(language.slice(0, 2));
      await speaker.setRate(rateRef.current);
      for await (const event of speaker.speakMark(
        { name: 'voice-preview', offset: 0, text: sample, language },
        false, controller.signal, voiceRef.current,
      )) {
        if (controller.signal.aborted || !alive.current) return;
        if (event.code === 'error') throw new Error(event.message || 'Voice preview failed');
      }
      if (!controller.signal.aborted && alive.current) setStage('ready');
    } catch (e) {
      if (alive.current && !controller.signal.aborted) {
        setStage('error');
        setError((e as Error).message || 'Voice preview failed');
      }
    }
  };

  const startListening = useCallback(async () => {
    if (!alive.current) return;
    setError('');
    try {
      const permission = await invoke<{ granted: boolean }>(
        'plugin:native-bridge|companion_request_microphone_permission',
      );
      if (!alive.current) return;
      if (!permission.granted) {
        setStage('error');
        setError('Microphone access was declined. Allow it in Android app permissions.');
        return;
      }
      setTranscript('');
      setStage('listening');
      const result = await invoke<{ success: boolean }>(
        'plugin:native-bridge|companion_start_listening',
        { payload: { language } },
      );
      if (!result.success && alive.current) {
        setStage('error');
        setError('This phone has no on-device speech recognizer for this language. Install an offline speech pack or use the keyboard microphone.');
      }
    } catch (e) {
      if (!alive.current) return;
      setStage('error');
      setError((e as Error).message || 'Could not start the microphone');
    }
  }, [language]);

  const stopSpeech = useCallback(async () => {
    speakController.current?.abort();
    speakController.current = null;
    await speechClient.current?.stop();
  }, []);

  const interrupt = useCallback(async () => {
    await stopSpeech();
    if (alive.current) await startListening();
  }, [stopSpeech, startListening]);

  const submitTranscript = useCallback((spoken: string) => {
    if (!alive.current || !spoken.trim()) return;
    const clean = spoken.trim();
    pendingAnswer.current = true;
    priorMessageId.current = latestMessageId.current;
    setTranscript(clean);
    setStage('thinking');
    try {
      // Use the SAME message composer and history adapter as typed chats.
      // No parallel conversation, backend, or separate AI key.
      assistant.thread.composer.setText(clean);
      assistant.thread.composer.send();
    } catch (e) {
      pendingAnswer.current = false;
      setStage('error');
      setError((e as Error).message || 'Could not send this message');
    }
  }, [assistant]);

  handlerRef.current = (event) => {
    if (!alive.current) return;
    if (event.type === 'partial' || event.type === 'speaking-input') {
      if (event.text) setTranscript(event.text);
    } else if (event.type === 'final') {
      submitTranscript(event.text ?? '');
    } else if (event.type === 'error') {
      setError(event.text || 'Speech recognition stopped');
      setStage('error');
    } else if (event.type === 'processing') {
      setStage('listening');
    }
  };

  useEffect(() => {
    alive.current = true;
    let subscription: PluginListener | undefined;
    void addPluginListener<NativeSpeechEvent>('native-bridge', 'companion-voice', (e) => {
      handlerRef.current(e);
    }).then((listener) => {
      if (alive.current) {
        subscription = listener;
        // Start after the event listener has registered; otherwise Android
        // may deliver the final transcript before JS is ready to receive it.
        if (autoStart) void startListening();
      } else listener.unregister();
    }).catch((e) => {
      if (alive.current) {
        setError((e as Error).message || 'Android microphone listener unavailable');
        setStage('error');
      }
    });
    return () => {
      alive.current = false;
      subscription?.unregister();
      speakController.current?.abort();
      void speechClient.current?.shutdown();
      void invoke('plugin:native-bridge|companion_stop_listening').catch(() => undefined);
    };
  }, [autoStart, startListening]);

  // Speak a completed NEW assistant answer once. Ignore older chat messages.
  useEffect(() => {
    if (!pendingAnswer.current || running || !last || stageRef.current !== 'thinking') return;
    if (last.role !== 'assistant' || last.id === priorMessageId.current) return;
    const answer = last.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join(' ').trim();
    pendingAnswer.current = false;
    if (!answer) {
      setStage('error');
      setError('No spoken answer was returned. You can try another question.');
      return;
    }
    setLastAnswer(answer);
    setStage('speaking');

    const controller = new AbortController();
    speakController.current = controller;
    void (async () => {
      try {
        const speaker = speechClient.current ?? new NativeTTSClient();
        speechClient.current = speaker;
        if (!speaker.initialized && !(await speaker.init())) {
          throw new Error('Android text-to-speech could not initialize');
        }
        // Set rate only after the native TTS engine is initialized.
        await speaker.setRate(rateRef.current);
        speaker.setPrimaryLang(language);

        const spoken = answer
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/[`*_#>]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 3200);
        const segments = splitSpeech(spoken);
        if (segments.length === 0) throw new Error('The answer had no speakable text');

        const speakSegment = async (text: string, index: number, voiceId: string) => {
          // A mark is plain text here. The native engine never receives XML.
          // An empty voiceId explicitly chooses Android's real system voice.
          for await (const event of speaker.speakMark(
            { name: 'companion-' + index, offset: 0, text, language },
            false, controller.signal, voiceId,
          )) {
            if (controller.signal.aborted || !alive.current) return;
            if (event.code === 'error') {
              throw new Error(event.message || 'Android TTS could not play this segment');
            }
          }
        };

        let selected = voiceRef.current;
        let switchedToDefault = false;
        for (let index = 0; index < segments.length; index++) {
          if (controller.signal.aborted || !alive.current) return;
          const segment = segments[index]!;
          try {
            await speakSegment(segment, index, selected);
          } catch (originalError) {
            if (controller.signal.aborted || !alive.current) return;
            // A voice can be listed but not downloaded, or an external TTS
            // engine can fail to synthesize its first request. Retry ONLY
            // this segment once with Android's default voice.
            if (!selected || switchedToDefault) throw originalError;
            selected = '';
            switchedToDefault = true;
            await speaker.stop();
            await speakSegment(segment, index, '');
          }
        }
        if (!alive.current || controller.signal.aborted) return;
        setStage('ready');
        if (autoRef.current) await startListening();
      } catch (e) {
        if (!alive.current || controller.signal.aborted) return;
        setStage('error');
        setError((e as Error).message || 'Voice playback failed');
      }
    })();
  }, [last?.id, running, startListening, language]);

  const cancel = async () => {
    pendingAnswer.current = false;
    await stopSpeech();
    await invoke('plugin:native-bridge|companion_stop_listening').catch(() => undefined);
    if (alive.current) setStage('ready');
  };

  const statusText = {
    ready: 'Tap the microphone to ask about your book',
    listening: 'Listening… speak naturally',
    thinking: 'ChatGPT is preparing an answer…',
    speaking: 'Reading the answer aloud',
    previewing: 'Previewing the selected voice',
    error: 'Voice mode needs attention',
  }[stage];

  if (compact) {
    return (
      <div className='bg-base-100 absolute inset-0 z-30 flex min-h-0 flex-col justify-between rounded-xl p-3' role='region' aria-label='Voice conversation dock'>
        <div className='flex items-center justify-between gap-2'>
          <div className='min-w-0'>
            <p className='truncate text-sm font-medium'>Voice with ChatGPT</p>
            <p className='text-base-content/65 truncate text-xs'>{statusText}</p>
          </div>
          <div className='flex items-center gap-1'>
            <button type='button' className='btn btn-ghost btn-circle btn-sm' onClick={onExpand} aria-label='Expand voice conversation'><Maximize2 className='size-4' /></button>
            <button type='button' className='btn btn-ghost btn-circle btn-sm' onClick={() => { void cancel(); onClose(); }} aria-label='Close voice conversation'><X className='size-4' /></button>
          </div>
        </div>
        {transcript && <p className='text-base-content/70 line-clamp-2 text-xs'>You: {transcript}</p>}
        {error && <p role='alert' className='text-error line-clamp-2 text-xs'>{error}</p>}
        {stage === 'error' && lastAnswer && (
          <p className='text-base-content/65 line-clamp-2 text-xs'>AI reply saved in chat: {lastAnswer}</p>
        )}
        <div className='flex justify-center gap-2'>
          {(stage === 'ready' || stage === 'error') && (
            <button type='button' className='btn btn-primary btn-sm rounded-full' onClick={() => void startListening()}><Mic className='size-4' /> Talk</button>
          )}
          {stage === 'listening' && (
            <button type='button' className='btn btn-outline btn-sm rounded-full' onClick={() => void cancel()}><MicOff className='size-4' /> Stop</button>
          )}
          {(stage === 'speaking' || stage === 'previewing') && (
            <button type='button' className='btn btn-primary btn-sm rounded-full' onClick={() => void interrupt()}><Mic className='size-4' /> Interrupt</button>
          )}
          {stage === 'thinking' && (
            <button type='button' className='btn btn-outline btn-sm rounded-full' onClick={() => { assistant.thread.cancelRun(); void cancel(); }}><RotateCcw className='size-4' /> Cancel</button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className='bg-base-100 absolute inset-0 z-30 flex min-h-0 flex-col overflow-y-auto p-3'
      role='dialog'
      aria-label='Voice conversation'
    >
      <div className='flex shrink-0 items-center justify-between gap-2'>
        <div className='min-w-0'>
          <p className='text-base-content text-sm font-semibold'>Voice conversation</p>
          <p className='text-base-content/60 text-xs'>{statusText}</p>
        </div>
        <button type='button' onClick={() => { void cancel(); onClose(); }} aria-label='Close voice conversation' className='btn btn-ghost btn-circle btn-sm'>
          <X className='size-4' />
        </button>
      </div>

      {(transcript || error || (stage === 'speaking' && lastAnswer)) && (
        <div className='bg-base-200/70 my-2 max-h-24 shrink-0 overflow-y-auto rounded-lg p-2 text-xs'>
          {transcript && <p className='text-base-content/80'>You: {transcript}</p>}
          {stage === 'speaking' && lastAnswer && <p className='text-base-content/70 mt-1'>AI: {lastAnswer}</p>}
          {error && <p role='alert' className='text-error mt-1'>{error}</p>}
        </div>
      )}

      <div className='my-auto flex shrink-0 flex-col items-center gap-2 py-2'>
        {(stage === 'ready' || stage === 'error') && (
          <button type='button' onClick={() => void startListening()} className='btn btn-primary btn-sm rounded-full'>
            <Mic className='size-4' /> Start listening
          </button>
        )}
        {stage === 'listening' && (
          <button type='button' onClick={() => void cancel()} className='btn btn-outline btn-sm rounded-full'>
            <MicOff className='size-4' /> Stop listening
          </button>
        )}
        {(stage === 'speaking' || stage === 'previewing') && (
          <button type='button' onClick={() => void interrupt()} className='btn btn-primary btn-sm rounded-full'>
            <Mic className='size-4' /> Interrupt and ask
          </button>
        )}
        {stage === 'thinking' && (
          <button type='button' onClick={() => { assistant.thread.cancelRun(); void cancel(); }} className='btn btn-outline btn-sm rounded-full'>
            <RotateCcw className='size-4' /> Cancel response
          </button>
        )}
      </div>

      <div className='flex shrink-0 flex-col gap-2 border-t border-base-content/10 pt-2'>
        <div className='grid grid-cols-2 items-center gap-2'>
          <label className='text-base-content/70 flex flex-col gap-1 text-xs'>
            Discussion language
            <select
              className='select select-bordered select-sm w-full'
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              disabled={stage === 'listening' || stage === 'thinking' || stage === 'speaking' || stage === 'previewing'}
              aria-label='Speech recognition language'
            >
              {Object.entries(VOICE_LANGUAGES).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </label>
          <label className='text-base-content/70 flex flex-col gap-1 text-xs'>
            Speaking speed
            <select className='select select-bordered select-sm w-full' value={voiceRate} onChange={(e) => setVoiceRate(Number(e.target.value))} aria-label='Speaking speed'>
              <option value={0.85}>Relaxed</option>
              <option value={1}>Normal</option>
              <option value={1.1}>Faster</option>
            </select>
          </label>
        </div>
        <label className='text-base-content/70 flex flex-col gap-1 text-xs'>
          Voice on your phone
          <div className='flex gap-2'>
            <select
              aria-label='Choose voice'
              className='select select-bordered select-sm min-w-0 flex-1'
              value={availableVoices.some((v) => v.id === selectedVoice) ? selectedVoice : ''}
              onChange={(e) => chooseVoice(e.target.value)}
            >
              <option value=''>System default</option>
              {availableVoices.map((voice) => (
                <option key={voice.id} value={voice.id}>{voice.name} ({voice.lang})</option>
              ))}
            </select>
            <button type='button' className='btn btn-outline btn-sm' disabled={stage !== 'ready' && stage !== 'error'} onClick={() => void previewVoice()} aria-label='Preview selected voice'>
              <Volume2 className='size-4' /> Preview
            </button>
          </div>
        </label>
        {availableVoices.length === 0 && (
          <p className='text-base-content/50 text-[11px]'>
            {loadingVoices ? 'Loading installed voices…' : 'No additional voices found for this language. Try Android text-to-speech settings.'}
          </p>
        )}
        <label className='text-base-content/70 flex cursor-pointer items-center gap-2 text-xs'>
          <input type='checkbox' checked={autoListen} onChange={(e) => setAutoListen(e.target.checked)} className='checkbox checkbox-xs' />
          Listen again after each answer
        </label>
      </div>
    </div>
  );
}
