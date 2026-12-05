'use client';

import { useEffect, useState } from 'react';
import {
  chooseChatGPTPlanModel,
  completeChatGPTPlanSignIn,
  connectChatGPTPlan,
  disconnectChatGPTPlan,
  getChatGPTPlanAccount,
  hasPendingChatGPTPlanSignIn,
  listChatGPTPlanModels,
  restartChatGPTPlanSignIn,
  type ChatGPTModel,
} from '@/services/siwc/chatgptPlan';

type ConnectionState = 'loading' | 'disconnected' | 'opening' | 'awaiting' | 'checking' | 'connected';

/**
 * Android foreground/resume aware sign-in. A native callback survives a
 * backgrounded WebView. We never mark the plan connected before verifying
 * granted OAuth scopes and fetching authorized models.
 */
export default function ChatGPTPlanSettings() {
  const [status, setStatus] = useState<ConnectionState>('loading');
  const [models, setModels] = useState<ChatGPTModel[]>([]);
  const [model, setModel] = useState('');
  const [error, setError] = useState('');
  const [email, setEmail] = useState<string | undefined>();

  const checkSession = async () => {
    const saved = await getChatGPTPlanAccount();
    if (!saved) {
      setStatus((await hasPendingChatGPTPlanSignIn()) ? 'awaiting' : 'disconnected');
      return;
    }
    setStatus('checking');
    setEmail(saved.email);
    try {
      const available = await listChatGPTPlanModels();
      if (!available.length) throw new Error('Your ChatGPT account has no models available for this connection');
      setModels(available);
      setModel(saved.selectedModel && available.some((m) => m.slug === saved.selectedModel)
        ? saved.selectedModel : available[0]!.slug);
      setStatus('connected');
      setError('');
    } catch (e) {
      setError((e as Error).message);
      setStatus('disconnected');
    }
  };

  const finishSignIn = async () => {
    try {
      const result = await completeChatGPTPlanSignIn();
      if (result.status === 'connected' || result.status === 'none') {
        await checkSession();
      } else {
        setStatus('awaiting');
      }
    } catch (e) {
      setError((e as Error).message);
      setStatus('disconnected');
    }
  };

  // After returning from the system browser, WebView listeners can have been
  // suspended or the settings component can have remounted.
  useEffect(() => {
    let active = true;
    const recover = () => {
      if (!active || document.visibilityState === 'hidden') return;
      void finishSignIn();
    };
    void recover();
    window.addEventListener('focus', recover);
    window.addEventListener('pageshow', recover);
    document.addEventListener('visibilitychange', recover);
    return () => {
      active = false;
      window.removeEventListener('focus', recover);
      window.removeEventListener('pageshow', recover);
      document.removeEventListener('visibilitychange', recover);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async () => {
    setStatus('opening');
    setError('');
    try {
      await connectChatGPTPlan();
      setStatus('awaiting');
      // Opening the browser can change focus; manual finish stays available.
    } catch (e) {
      setError((e as Error).message);
      await checkSession();
    }
  };

  const restart = async () => {
    setError('');
    try {
      await restartChatGPTPlanSignIn();
      setStatus('disconnected');
    } catch (e) { setError((e as Error).message); }
  };

  const disconnect = async () => {
    setError('');
    try {
      await disconnectChatGPTPlan();
      setModels([]);
      setEmail(undefined);
      setStatus('disconnected');
    } catch (e) { setError((e as Error).message); }
  };

  const selectModel = async (slug: string) => {
    try {
      setError('');
      await chooseChatGPTPlanModel(slug);
      setModel(slug);
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className='border-base-300 mx-4 my-3 space-y-3 rounded-xl border p-4'>
      <h3 className='text-base font-semibold'>Use your ChatGPT plan</h3>
      <p className='text-base-content/65 text-sm'>
        Sign in using your existing ChatGPT subscription, without an API key.
        This feature is an experimental Android integration.
      </p>
      {status === 'connected' ? (
        <>
          <p className='text-success text-sm'>ChatGPT plan connected{email ? ' (' + email + ')' : ''}</p>
          <label className='block text-sm' htmlFor='chatgpt-plan-model'>ChatGPT model</label>
          <select
            id='chatgpt-plan-model'
            className='select select-bordered w-full'
            value={model}
            onChange={(e) => void selectModel(e.target.value)}
          >
            {models.map((m) => (
              <option value={m.slug} key={m.slug}>{m.display_name || m.slug}</option>
            ))}
          </select>
          <button type='button' className='btn btn-ghost btn-sm' onClick={() => void disconnect()}>
            Disconnect ChatGPT
          </button>
        </>
      ) : status === 'awaiting' ? (
        <>
          <p className='text-sm'>
            Return to this app after approving the connection in your browser.
            Your sign-in can be completed here without opening the browser again.
          </p>
          <button
            type='button'
            className='btn btn-primary'
            onClick={() => void finishSignIn()}
          >
            Finish ChatGPT sign-in
          </button>
          <button type='button' className='btn btn-ghost btn-sm' onClick={() => void restart()}>
            Restart sign-in
          </button>
        </>
      ) : (
        <>
          <button
            type='button'
            data-oai-siwc-button=''
            className='btn btn-primary'
            onClick={() => void connect()}
            disabled={status === 'loading' || status === 'opening' || status === 'checking'}
          >
            {status === 'opening' ? 'Opening ChatGPT in your browser…' : 'Continue with ChatGPT'}
          </button>
          {status === 'checking' && <p className='text-sm'>Verifying plan access and models…</p>}
        </>
      )}
      {error && <p role='alert' className='text-error text-sm'>{error}</p>}
      <p className='text-base-content/50 text-xs'>
        Don't share a callback URL, authorization code, or account token in a screenshot.
        For testing, use a public sample PDF.
      </p>
    </div>
  );
}
