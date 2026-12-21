package com.readest.native_bridge

import java.net.URI

/** Restrict the panel launch at the native boundary, independently of the web UI. */
internal object ChatGPTPanelTarget {
    private val privateChatPath = Regex(
        "^(?:/g/g-p-[a-z0-9_-]+(?:/project)?)?/c/" +
            "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/?$",
        RegexOption.IGNORE_CASE
    )

    fun parse(input: String): URI? = try {
        URI(input).takeIf {
            it.scheme == "https" && it.host == "chatgpt.com" &&
                it.port == -1 && it.rawUserInfo == null &&
                it.rawQuery == null && it.rawFragment == null &&
                privateChatPath.matches(it.rawPath.orEmpty())
        }
    } catch (_: Exception) {
        null
    }
}
