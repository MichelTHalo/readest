'use client';

import { useEffect, useState } from 'react';
import {
  chooseChatGPTPlanModel,
  connectChatGPTPlan,
  disconnectChatGPTPlan,
  getChatGPTPlanAccount,
  listChatGPTPlanModels,
  type ChatGPTModel,
} from '@/services/siwc/chatgptPlan';

/**
 * Native Android-only, opt-in OAuth UI. A successful sign-in alone never
 * implies plan usage: verified OAuth scopes + a successful model fetch do.
 */
export default function ChatGPTPlanSettings() {
  const [status, setStatus] = useState<'loading' | 'disconnected' | 'connecting' | 'checking' | 'connected'>('loading');
  const [email, setEmail] = useState<string | undefined>();
  const [models, setModels] = useState<ChatGPTModel[]>([]);
  const [model, setModel] = useState('');
  const [error, setError] = useState('');

  const checkSession = async () => {
    const saved = await getChatGPTPlanAccount();
    if (!saved) { setStatus('disconnected'); return; }
    setEmail(saved.email);
    setStatus('checking');
    try {
      const available = await listChatGPTPlanModels();
      if (!available.length) throw new Error('No models are available for this ChatGPT account');
      setModels(available);
      setModel(saved.selectedModel && available.some((m) => m.slug === saved.selectedModel)
        ? saved.selectedModel : available[0]!.slug);
      setStatus('connected');
    } catch (e) {
      // Do not display "Connected" for expired or unauthorized credentials.
      setError((e as Error).message);
      setStatus('disconnected');
    }
  };

  useEffect(() => {
    void checkSession().catch((e) => {
      setError((e as Error).message);
      setStatus('disconnected');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async () => {
    setStatus('connecting');
    setError('');
    try {
      await connectChatGPTPlan();
      await checkSession();
    } catch (e) {
      setError((e as Error).message);
      setStatus('disconnected');
    }
  };

  const disconnect = async () => {
    setError('');
    try {
      await disconnectChatGPTPlan();
      setEmail(undefined);
      setModels([]);
      setStatus('disconnected');
    } catch (e) { setError((e as Error).message); }
  };

  const selectModel = async (slug: string) => {
    setError('');
    try {
      await chooseChatGPTPlanModel(slug);
      setModel(slug);
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className='border-base-300 mx-4 my-3 space-y-3 rounded-xl border p-4'>
      <h3 className='text-base font-semibold'>Use your ChatGPT plan</h3>
      <p className='text-base-content/65 text-sm'>
        Connect an eligible ChatGPT Plus or Pro account. No separate API key is required.
        Your ChatGPT usage limits still apply.
      </p>
      {status === 'connected' ? (
        <>
          <p className='text-success text-sm'>Connected{email ? ` as ${email}` : ''}</p>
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
      ) : (
        <>
          <button
            type='button'
            data-oai-siwc-button=''
            className='btn btn-primary'
            onClick={() => void connect()}
            disabled={status === 'loading' || status === 'connecting' || status === 'checking'}
          >
            {status === 'connecting' ? 'Continue sign-in in your browser…' : 'Continue with ChatGPT'}
          </button>
          {status === 'checking' && <p className='text-sm'>Verifying plan permissions and models…</p>}
        </>
      )}
      {error && <p role='alert' className='text-error text-sm'>{error}</p>}
      <p className='text-base-content/50 text-xs'>
        First Android test: sign-in uses a local 127.0.0.1 callback. It may fail if Android
        closes the reader while your browser is open. Do not share confidential PDFs yet.
      </p>
    </div>
  );
}
