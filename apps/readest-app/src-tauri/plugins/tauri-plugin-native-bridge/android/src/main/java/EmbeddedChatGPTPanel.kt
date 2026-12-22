package com.readest.native_bridge

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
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
import kotlin.math.roundToInt

/**
 * Experimental browser overlay. Remote pages never load in the Tauri WebView:
 * no JS/native bridge, no script injection, and a dedicated persistent profile.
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
            button("↻", "Return to linked conversation") { web.loadUrl(target.toString()) }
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

    private fun askForMicrophone(request: PermissionRequest) {
        val origin = request.origin
        if (!open || !foreground || minimized || micRequest != null || origin.scheme != "https" ||
            origin.host != "chatgpt.com" || origin.userInfo != null ||
            (origin.port != -1 && origin.port != 443) ||
            !request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) ||
            ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
        ) {
            request.deny()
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
