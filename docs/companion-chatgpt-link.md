# Linked ChatGPT companion (Android beta)

Install Readest ChatGPT Beta (`com.michelthalo.readestcompanion.chatgpt`) alongside all earlier test packages (`com.michelthalo.readestcompanion`, `com.michelthalo.readestcompanion.beta`, and `com.michelthalo.readestcompanion.preview`). Keep the older apps installed. Beta has its own private app data and starts with a fresh library. Import a test book into Beta; do not point Beta at the older app's custom data folder. The CI debug signing key is cached, and GitHub may evict it; do not uninstall an existing app to work around a future signing mismatch.

Open a book, select the floating ChatGPT companion button, then link an existing private ChatGPT conversation. In ChatGPT on the web, open the book's existing project chat and copy its address (not the Share link). Both a private `chatgpt.com/c/<conversation-id>` link and a project conversation URL are supported. A project overview, generic ChatGPT page, shared snapshot, or external host is refused.

The link is stored on the device in Android-backed secure storage under the book's file hash. It can be edited or removed without changing another book's link. No book contents, account credentials, or links are sent to a new service.

- **Chat:** asks Android to open the exact linked URL.
- **Voice chat:** asks Android to open that same URL. In the official ChatGPT app, tap Voice in that conversation; enable background conversations there and return to your reader. Screen sharing is an optional user-controlled action within ChatGPT.
- **Readest AI / Readest voice:** retain access to the existing separate AI notebook and native voice workflow.

This does not use a paid voice API. ChatGPT's own plan, app availability and limits apply. The Android URL handler may open a browser instead of the ChatGPT app. There is no supported interface here to check which conversation the official app actually rendered, activate Voice in an existing conversation, programmatically enable screen sharing, or inject book contents into the linked chat. The app never silently substitutes a generic ChatGPT conversation.

## Device validation

1. Link two different books to separate existing private project conversations.
2. Verify both Chat and Voice chat open the expected discussion using the installed ChatGPT app. If the browser takes the link, inspect Android's ChatGPT supported-link settings.
3. Start Voice in the target conversation, enable background conversations, and return to Readest to turn pages and continue discussing the book.
4. Relaunch Readest, reopen each book, and verify its link remains correct.
5. Edit and remove a link, and verify that generic, malformed, and shared URLs are rejected and no unrelated chat opens.
