# Linked ChatGPT companion (Android beta)

Install Readest ChatGPT Beta (`com.michelthalo.readestcompanion.chatgpt`) alongside all earlier test packages (`com.michelthalo.readestcompanion`, `com.michelthalo.readestcompanion.beta`, and `com.michelthalo.readestcompanion.preview`). Keep the older apps installed. Beta has its own private app data and starts with a fresh library. Import a test book into Beta; do not point Beta at the older app's custom data folder. The CI debug signing key is cached, and GitHub may evict it; do not uninstall an existing app to work around a future signing mismatch.

## Open a book's linked chat

Open a book, then use the floating ChatGPT companion button to link an existing private conversation. Open the conversation in ChatGPT on the web and copy its address, not a shared snapshot or a project overview. Both private conversation URLs and project conversation URLs are accepted. The native panel also validates the origin and conversation path.

After linking, tap the floating chat button once to open the saved conversation in Chrome's Partial Custom Tab. The adjacent microphone button opens the same conversation in a normal Chrome Custom Tab for the compact voice experiment. The smaller settings button lets you change or remove the link and access Readest AI. The existing Readest AI and Readest voice options remain separate.

The panel requests a resizable bottom sheet on narrow screens, a side sheet on screens wider than 720dp, and interaction with the reader behind the panel. Chrome controls the actual size, layout and background interaction. Update Chrome if these features are unavailable. Other browsers are not used by this preview; it may require signing into ChatGPT in Chrome once on each device. The Chrome browser manages its own login, permissions and session. Readest does not access browser cookies, credentials, chat contents or microphone audio for this panel.

Use the live website's message box and Voice control. For compact voice, start Voice in ChatGPT, then use Chrome's minimize control (if available) to return to the reader with a floating browser element. The app cannot start Voice or minimize the tab programmatically, show ChatGPT's true orb alone, or verify that the microphone remains active. If the minimize control is absent or audio stops while minimized, use the existing resizable chat panel. Chat and voice use the existing ChatGPT conversation and plan limits. No separately billed API is called by this panel. Audio continuation while turning pages or closing the panel needs device validation; web Voice does not offer the native app's screen-sharing feature.

The per-book link is stored locally and is device-bound. Link the same conversation once on each device; ChatGPT's own account keeps the conversation history available across devices. Readest does not sync these private URLs in this preview.

## Device validation

1. Update the existing ChatGPT Beta without uninstalling or changing its package ID.
2. Open a previously linked book and confirm that a single tap opens the exact web conversation in a resizable Chrome panel, not an external native ChatGPT project page.
3. Test typing and live Voice with Chrome's mic permission. Turn book pages while the panel is visible. Test expanding, resizing, dismissal, and reopening. Tap the separate microphone button, start Voice, manually minimize the normal Custom Tab, and check if the conversation remains audible and responsive while turning pages. Restore the tab to stop Voice.
4. On a tablet, test portrait and landscape, including the requested side sheet on wide screens.
5. Link a second book to a different private conversation, swap between books, and verify correct chat history and editing.
6. Test missing/disabled Chrome, signed-out Chrome, invalid links and permission denial; no generic chat or external app should open silently.
