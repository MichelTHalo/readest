package com.readest.native_bridge;

import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;

/** Origin-specific, device-local microphone consent for the embedded browser. */
public final class EmbeddedChatGPTMicrophonePolicy {
    private EmbeddedChatGPTMicrophonePolicy() {}

    public static boolean isChatGPTUri(String value) {
        try {
            URI uri = new URI(value);
            return "https".equals(uri.getScheme())
                    && "chatgpt.com".equals(uri.getHost())
                    && uri.getRawUserInfo() == null
                    && (uri.getPort() == -1 || uri.getPort() == 443);
        } catch (URISyntaxException | NullPointerException e) {
            return false;
        }
    }

    /** The same live checks apply to freshly approved and remembered requests. */
    public static String denial(boolean open, boolean foreground, boolean minimized,
            String origin, String page, boolean audioOnly, boolean androidAllowed) {
        if (!open || !foreground || minimized) {
            return "Microphone requires an open, visible ChatGPT panel.";
        }
        if (!isChatGPTUri(origin) || !isChatGPTUri(page)) {
            return "Microphone denied: the requesting page is not chatgpt.com.";
        }
        if (!audioOnly) {
            return "Microphone denied: the page requested resources other than audio alone.";
        }
        if (!androidAllowed) {
            return "Microphone denied: allow Readest microphone access in Android Settings.";
        }
        return null;
    }

    public static boolean isRemembered(File marker) {
        try {
            return marker.isFile();
        } catch (SecurityException e) {
            return false;
        }
    }

    public static boolean remember(File marker) {
        try {
            return marker.createNewFile() || marker.isFile();
        } catch (IOException | SecurityException e) {
            return false;
        }
    }

    public static boolean forget(File marker) {
        try {
            return !marker.exists() || marker.delete();
        } catch (SecurityException e) {
            return false;
        }
    }
}
