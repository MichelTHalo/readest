/**
 * Experimental Sign in with ChatGPT integration for the locally installed,
 * open-source Companion app. No API key, hosted proxy or ChatGPT cookies.
 *
 * The OAuth attempt uses OpenAI's dynamic public-client loopback redirect.
 * All persisted secrets are in Readest's Android Keystore-backed native bridge,
 * NOT localStorage/IndexedDB. Tokens are temporarily present in WebView memory
 * during the exchange; we must move exchange/inference fully native before
 * exposing this to untrusted websites or publishing the app.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fetch as nativeFetch } from '@tauri-apps/plugin-http';
import { clearSecureItem, getSecureItem, setSecureItem } from '@/utils/bridge';

const REGISTRATION = 'readest-companion-chatgpt-plan-v1';
const HOST_KEY = 'readest-companion-siwc-host-v1';
const AUTH = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const JWKS = AUTH + '/.well-known/jwks.json';
const SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
};

export type ChatGPTAccount = {
  clientId: string;
  hostId: string;
  subject: string;
  email?: string;
  accessToken: string;
  refreshToken?: string;
  idToken: string;
  scopes: string[];
  expiresAt: number;
  selectedModel?: string;
};
export type ChatGPTModel = { slug: string; display_name: string; visibility?: string };

const fromBase64Url = (v: string): Uint8Array => {
  const b64 = v.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const toBase64Url = (bytes: Uint8Array): string =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

const random = (length = 32): string => {
  const b = new Uint8Array(length);
  crypto.getRandomValues(b);
  return toBase64Url(b);
};

const postForm = async (data: Record<string, string>): Promise<TokenResponse> => {
  const response = await nativeFetch(AUTH + '/api/accounts/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data).toString(),
  });
  if (!response.ok) throw new Error(`ChatGPT authorization failed (HTTP ${response.status})`);
  return (await response.json()) as TokenResponse;
};

const loadSaved = async (): Promise<ChatGPTAccount | null> => {
  const result = await getSecureItem({ key: REGISTRATION });
  if (result.error) throw new Error('Android encrypted storage is unavailable');
  if (!result.value) return null;
  try {
    const account = JSON.parse(result.value) as ChatGPTAccount;
    if (account.clientId?.startsWith('oaiapp_') && account.subject && account.hostId) return account;
  } catch {
    // Invalid local record: do not infer an authenticated session.
  }
  return null;
};

const save = async (account: ChatGPTAccount): Promise<void> => {
  const result = await setSecureItem({ key: REGISTRATION, value: JSON.stringify(account) });
  if (!result.success) throw new Error('Android could not securely store the ChatGPT session');
};

const hostId = async (): Promise<string> => {
  const record = await getSecureItem({ key: HOST_KEY });
  if (record.error) throw new Error('Android encrypted storage is unavailable');
  if (record.value?.startsWith('urn:uuid:')) return record.value;
  const id = 'urn:uuid:' + crypto.randomUUID();
  const result = await setSecureItem({ key: HOST_KEY, value: id });
  if (!result.success) throw new Error('Could not securely save the device identifier');
  return id;
};

/** Verify RSA signature using the issuer's published keys. Do not trust JWT payload alone. */
const verifyIdToken = async (
  idToken: string,
  expectedClient: string,
  nonce: string,
  existingSubject?: string,
): Promise<{ sub: string; email?: string }> => {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Invalid identity token');
  const header = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0]!)));
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new Error('Unsupported or invalid ChatGPT identity signature');
  }
  const keyResponse = await nativeFetch(JWKS);
  if (!keyResponse.ok) throw new Error('Could not obtain OpenAI identity keys');
  const jwks = (await keyResponse.json()) as {
    keys: Array<JsonWebKey & { kid?: string; use?: string }>;
  };
  const jwk = jwks.keys?.find(
    (k) => k.kid === header.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig'),
  );
  if (!jwk) throw new Error('Unknown OpenAI signing key');
  const key = await crypto.subtle.importKey(
    'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
  );
  const signedPart = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  const rawSignature = fromBase64Url(parts[2]!);
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, rawSignature as BufferSource, signedPart,
  );
  if (!verified) throw new Error('ChatGPT identity signature was invalid');
  const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1]!)));
  const now = Math.floor(Date.now() / 1000);
  const audiences: string[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (
    payload.iss !== AUTH ||
    !audiences.includes(expectedClient) ||
    payload.nonce !== nonce ||
    typeof payload.sub !== 'string' || !payload.sub ||
    !Number.isFinite(payload.exp) || payload.exp < now - 5 ||
    !Number.isFinite(payload.iat) || payload.iat > now + 30 ||
    (existingSubject && payload.sub !== existingSubject)
  ) {
    throw new Error('ChatGPT identity token did not match the sign-in attempt');
  }
  return { sub: payload.sub, email: typeof payload.email === 'string' ? payload.email : undefined };
};

