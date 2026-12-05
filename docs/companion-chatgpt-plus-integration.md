# ChatGPT Plus connection plan for Readest Companion Beta

Status: **Not implemented.** The current settings screen is Readest's existing AI configuration. Ollama, AI Gateway, and OpenAI Compatible do **not** sign in to a ChatGPT Plus subscription.

## Goal
Enable an Android user to authorize eligible text AI responses with their ChatGPT plan through OpenAI's official Sign in with ChatGPT open-source flow, without an API key.

## Verified official documentation
- https://developers.openai.com/siwc/token-sharing-open-source/sign-in
- https://developers.openai.com/siwc/native-mobile
- https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
- https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
- https://github.com/openai/sign-in-with-chatgpt-devkit

The reference DevKit is built for a local desktop Node.js process and is **not** drop-in compatible with the Android Tauri webview.

## Implementation stages

1. **Check mobile eligibility and redirect model.** The open-source plan-usage guide describes dynamic registration with a loopback redirect on 127.0.0.1. The native mobile guide describes system-browser/App Link redirects with registered public clients. Verify that a local-first Android app can use the appropriate OpenAI plan-usage client and callback under the same authorization flow before coding it. Do not mix incompatible flows.
2. **Native sign-in manager.** Implement browser authorization outside the WebView, stable per-installation host identifier, cryptographically secure state/nonce/PKCE, callback validation, OAuth code exchange, OIDC ID-token verification, local credential storage backed by Android Keystore, refresh/logout and cancellation. Never expose OAuth credentials to the React UI, GitHub logs, or remote servers.
3. **Explicit permission.** Identity-only sign-in does not grant plan inference. Verify granted `chatgpt.tokens.use.direct` and `resource.invoke` scopes before showing "Using ChatGPT plan".
4. **Inference provider.** Discover available models with the OAuth token, then implement public Responses API streaming (`store:false`, `stream:true`) and completed/error event handling. Integrate with Readest's per-book context, retrieval, and chat-history storage. Do not route credentials through the old API-key provider.
5. **UI.** Expose a real "Continue with ChatGPT" button only when native sign-in works. Show signed-out/connecting/connected/permission denied/limit reached states and Manage Usage.
6. **Device validation.** Test on Android with a harmless sample PDF. Verify sign-in, user consent, first response, source grounding, session persistence, restart, sign-out, token refresh, expired credentials, and limits.

## Safety and scope
- No API keys or auth tokens in git, JavaScript localStorage, CI or hosted databases.
- Follow the upstream Readest AGPLv3 obligations and OpenAI Sign in with ChatGPT terms.
- Keep existing AI options unchanged as fallback; don't tell the user to select them to access Plus.
- Native voice conversation, transcription, hosted file search, and social features are out of scope for this first sign-in milestone.
