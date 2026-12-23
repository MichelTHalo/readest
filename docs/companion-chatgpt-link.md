# Linked ChatGPT companion (Android beta)

Install Readest ChatGPT Beta (`com.michelthalo.readestcompanion.chatgpt`) alongside all earlier test packages (`com.michelthalo.readestcompanion`, `com.michelthalo.readestcompanion.beta`, and `com.michelthalo.readestcompanion.preview`). Keep the older apps installed. Beta has its own private app data and starts with a fresh library. Import a test book into Beta; do not point Beta at the older app's custom data folder. The CI debug signing key is cached, and GitHub may evict it; do not uninstall an existing app to work around a future signing mismatch.

## Open a book's linked chat

Open a book, then use the floating ChatGPT companion button to link an existing private conversation. Open the conversation in ChatGPT on the web and copy its address, not a shared snapshot or a project overview. Both private conversation URLs and project conversation URLs are accepted. The native panel also validates the origin and conversation path.

Tap the single floating sparkle (AI) button to open the saved conversation directly in the embedded ChatGPT panel. A second tap restores the existing panel without reloading its conversation. If a book has no link, the shortcut opens the link editor. Long-press the button to open companion options, edit or remove the link, or choose Open ChatGPT panel (Chrome's Partial Custom Tab). The options also offer integrated Gemini Live voice and text chat, with their own separate history. See [Gemini Live companion](companion-gemini-live.md).

The panel requests a resizable bottom sheet on narrow screens, a side sheet on screens wider than 720dp, and interaction with the reader behind the panel. Chrome controls the actual size, layout and background interaction. Update Chrome if these features are unavailable. On a reported Android device the reader was visible but did not receive touch events, despite the background-interaction request. This is not confirmed fixed; test with the reader and panel on the target device. Other browsers are not used by this preview; it may require signing into ChatGPT in Chrome once on each device. The Chrome browser manages its own login, permissions and session. Readest does not access browser cookies, credentials, chat contents or microphone audio for this panel.

Use the live website's message box and Voice control; no separate launch action pretends to start voice. Chat and voice use the existing ChatGPT conversation and plan limits. No separately billed API is called by this panel. Audio continuation while turning pages or closing the panel needs device validation; web Voice does not offer the native app's screen-sharing feature.

The per-book link is stored locally and is device-bound. Link the same conversation once on each device; ChatGPT's own account keeps the conversation history available across devices. Readest does not sync these private URLs in this preview.

## Device validation

1. Update the existing ChatGPT Beta without uninstalling or changing its package ID.
2. Open a previously linked book and long-press the floating button and confirm that Open ChatGPT panel in the AI chooser opens the exact web conversation in a resizable Chrome panel, not an external native ChatGPT project page.
3. Test typing and live Voice with Chrome's mic permission. Turn book pages while the panel is visible. Test expanding, resizing, dismissal, and reopening.
4. On a tablet, test portrait and landscape, including the requested side sheet on wide screens.
5. Long-press the floating button and use Edit link in the AI chooser, link a second book to a different private conversation, swap between books, and verify correct chat history and editing.
6. Test missing/disabled Chrome, signed-out Chrome, invalid links and permission denial; no generic chat or external app should open silently.

## Experimental embedded ChatGPT

The same chooser now has **Embedded ChatGPT (experimental)**. It opens the exact saved book conversation in a separate native Android WebView over the reader, without Chrome's partial-tab size restriction. The embedded panel is now the default tap action; Chrome remains available through a long press.

- Sign into the real ChatGPT website if prompted. This uses a persistent, dedicated WebView profile and does not import Chrome or ChatGPT app cookies. Android System WebView must support separate profiles; otherwise the mode fails safely and Chrome remains available.
- If login returns to the homepage, tap the three-dot toolbar menu and choose Return to linked conversation. This reloads the original private link; confirm that you reached the intended conversation before continuing.
- Drag the upper-left resize handle to adjust width and height. The square button switches between compact and expanded, and minus collapses the panel to a rounded capsule with restore and close controls. Tap the capsule title or up-chevron to restore it without reloading the web page. On Android 11 and newer, the minimized capsule displays gently animated green equalizer bars and a Mic active status while Android reports recording activity for Readest after ChatGPT has been granted audio access. This uses the app’s own active recording operation, not audio samples, page contents, or a permission grant alone. The bars are a decorative activity animation, not a measured waveform, and respect Android’s animation settings. The status covers both voice and dictation; it cannot distinguish those modes or indicate an open voice session with the microphone stopped. Tap × to close the WebView and stop the session.
- The book remains touchable outside the panel. The panel is anchored to the bottom-right. The WebView stays attached while minimized, but continuous Voice during resizing/minimizing depends on the website and device.
- Android may request microphone permission when you open the experiment. You can decline and still attempt text chat. If ChatGPT requests the microphone, choose Always allow to remember the exact chatgpt.com audio-capture permission on this device, or Allow once to avoid saving it. The saved choice is private, excluded from Android backup, and still requires Android permission and an open, visible, foreground ChatGPT panel on the trusted origin. Camera and other WebView permissions are denied. Use the three-dot menu > Microphone: remembered > Forget and close to revoke saved permission and stop active capture.
- The panel uses normal WebView navigation and TLS checks, without a JavaScript/native bridge, imported credentials, or a spoofed browser user agent. The optional Mic test invokes only the browser microphone API after explicit user confirmation; it immediately stops all test tracks and does not read chat contents. Third-party cookies are allowed only in the isolated experimental WebView so that normal authentication can use cross-site cookies. Some identity providers or ChatGPT may decline embedded sign-in or disable Voice. Use Chrome if this happens. The app does not call the OpenAI API or copy ChatGPT page contents.
- Leaving the book or opening another companion closes the embedded WebView. Switching briefly to an email app preserves the login page if microphone access has never been granted; after microphone access, backgrounding the reader closes the WebView. The dedicated browser profile remains so the next opening can reuse the login, subject to ChatGPT's session policy.

### Test the embedded mode on your Android device

1. Open the linked book. Tap the floating AI button and allow the Android microphone permission if you want to test voice.
2. Sign in if prompted, return to the linked conversation, and check its title and previous messages. Send one text message.
3. Start Voice using the website's own voice control and choose Always allow on the separate microphone prompt. Close and reopen the panel, start Voice again and check that the saved site choice is reused.
4. While talking, turn a page outside the overlay. Resize it smaller than half the display, minimize it, continue speaking, and restore it. Confirm the same conversation remains open.
5. Close the panel and reopen it. Confirm the account and linked history persist, but that closing ends active microphone use. Swap books and confirm the linked conversation changes.
6. Test the Chrome option if embedded sign-in or Voice is blocked, and test a denied microphone permission.
7. With voice running, minimize and confirm the green Mic active status and moving bars appear. End voice, minimize again and confirm the status clears. Repeat with the website dictation recorder, restore the panel, and close it. Check that phone permissions alone do not light the indicator.
8. Open the three-dot panel menu and forget the remembered microphone permission. Confirm the panel closes, then reopen and check that Voice asks again. Test Allow once, Deny, and Android microphone permission revoked.

### Microphone diagnostic

If Voice says microphone access is unavailable even with Android permission granted, close any active voice session and open the three-dot menu in the embedded panel toolbar, choose **Test microphone**, then confirm **Test**. This should request site microphone access if needed and tell you if the WebView can start a microphone stream. If the diagnostic succeeds, retry the website Voice control without closing the panel. Share only the diagnostic result if it fails, never account credentials. The manifest includes normal Android audio-settings access needed for WebRTC routing.

## Share the visible book page (experimental)

1. Open the linked book, minimize ChatGPT if it is open, and long-press the floating AI button.
2. Choose **Share current page with ChatGPT**. Readest hides its companion button and the native ChatGPT overlay briefly, captures the visible reader area, and restores the linked ChatGPT panel. This feature requires Android 8 or newer.
3. In the linked conversation, use the website's plus button and select the option to add/upload a file. The isolated browser offers only the prepared JPEG, not arbitrary files from the device. If ChatGPT redirects to another page, use Return to linked conversation first.
4. Inspect the page preview and choose Attach page (or Cancel). Only after that choice is a content URI for this specific image provided to the website. Complete the message using ChatGPT's own controls. Keep the panel open while the upload completes.
5. If the website's live Voice view has no file button, end Voice, attach and send the page in text mode in the same linked conversation, then restart Voice.

The captured image is stored temporarily in a narrowly scoped private cache directory. It is never sent automatically, never uploaded by Readest, and never attached to a different conversation. Close the panel to clear staged and delivered files. Up to 20 images can be attached during one panel lifetime; reopen the panel for a new batch. The preview is important: if other reader controls are visible, they may appear in the image. No automatic page tracking or live screen sharing is implied by this experiment.

Device validation: test a text PDF, a scanned PDF and an EPUB; inspect the attachment preview for the current page and missing overlay; cancel once and retry; change books and verify the old page cannot attach; verify the image arrives in the correct linked chat. Confirm live audio is not restarted by preparing a page.