const requirePlanScopes = (scope: string | undefined): string[] => {
  const scopes = (scope ?? '').split(/\s+/).filter(Boolean);
  if (!scopes.includes('chatgpt.tokens.use.direct') || !scopes.includes('resource.invoke')) {
    throw new Error('ChatGPT was signed in but permission to use your plan was not granted');
  }
  return scopes;
};

export async function connectChatGPTPlan(): Promise<ChatGPTAccount> {
  const previous = await loadSaved();
  const host = previous?.hostId ?? (await hostId());
  const state = random(), nonce = random(), verifier = random(48);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = toBase64Url(new Uint8Array(digest));

  let accept!: (url: string) => void;
  let reject!: (error: Error) => void;
  const callback = new Promise<string>((resolve, fail) => { accept = resolve; reject = fail; });
  // Install the listener BEFORE starting the server and opening the browser.
  const unlisten = await listen<string>('redirect_uri', (event) => {
    if (typeof event.payload === 'string') accept(event.payload);
  });
  let port: number | undefined;
  try {
    port = await invoke<number>('start_server');
    const redirect = `http://127.0.0.1:${port}/auth/callback`;
    const params = new URLSearchParams({
      client_id: previous?.clientId ?? 'dynamic_agent_client',
      ext_agent_host_id: host,
      response_type: 'code',
      redirect_uri: redirect,
      scope: SCOPE,
      resource: RESOURCE,
      state, nonce,
      code_challenge_method: 'S256',
      code_challenge: challenge,
    });
    if (!previous) params.set('agent_name_hint', 'Readest Companion');
    // Android system browser, not the embedded WebView.
    await invoke('plugin:native-bridge|open_external_url', {
      payload: { url: AUTH + '/api/accounts/authorize?' + params.toString() },
    });
    const callbackUrl = await Promise.race([
      callback,
      new Promise<never>((_, fail) =>
        setTimeout(() => fail(new Error('ChatGPT sign-in timed out. Try again.')), 180000),
      ),
    ]);
    const result = new URL(callbackUrl);
    if (result.protocol !== 'http:' || result.hostname !== '127.0.0.1' ||
        result.port !== String(port) || result.pathname !== '/auth/callback' ||
        result.searchParams.get('state') !== state) {
      throw new Error('ChatGPT sign-in callback did not match this request');
    }
    const error = result.searchParams.get('error');
    if (error) throw new Error('ChatGPT sign-in was cancelled or permission was denied');
    const code = result.searchParams.get('code');
    const issued = result.searchParams.get('client_id');
    if (!code) throw new Error('ChatGPT did not return an authorization code');
    if (!previous && (!issued || !issued.startsWith('oaiapp_'))) {
      throw new Error('ChatGPT did not complete app registration');
    }
    if (previous && issued && issued !== previous.clientId) {
      throw new Error('ChatGPT returned an unexpected registered client');
    }
    const clientId = previous?.clientId ?? issued!;
    const tokens = await postForm({
      grant_type: 'authorization_code', client_id: clientId,
      code, code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE,
    });
    if (!tokens.id_token || !tokens.access_token) throw new Error('Incomplete ChatGPT credentials');
    const user = await verifyIdToken(tokens.id_token, clientId, nonce, previous?.subject);
    const scopes = requirePlanScopes(tokens.scope);
    const account: ChatGPTAccount = {
      clientId, hostId: host, subject: user.sub, email: user.email,
      accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
      idToken: tokens.id_token, scopes,
      expiresAt: Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000,
      selectedModel: previous?.selectedModel,
    };
    await save(account);
    return account;
  } finally {
    unlisten();
    if (port !== undefined) {
      // The OAuth plugin accepts local requests: close its one-shot listener
      // on cancellation/error rather than leaving a port open.
      try { await invoke('plugin:oauth|cancel', { port }); } catch { /* already stopped */ }
    }
    reject(new Error('ChatGPT sign-in ended'));
  }
}

