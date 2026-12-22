# Integrated Gemini Live companion (Android beta)

The Android companion has one sparkle button. It offers Gemini Live voice, Gemini text chat, Gemini settings, and the existing linked ChatGPT web panel. The ChatGPT link remains unchanged; Gemini has a separate discussion per book hash. No new app identifier or signing key.

## Personal setup

1. Create a Gemini API key in a **free-tier** Google AI Studio project at https://aistudio.google.com/apikey. Do not enable billing if you want to limit usage to the free quota. The app cannot inspect the project's billing tier or guarantee Google will continue to offer the model for free.
2. In Readest, open a book, tap the sparkle button, and select Gemini Live voice. Enter the key directly in Readest (never paste it into this project's source or a chat). Choose one of the native Gemini voices, optionally enable transcript sync, and save.
3. Allow Android microphone access. The compact voice dock starts automatically once the service connects. Tap its waveform to view the discussion; minimize to read, and tap stop to end both the native audio and the socket.
4. Gemini text chat uses the same saved discussion and Live model, presenting its response transcript without requesting microphone access or playing the audio. The Live API still generates audio and consumes its audio quota.
5. To change voice, key or sync preference, close the session and use Gemini settings from the chooser.

The app connects directly to Google's documented Gemini Live WebSocket endpoint using the user's own securely stored key. It does not use a Readest-hosted proxy, an OpenAI key, Android speech recognition, or device speech synthesis for Gemini. Android records 16 kHz mono PCM and plays the returned 24 kHz PCM. Server interruption events clear pending playback. The native audio engine stops on session closure, book change, activity stop, and app destruction. Echo cancellation is best-effort and device-dependent. Sessions use context compression and can be restarted using the recent saved conversation if the server disconnects; indefinite uninterrupted sessions are not guaranteed.

## Reading context and history

The model receives book metadata, the current reading position and a bounded recent transcript at session startup. Its read-only context tool retrieves the latest reading position and up to 4,000 characters from the reader's visible text range when asked. Actual text may not be available for image-only PDFs or a renderer without a text range. No entire-book upload, automatic screenshot, or access to existing private ChatGPT conversation contents. Google receives API inputs and outputs, including available page context and live microphone audio. Review Google's free-tier data-use terms before using private material.

The transcript is saved locally in the existing IndexedDB message store using a separate Gemini namespace for each book. A reconnect seeds up to 100 recent messages, bounded to approximately 48,000 serialized characters. Older messages stay local and visible but are not automatically sent as context.

Enable transcript sync on each device if you want it. It uses Readest's existing enabled Book Data sync destinations and requires that the same book is present there. The files under the book's gemini-discussion folder are individually immutable text messages; the normal book-data transfer engine merges missing IDs. It never syncs the API key or microphone recordings. Sync is attempted on opening and closing a discussion; temporary network/backend limitations may delay or prevent convergence. The key must be entered separately on each device. If the book-data category and a compatible provider are not configured, history remains local. Removing the API key does not delete existing messages.

## Android device validation

- Install the new debug APK as an update without uninstalling the existing ChatGPT Beta. Confirm existing book links still open the exact conversation.
- Use a free-tier key. Test valid key, invalid key, quota exhaustion, and denied microphone permission.
- Start voice, turn pages while the dock is active, speak naturally, and interrupt the AI mid-response. Confirm no old queued audio continues after interruption, and the reader still accepts touches. Try speaker and headphones; echo behavior may differ by device.
- Close/minimize/reopen the discussion, switch books, background the app, and verify the microphone indicator disappears when the session ends. Start text chat without microphone access.
- Verify the transcript survives an app restart, and a new session recalls recent turns from the right book. Test a fixed-layout PDF and reflowable EPUB; check actual visible text availability.
- On two devices with the same synced book and enabled Book Data destinations, turn sync on in Gemini settings, close one discussion and reopen on the other. Verify message union, not overwrite. Actual Android/audio and cross-device backend behavior require device testing.

API references: https://ai.google.dev/gemini-api/docs/live, https://ai.google.dev/gemini-api/docs/pricing, https://ai.google.dev/gemini-api/docs/rate-limits.
