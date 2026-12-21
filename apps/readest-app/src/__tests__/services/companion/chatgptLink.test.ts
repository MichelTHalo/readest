import { describe, expect, it } from 'vitest';
import {
  bookChatGPTLinkKey,
  normalizeChatGPTConversationLink,
} from '@/services/companion/chatgptLink';

const conversationId = '12345678-1234-4abc-9def-123456789abc';
const chat = 'https://chatgpt.com/c/' + conversationId;
const project = 'https://chatgpt.com/g/g-p-abc-my-reading-project/c/' + conversationId;

describe('private ChatGPT conversation links', () => {
  it('preserves exact private conversation and project paths', () => {
    expect(normalizeChatGPTConversationLink(chat)).toBe(chat);
    expect(normalizeChatGPTConversationLink('  ' + project + '?model=auto#foo  ')).toBe(project);
    expect(normalizeChatGPTConversationLink(chat + '/')).toBe(chat);
  });

  it.each([
    '',
    'https://chatgpt.com/',
    'https://chatgpt.com/share/' + conversationId,
    'https://chatgpt.com/g/g-p-abc/project',
    'https://chatgpt.com/c/new',
    'https://chatgpt.com.evil.test/c/' + conversationId,
    'https://chatgpt.com@evil.test/c/' + conversationId,
    'https://evil:secret@chatgpt.com/c/' + conversationId,
    'https://chatgpt.com:8080/c/' + conversationId,
    'http://chatgpt.com/c/' + conversationId,
    'javascript:alert(1)',
    chat + '/other',
  ])('refuses an unrelated or untrusted URL: %s', (url) => {
    expect(normalizeChatGPTConversationLink(url)).toBeNull();
  });

  it('uses separate saved keys for different book hashes', () => {
    expect(bookChatGPTLinkKey('book-a')).not.toBe(bookChatGPTLinkKey('book-b'));
  });
});
