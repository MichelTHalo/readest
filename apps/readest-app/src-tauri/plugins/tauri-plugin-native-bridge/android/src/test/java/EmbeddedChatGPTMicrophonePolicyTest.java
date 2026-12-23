package com.readest.native_bridge;

import java.io.File;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import static org.junit.Assert.*;

public class EmbeddedChatGPTMicrophonePolicyTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();
    private static final String ORIGIN = "https://chatgpt.com";
    private static final String PAGE = ORIGIN + "/g/g-p-example/c/123";

    @Test public void deniesUntrustedOriginsAndPages() {
        for (String invalid : new String[]{
                "http://chatgpt.com", "https://chatgpt.com.evil.test",
                "https://chatgpt.com@evil.test", "https://user@chatgpt.com",
                "https://chatgpt.com:8443", "https://auth.openai.com", "file:///chatgpt.com", ""
        }) {
            assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(true, true, false, invalid, PAGE, true, true));
            assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(true, true, false, ORIGIN, invalid, true, true));
        }
        assertNull(EmbeddedChatGPTMicrophonePolicy.denial(true, true, false, ORIGIN, PAGE, true, true));
    }

    @Test public void alwaysRequiresVisiblePanelAudioOnlyAndAndroidPermission() {
        assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(false, true, false, ORIGIN, PAGE, true, true));
        assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(true, false, false, ORIGIN, PAGE, true, true));
        assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(true, true, true, ORIGIN, PAGE, true, true));
        assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(true, true, false, ORIGIN, PAGE, false, true));
        assertNotNull(EmbeddedChatGPTMicrophonePolicy.denial(true, true, false, ORIGIN, PAGE, true, false));
    }

    @Test public void remembersOnlyAfterWritingAndCanForget() throws Exception {
        File marker = new File(folder.getRoot(), "mic");
        assertFalse(EmbeddedChatGPTMicrophonePolicy.isRemembered(marker));
        assertTrue(EmbeddedChatGPTMicrophonePolicy.remember(marker));
        assertTrue(EmbeddedChatGPTMicrophonePolicy.isRemembered(new File(marker.getPath())));
        assertTrue(EmbeddedChatGPTMicrophonePolicy.remember(marker));
        assertTrue(EmbeddedChatGPTMicrophonePolicy.forget(marker));
        assertFalse(EmbeddedChatGPTMicrophonePolicy.isRemembered(marker));
        assertTrue(EmbeddedChatGPTMicrophonePolicy.forget(marker));
        File impossible = new File(new File(folder.getRoot(), "missing"), "mic");
        assertFalse(EmbeddedChatGPTMicrophonePolicy.remember(impossible));
        assertFalse(EmbeddedChatGPTMicrophonePolicy.isRemembered(impossible));
    }
}
