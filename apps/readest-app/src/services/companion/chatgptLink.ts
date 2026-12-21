// Only an existing private conversation can be linked. A project root, shared
// snapshot, or ChatGPT home page cannot preserve the user's intended thread.
const conversationId = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const privateChatPath = new RegExp(
  '^(?:/g/g-p-[a-z0-9_-]+(?:/project)?)?/c/' + conversationId + '/?$',
  'i',
);

export function normalizeChatGPTConversationLink(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'chatgpt.com' ||
      url.port ||
      url.username ||
      url.password ||
      !privateChatPath.test(url.pathname)
    ) {
      return null;
    }
    // Preserve project and conversation identifiers; drop tracking parameters.
    return url.origin + url.pathname.replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** The hash identifies the book, not the temporary reader window or its title. */
export function bookChatGPTLinkKey(bookHash: string): string {
  return 'readest-companion-chatgpt-link-v1-' + bookHash;
}
