package com.readest.native_bridge

import org.json.JSONObject
import java.net.URI

/** User-initiated attachment only. No network calls and no automatic sending. */
internal object ChatGPTPageAttachmentScript {
    fun build(target: URI, base64Jpeg: String): String {
        val path = target.rawPath.trimEnd('/')
        val conversation = path.substringAfterLast('/')
        return SCRIPT
            .replace("__LINKED_PATH__", JSONObject.quote(path))
            .replace("__CONVERSATION_PATH__", JSONObject.quote("/c/$conversation"))
            .replace("__PAGE_JPEG__", JSONObject.quote(base64Jpeg))
    }

    private val SCRIPT = """
        (() => {
          try {
            const path = location.pathname.replace(/\/+$/, '');
            if (location.origin !== 'https://chatgpt.com' ||
                (path !== __LINKED_PATH__ && path !== __CONVERSATION_PATH__)) return 'wrong-chat';
            // Restrict to the message composer, never a project-file picker.
            const prompt = document.querySelector('#prompt-textarea');
            let composer = prompt && prompt.closest('form, [data-testid="composer"]');
            if (!composer) {
              const forms = Array.from(document.querySelectorAll('form')).filter(form =>
                form.querySelector('textarea:not([disabled]), [contenteditable="true"]'));
              if (forms.length === 1) composer = forms[0];
            }
            if (!composer && !prompt) return 'no-input';
            const inputs = Array.from(composer ? composer.querySelectorAll('input[type="file"]') : []).filter(input => {
              if (!input.isConnected || input.disabled || input.hasAttribute('capture')) return false;
              const accepted = (input.accept || '').toLowerCase().split(',').map(value => value.trim());
              return accepted.some(value => ['', '*/*', 'image/*', 'image/jpeg', 'image/jpg', '.jpg', '.jpeg'].includes(value));
            });
            // Never guess which of multiple controls is the conversation upload.
            if (inputs.length > 1) return 'no-input';
            const input = inputs[0];
            if (input && input.files && input.files.length) return 'busy-input';
            // Some ChatGPT layouts only create the file input when + is open.
            // Offer an image paste to the identified message composer instead,
            // without reading or rewriting the device clipboard.
            const editable = prompt && prompt.matches('textarea:not([disabled]):not([readonly]), [contenteditable="true"]')
              ? prompt : null;
            if (!input && !editable) return 'no-input';
            const binary = atob(__PAGE_JPEG__);
            const bytes = Uint8Array.from(binary, value => value.charCodeAt(0));
            const files = new DataTransfer();
            files.items.add(new File([bytes], 'Readest-current-page.jpg', {type: 'image/jpeg'}));
            if (!input) {
              editable.dispatchEvent(new ClipboardEvent('paste', {
                clipboardData: files, bubbles: true, cancelable: true,
              }));
              return 'paste-offered';
            }
            input.files = files.files;
            if (input.files.length !== 1) return 'not-attached';
            // This invokes the normal browser input event; the site may ignore
            // synthetic events. Do not report that the image was uploaded/sent.
            input.dispatchEvent(new Event('change', {bubbles: true}));
            return 'offered';
          } catch (_) {
            return 'not-attached';
          }
        })()
    """.trimIndent()
}