export async function disconnectChatGPTPlan(): Promise<void> {
  const result = await clearSecureItem({ key: REGISTRATION });
  if (!result.success) throw new Error('Could not clear the encrypted ChatGPT session');
}

export async function getChatGPTPlanAccount(): Promise<ChatGPTAccount | null> {
  return loadSaved();
}

async function activeAccount(): Promise<ChatGPTAccount> {
  const account = await loadSaved();
  if (!account) throw new Error('Connect your ChatGPT account in AI Settings first');
  if (!account.scopes.includes('chatgpt.tokens.use.direct')) {
    throw new Error('ChatGPT plan permission has not been granted');
  }
  if (account.expiresAt > Date.now() + 60_000) return account;
  if (!account.refreshToken) throw new Error('ChatGPT sign-in expired. Sign in again.');
  const refreshed = await postForm({
    grant_type: 'refresh_token', client_id: account.clientId,
    refresh_token: account.refreshToken, resource: RESOURCE,
  });
  if (!refreshed.access_token) throw new Error('ChatGPT session could not be refreshed');
  const updated: ChatGPTAccount = {
    ...account,
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token ?? account.refreshToken,
    expiresAt: Date.now() + Math.max(60, refreshed.expires_in ?? 3600) * 1000,
    scopes: refreshed.scope ? requirePlanScopes(refreshed.scope) : account.scopes,
  };
  await save(updated);
  return updated;
}

export async function listChatGPTPlanModels(): Promise<ChatGPTModel[]> {
  const account = await activeAccount();
  const response = await nativeFetch(RESOURCE + '/models', {
    headers: { Authorization: 'Bearer ' + account.accessToken },
  });
  if (!response.ok) throw new Error(`Could not list ChatGPT plan models (HTTP ${response.status})`);
  const data = (await response.json()) as { models?: ChatGPTModel[] };
  return (data.models ?? []).filter((model) => model.visibility === 'list' && !!model.slug);
}

export async function chooseChatGPTPlanModel(model: string): Promise<void> {
  const account = await activeAccount();
  const models = await listChatGPTPlanModels();
  if (!models.some((available) => available.slug === model)) {
    throw new Error('The model is not available on your ChatGPT plan');
  }
  await save({ ...account, selectedModel: model });
}

/** Stream only text deltas from the documented public Responses API. */
export async function* chatWithChatGPTPlan(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  instructions: string,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const account = await activeAccount();
  let model = account.selectedModel;
  if (!model) {
    const models = await listChatGPTPlanModels();
    model = models[0]?.slug;
    if (!model) throw new Error('Your account has no compatible ChatGPT models');
  }
  const response = await nativeFetch(RESOURCE + '/responses', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + account.accessToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      instructions,
      input: messages.map(({ role, content }) => ({ role, content })),
      store: false,
      stream: true,
    }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`ChatGPT plan request failed (HTTP ${response.status}). Check your plan usage or reconnect.`);
  }
  if (!response.body) throw new Error('ChatGPT did not return a response stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of event.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          const json = line.slice(6);
          if (json === '[DONE]') continue;
          let parsed: { type?: string; delta?: string; response?: { error?: { message?: string } }; message?: string };
          try { parsed = JSON.parse(json); } catch { continue; }
          if (parsed.type === 'response.output_text.delta' && parsed.delta) yield parsed.delta;
          if (parsed.type === 'response.completed') completed = true;
          if (parsed.type === 'response.incomplete') {
            throw new Error('ChatGPT ended with an incomplete response. Try again.');
          }
          if (parsed.type === 'response.failed' || parsed.type === 'error') {
            throw new Error(parsed.response?.error?.message ?? parsed.message ?? 'ChatGPT could not complete this request');
          }
        }
      }
    }
    if (!completed) throw new Error('ChatGPT response stream ended before completion');
  } finally {
    reader.releaseLock();
  }
}
