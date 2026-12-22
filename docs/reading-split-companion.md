# Reading companion (Android beta)

Clean branch from the unmodified Readest main revision. The original `companion` branch is preserved.

- While reading, tap the single chat bubble to request a native Android split-screen launch of ChatGPT (default) or Gemini.
- Reader Settings > Integrations > Reading companion remembers the selected app and an optional auto-open preference. Auto-open defaults off and doesn't replace an existing adjacent app.
- Android 12L+ can enter split screen from full screen; older versions require manual split screen first. Android determines window size; drag the system divider. Galaxy pop-up view is controlled by Samsung and is not launched programmatically.
- The official companion app handles accounts, chat, live voice, and screen sharing. No AI keys, embedded pages, mic recording, or book text transfer are implemented here.
- The beta package is distinct from stock Readest and the original ChatGPT Beta, so it can be tested alongside them. Books and settings are not automatically migrated.

## Device acceptance test
1. Install the arm64 APK alongside the existing beta, then import a book.
2. Tap the bubble: verify the official ChatGPT app opens beside the book, not a browser.
3. Resize the divider, turn pages, start voice and test ChatGPT screen sharing of the reader. Verify audio and capture remain active with the reader focused.
4. Use Samsung's pop-up control if available; test resize and minimize. No guarantee that ChatGPT allows this mode.
5. Change the preferred app to Gemini, return to the reader, and tap the bubble. Test missing-app errors.
6. Enable auto-open, reopen a book, and verify only one launch. Turn it off and confirm full-screen reading remains available.
