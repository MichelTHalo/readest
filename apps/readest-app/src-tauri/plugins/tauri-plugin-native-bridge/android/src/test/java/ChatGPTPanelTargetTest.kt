package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatGPTPanelTargetTest {
    private val id = "12345678-1234-4abc-9def-123456789abc"

    @Test
    fun acceptsExactPrivateConversationWithProject() {
        for (url in listOf(
            "https://chatgpt.com/c/$id",
            "https://chatgpt.com/g/g-p-project-one/c/$id"
        )) assertEquals(url, ChatGPTPanelTarget.parse(url)?.toString())
    }

    @Test
    fun rejectsOtherOriginsAndNonConversationTargets() {
        for (url in listOf(
            "https://chatgpt.com/g/g-p-project-one/project",
            "https://chatgpt.com/share/$id",
            "https://chatgpt.com.evil.example/c/$id",
            "https://chatgpt.com@evil.example/c/$id",
            "http://chatgpt.com/c/$id",
            "https://chatgpt.com/c/$id?next=other",
            "https://chatgpt.com:8443/c/$id"
        )) assertNull(url, ChatGPTPanelTarget.parse(url))
    }
}
