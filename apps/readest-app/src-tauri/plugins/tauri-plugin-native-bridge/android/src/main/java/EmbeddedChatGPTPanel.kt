package com.readest.native_bridge

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.net.URI
import java.util.UUID
import kotlin.math.roundToInt

/**
 * Experimental browser overlay. Remote pages never load in the Tauri WebView:
 * no JS/native bridge and a dedicated persistent profile. The explicit,
 * user-initiated microphone probe uses only the web media permission API.
 */
internal class EmbeddedChatGPTPanel(
    private val activity: Activity,
    val target: URI,
    val session: String,
) {
    private val root = activity.findViewById<FrameLayout>(android.R.id.content)
    private val panel = FrameLayout(activity)
    private val bar = LinearLayout(activity)
    private lateinit var web: WebView
    private lateinit var minimize: TextView
    private lateinit var expand: TextView
    private lateinit var micButton: TextView
    private var micRequest: PermissionRequest? = null
    private var micDialog: AlertDialog? = null
    private var minimized = false
    private var expanded = false
    private var customWidth: Int? = null
    private var customHeight: Int? = null
    private var open = false
    private var disposed = false
    private var foreground = true
    private var microphoneGranted = false
    private var micProbe: String? = null
    private var micProbePromptSeen = false
    private var micProbeDeadline = 0L
    val isOpen: Boolean get() = open

    private fun dp(value: Int): Int =
        (value * activity.resources.displayMetrics.density).roundToInt()

    private val layoutListener = View.OnLayoutChangeListener { _, l, t, r, b, ol, ot, or, ob ->
        if (r - l != or - ol || b - t != ob - ot) sizePanel()
    }

    fun show() {
        check(WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            "An isolated Android WebView profile is required"
        }
        try {
            web = WebView(activity)
            WebViewCompat.setProfile(web, "readest-chatgpt-companion")
            // OpenAI's normal authentication flow can need cross-site cookies.
            // Only the dedicated ChatGPT profile/WebView gets this policy.
            WebViewCompat.getProfile(web).cookieManager.apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(web, true)
            }
            web.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                mediaPlaybackRequiresUserGesture = true
            }
            // Leave the stock WebView user agent and security checks intact.
            web.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    request.isForMainFrame && blocked(request.url)

                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
                    blocked(Uri.parse(url))

                override fun onPageFinished(view: WebView, url: String) {
                    if (open) WebViewCompat.getProfile(view).cookieManager.flush()
                }

                override fun onReceivedError(
                    view: WebView, request: WebResourceRequest, error: WebResourceError,
                ) {
                    if (open && foreground && request.isForMainFrame)
                        toast("Embedded browser could not load ${request.url.host ?: "page"} (error ${error.errorCode}).")
                }

                override fun onReceivedHttpError(
                    view: WebView, request: WebResourceRequest, response: WebResourceResponse,
                ) {
                    if (open && foreground && request.isForMainFrame)
                        toast("Embedded browser: ${request.url.host ?: "page"} returned HTTP ${response.statusCode}.")
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    close()
                    toast("Embedded browser stopped. Reopen it or use Chrome.")
                    return true
                }
            }
            web.webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) = askForMicrophone(request)

                override fun onPermissionRequestCanceled(request: PermissionRequest) {
                    if (micRequest === request) {
                        micRequest = null
                        micDialog?.dismiss()
                        micDialog = null
                    }
                }
            }

            panel.background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.rgb(215, 215, 215))
            }
            panel.clipToOutline = true
            panel.clipChildren = true
            panel.elevation = dp(12).toFloat()
            panel.isClickable = true

            val webParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(320))
            webParams.topMargin = dp(48)
            panel.addView(web, webParams)

            bar.orientation = LinearLayout.HORIZONTAL
            bar.gravity = Gravity.CENTER_VERTICAL
            bar.setBackgroundColor(Color.rgb(246, 247, 248))
            val grip = button("↖", "Drag to resize panel") {}
            grip.setOnTouchListener(object : View.OnTouchListener {
                private var x = 0f
                private var y = 0f
                private var w = 0
                private var h = 0
                override fun onTouch(v: View, event: MotionEvent): Boolean {
                    when (event.actionMasked) {
                        MotionEvent.ACTION_DOWN -> {
                            x = event.rawX
                            y = event.rawY
                            w = panel.width
                            h = panel.height
                        }
                        MotionEvent.ACTION_MOVE -> if (!minimized) {
                            expanded = false
                            customWidth = w + (x - event.rawX).roundToInt()
                            customHeight = h + (y - event.rawY).roundToInt()
                            sizePanel()
                        }
                        MotionEvent.ACTION_UP -> v.performClick()
                        MotionEvent.ACTION_CANCEL -> Unit
                    }
                    return true
                }
            })
            val title = TextView(activity).apply {
                text = "ChatGPT"
                textSize = 13f
                setTextColor(Color.rgb(31, 33, 36))
                maxLines = 1
            }
            bar.addView(title, LinearLayout.LayoutParams(0, dp(48), 1f).apply {
                gravity = Gravity.CENTER_VERTICAL
            })
            title.gravity = Gravity.CENTER_VERTICAL
            minimize = button("−", "Minimize without closing") {
                if (minimized) restore() else {
                    minimized = true
                    web.clearFocus()
                    (activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                        .hideSoftInputFromWindow(web.windowToken, 0)
                    sizePanel()
                }
            }
            expand = button("□", "Expand panel") {
                minimized = false
                expanded = !expanded
                customWidth = null
                customHeight = null
                sizePanel()
            }
            micButton = button("Mic", "Test microphone access") { confirmMicrophoneProbe() }
            micButton.textSize = 13f
            button("↻", "Return to linked conversation") {
                micProbe = null
                web.loadUrl(target.toString())
            }
            button("×", "Close embedded ChatGPT") { close() }
            panel.addView(bar, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))

            root.addView(panel, FrameLayout.LayoutParams(dp(300), dp(300), Gravity.BOTTOM or Gravity.RIGHT))
            open = true
            root.addOnLayoutChangeListener(layoutListener)
            sizePanel()
            web.loadUrl(target.toString())
        } catch (e: Exception) {
            close()
            throw e
        }
    }

    private fun button(symbol: String, description: String, click: () -> Unit): TextView {
        return TextView(activity).apply {
            text = symbol
            textSize = 23f
            setTextColor(Color.rgb(31, 33, 36))
            gravity = Gravity.CENTER
            contentDescription = description
            isFocusable = true
            setOnClickListener { click() }
            bar.addView(this, LinearLayout.LayoutParams(dp(40), dp(48)))
        }
    }

    private fun sizePanel() {
        if (!open) return
        val insets = ViewCompat.getRootWindowInsets(root)
            ?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val right = dp(8) + (insets?.right ?: 0)
        val bottom = dp(8) + (insets?.bottom ?: 0)
        val availableW = (root.width - right - dp(8) - (insets?.left ?: 0)).coerceAtLeast(1)
        val availableH = (root.height - bottom - dp(8) - (insets?.top ?: 0)).coerceAtLeast(1)
        val normalWidth = (customWidth ?: if (expanded) availableW else (availableW * .88).roundToInt())
            .coerceIn(dp(240).coerceAtMost(availableW), availableW)
        val normalHeight = (customHeight ?: if (expanded) availableH else (availableH * .43).roundToInt())
            .coerceIn(dp(160).coerceAtMost(availableH), availableH)
        val width = if (minimized) dp(250).coerceAtMost(availableW) else normalWidth
        val height = if (minimized) dp(48).coerceAtMost(availableH) else normalHeight
        panel.layoutParams = FrameLayout.LayoutParams(width, height, Gravity.BOTTOM or Gravity.RIGHT).apply {
            rightMargin = right
            bottomMargin = bottom
        }
        // The actual WebView stays attached, loaded and measured when minimized.
        // Clipping it to the toolbar avoids a reload and leaves the book usable.
        if (!minimized) {
            web.layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                (normalHeight - dp(48)).coerceAtLeast(1)
            ).apply { topMargin = dp(48) }
        }
        web.importantForAccessibility = if (minimized)
            View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        minimize.text = if (minimized) "+" else "−"
        minimize.contentDescription = if (minimized) "Restore ChatGPT" else "Minimize without closing"
        expand.text = if (expanded && !minimized) "▣" else "□"
        expand.contentDescription = if (expanded && !minimized) "Compact panel" else "Expand panel"
        micButton.visibility = if (minimized) View.GONE else View.VISIBLE
    }

    fun restore() {
        if (!open) return
        minimized = false
        sizePanel()
    }

    // Keep the same login page when the user briefly opens their mail app.
    // If this WebView has ever received microphone access, destroy it instead
    // of relying on WebView.onPause() to stop media capture.
    fun onHostStopped(): Boolean {
        if (!open || microphoneGranted) return false
        foreground = false
        micProbe = null
        micRequest?.deny()
        micRequest = null
        micDialog?.dismiss()
        micDialog = null
        web.onPause()
        return true
    }

    fun onHostResumed() {
        if (!open || foreground) return
        foreground = true
        web.onResume()
    }

    private fun blocked(uri: Uri): Boolean {
        val allowed = uri.scheme == "https" && uri.userInfo == null && (uri.port == -1 || uri.port == 443) &&
            uri.host in setOf(
                "chatgpt.com", "www.chatgpt.com", "chat.openai.com",
                "openai.com", "www.openai.com", "auth.openai.com", "auth0.openai.com",
                "setup.auth.openai.com", "challenges.cloudflare.com",
                "accounts.google.com", "appleid.apple.com", "login.microsoftonline.com", "login.live.com"
            )
        if (!allowed) toast("Embedded browser blocked ${uri.host ?: "this address"}. Use Chrome if needed.")
        return !allowed
    }

    private fun chatGPTOrigin(uri: Uri): Boolean =
        uri.scheme == "https" && uri.host == "chatgpt.com" &&
            uri.userInfo == null && (uri.port == -1 || uri.port == 443)

    private fun confirmMicrophoneProbe() {
        if (!open || !foreground || minimized || micProbe != null || micRequest != null) return
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            AlertDialog.Builder(activity)
                .setTitle("Readest microphone permission")
                .setMessage("Allow microphone access while using Readest ChatGPT Beta in Android app permissions.")
                .setPositiveButton("Open settings") { _, _ ->
                    activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.packageName)))
                }
                .setNegativeButton("Cancel", null)
                .show()
            return
        }
        if (!chatGPTOrigin(Uri.parse(web.url ?: ""))) {
            toast("Open your ChatGPT conversation before testing the microphone.")
            return
        }
        AlertDialog.Builder(activity)
            .setTitle("Test ChatGPT microphone?")
            .setMessage("This asks the embedded browser to open the microphone briefly and immediately stop it. Readest does not record, save or send the audio. End an active voice conversation first.")
            .setPositiveButton("Test") { _, _ -> startMicrophoneProbe() }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun startMicrophoneProbe() {
        if (!open || !foreground || minimized || micProbe != null || micRequest != null ||
            !chatGPTOrigin(Uri.parse(web.url ?: ""))) return
        val key = "__readestMicProbe_" + UUID.randomUUID().toString().replace("-", "")
        micProbe = key
        micProbePromptSeen = false
        micProbeDeadline = SystemClock.elapsedRealtime() + 45000L
        // This diagnostic reads no page content or credentials. The opaque result
        // is a short status string, and the test stream is never attached to
        // a recorder, peer connection, or other destination.
        web.requestFocus()
        web.evaluateJavascript("""
            (() => {
                if (location.origin !== 'https://chatgpt.com') return 'wrongOrigin';
                if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
                    return 'unsupported';
                window['$key'] = 'pending';
                Promise.resolve().then(() =>
                    navigator.mediaDevices.getUserMedia({audio: true, video: false})
                ).then(stream => {
                    stream.getTracks().forEach(track => track.stop());
                    window['$key'] = 'ready';
                }).catch(error => {
                    const name = error && error.name;
                    window['$key'] = ['NotAllowedError', 'NotReadableError', 'NotFoundError',
                        'AbortError', 'SecurityError', 'OverconstrainedError', 'InvalidStateError']
                        .includes(name) ? name : 'otherError';
                });
                return 'started';
            })()
        """.trimIndent()) { result ->
            if (!open || micProbe != key) return@evaluateJavascript
            when (result) {
                "\"started\"" -> pollMicrophoneProbe(key)
                "\"unsupported\"" -> finishMicrophoneProbe(key, "This WebView does not expose the browser microphone API.")
                else -> finishMicrophoneProbe(key, "The microphone test could not start. Open the linked chat and retry.")
            }
        }
    }

    private fun pollMicrophoneProbe(key: String) {
        if (!open || !foreground || micProbe != key) return
        if (SystemClock.elapsedRealtime() >= micProbeDeadline) {
            val pending = micRequest
            micRequest = null
            micDialog?.dismiss()
            micDialog = null
            pending?.deny()
            finishMicrophoneProbe(key, "The browser did not complete the microphone request within 45 seconds.")
            return
        }
        web.evaluateJavascript("""
            location.origin === 'https://chatgpt.com' ? (window['$key'] || 'missing') : 'wrongOrigin'
        """.trimIndent()) { raw ->
            if (!open || !foreground || micProbe != key) return@evaluateJavascript
            when (val status = raw?.trim('"')) {
                "pending" -> web.postDelayed({ pollMicrophoneProbe(key) }, 500L)
                "ready" -> finishMicrophoneProbe(key, "The embedded WebView successfully opened the microphone. Try ChatGPT Voice again without closing the panel.")
                "NotAllowedError" -> finishMicrophoneProbe(key, "Microphone denied by the browser (NotAllowedError).")
                "NotReadableError" -> finishMicrophoneProbe(key, "The browser could not start the audio device (NotReadableError).")
                "NotFoundError" -> finishMicrophoneProbe(key, "The browser did not find an available microphone (NotFoundError).")
                "AbortError", "SecurityError", "OverconstrainedError", "InvalidStateError", "otherError" ->
                    finishMicrophoneProbe(key, "The microphone test failed ($status).")
                else -> finishMicrophoneProbe(key, "The microphone test page changed or could not be read.")
            }
        }
    }

    private fun finishMicrophoneProbe(key: String, message: String) {
        if (micProbe != key) return
        micProbe = null
        if (!open || !foreground) return
        val prompt = if (micProbePromptSeen) "A site permission request was received." else "No site permission request was received during the test."
        AlertDialog.Builder(activity)
            .setTitle("Microphone test")
            .setMessage("$message\n\n$prompt")
            .setPositiveButton("OK", null)
            .show()
    }

    private fun askForMicrophone(request: PermissionRequest) {
        val origin = request.origin
        if (micProbe != null) micProbePromptSeen = true
        val denial = when {
            !open || !foreground || minimized -> "Microphone requires an open, visible ChatGPT panel."
            micRequest != null -> "Another microphone permission request is pending."
            !chatGPTOrigin(origin) -> "Microphone denied: the requesting page is not chatgpt.com."
            !request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) ->
                "Microphone denied: the page requested resources other than audio alone."
            ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ->
                "Microphone denied: allow Readest microphone access in Android Settings."
            else -> null
        }
        if (denial != null) {
            request.deny()
            if (open && foreground) toast(denial)
            return
        }
        micRequest = request
        fun finish(grant: Boolean) {
            if (micRequest !== request) return
            micRequest = null
            micDialog = null
            if (grant && open && foreground) {
                microphoneGranted = true
                request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            } else request.deny()
        }
        micDialog = AlertDialog.Builder(activity)
            .setTitle("Allow ChatGPT microphone?")
            .setMessage("Allow chatgpt.com to use your microphone in this embedded browser for voice conversations.")
            .setPositiveButton("Allow") { _, _ -> finish(true) }
            .setNegativeButton("Deny") { _, _ -> finish(false) }
            .setOnCancelListener { finish(false) }
            .create()
        micDialog?.show()
    }

    private fun toast(message: String) = Toast.makeText(activity, message, Toast.LENGTH_LONG).show()

    fun close() {
        if (disposed) return
        disposed = true
        open = false
        micProbe = null
        root.removeOnLayoutChangeListener(layoutListener)
        micRequest?.deny()
        micRequest = null
        micDialog?.dismiss()
        micDialog = null
        if (::web.isInitialized) {
            (web.parent as? ViewGroup)?.removeView(web)
            // No cookie export, account credentials, or ChatGPT page contents.
            // Keep the dedicated profile for the next explicit open.
            runCatching { WebViewCompat.getProfile(web).cookieManager.flush() }
            web.destroy()
        }
        (panel.parent as? ViewGroup)?.removeView(panel)
    }
}
