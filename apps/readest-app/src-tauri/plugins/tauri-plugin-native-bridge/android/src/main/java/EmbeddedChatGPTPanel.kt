package com.readest.native_bridge

import android.Manifest
import android.animation.ValueAnimator
import android.app.Activity
import android.app.AlertDialog
import android.app.AppOpsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.BitmapFactory
import android.graphics.Rect
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import android.provider.Settings
import android.text.SpannableString
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.ReplacementSpan
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.view.animation.LinearInterpolator
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.net.URI
import java.util.UUID
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Experimental browser overlay. Remote pages never load in the Tauri WebView:
 * no JS/native bridge and a dedicated persistent profile. The explicit,
 * user-initiated microphone probe uses only the web media permission API.
 */
internal class EmbeddedChatGPTPanel(
    private val activity: Activity,
    val target: URI,
    val session: String,
    private val onRequestPage: () -> Boolean,
) {
    private val root = activity.findViewById<FrameLayout>(android.R.id.content)
    private val panel = FrameLayout(activity)
    private val bar = LinearLayout(activity)
    private lateinit var web: WebView
    private lateinit var grip: ImageButton
    private lateinit var title: TextView
    private lateinit var minimize: ImageButton
    private lateinit var expand: ImageButton
    private lateinit var more: ImageButton
    private lateinit var sharePage: ImageButton
    private lateinit var panelShape: GradientDrawable
    private val dark = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES
    private val surface = if (dark) Color.rgb(33, 35, 39) else Color.rgb(250, 250, 251)
    private val ink = if (dark) Color.rgb(241, 242, 244) else Color.rgb(35, 38, 43)
    private val outline = if (dark) Color.rgb(68, 71, 76) else Color.rgb(220, 222, 226)
    // This fixed, app-private marker is excluded from Android backup. It contains
    // no credentials or audio and is scoped to audio capture on chatgpt.com only.
    private val rememberedMicrophone = File(activity.noBackupFilesDir, "embedded-chatgpt-mic-https-chatgpt-com-v1")
    private var micRequest: PermissionRequest? = null
    private var micDialog: AlertDialog? = null
    private var launcherAnchor: Rect? = null
    private var minimized = false
    private var expanded = false
    private var customWidth: Int? = null
    private var customHeight: Int? = null
    private var open = false
    private var disposed = false
    private var foreground = true
    private var microphoneGranted = false
    private var micActive = false
    private var micWatchGeneration = 0L
    private var stopMicWatch: (() -> Unit)? = null
    private var micWaveAnimator: ValueAnimator? = null
    private var micWavePhase = 0f
    private var pageCaptureGeneration = 0L
    private var pageCapturePending: Long? = null
    private var stagedPage: File? = null
    private var pageOfferPending = false
    private val attachedPages = mutableListOf<File>()
    private var pageChooser: ValueCallback<Array<Uri>>? = null
    private var pagePreview: AlertDialog? = null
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

                override fun onShowFileChooser(
                    view: WebView, callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams,
                ): Boolean {
                    // Never launch a general-purpose device file picker from
                    // an untrusted webpage. Only the expressly staged page
                    // can be selected through this browser.
                    if (view !== web) return false
                    showPageAttachment(callback, params)
                    return true
                }

                override fun onPermissionRequestCanceled(request: PermissionRequest) {
                    if (micRequest === request) {
                        micRequest = null
                        micDialog?.dismiss()
                        micDialog = null
                    }
                }
            }

            panelShape = GradientDrawable().apply {
                setColor(surface)
                cornerRadius = dp(22).toFloat()
                setStroke(dp(1), outline)
            }
            panel.background = panelShape
            panel.clipToOutline = true
            panel.clipChildren = true
            panel.elevation = dp(9).toFloat()
            panel.isClickable = true

            val webParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(320))
            webParams.topMargin = dp(48)
            panel.addView(web, webParams)

            bar.orientation = LinearLayout.HORIZONTAL
            bar.gravity = Gravity.CENTER_VERTICAL
            bar.setBackgroundColor(surface)
            grip = button(Control.RESIZE, "Drag to resize panel") {}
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
            title = TextView(activity).apply {
                text = "ChatGPT"
                textSize = 14f
                setTextColor(ink)
                typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                setOnClickListener { if (minimized) restore() }
                isClickable = false
            }
            bar.addView(title, LinearLayout.LayoutParams(0, dp(48), 1f).apply {
                gravity = Gravity.CENTER_VERTICAL
            })
            title.gravity = Gravity.CENTER_VERTICAL
            sharePage = button(Control.PAGE, "Share current book page") { requestPageCapture() }
            minimize = button(Control.MINIMIZE, "Minimize without closing") {
                if (minimized) restore() else {
                    minimized = true
                    web.clearFocus()
                    (activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager)
                        .hideSoftInputFromWindow(web.windowToken, 0)
                    sizePanel()
                    startMicIndicator()
                }
            }
            expand = button(Control.EXPAND, "Expand panel") {
                minimized = false
                expanded = !expanded
                customWidth = null
                customHeight = null
                sizePanel()
            }
            more = button(Control.MORE, "ChatGPT panel options") { showPanelOptions() }
            button(Control.CLOSE, "Close embedded ChatGPT") { close() }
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

    private enum class Control { RESIZE, PAGE, MINIMIZE, RESTORE, EXPAND, COMPACT, MORE, CLOSE }

    private fun icon(control: Control): Drawable = object : Drawable() {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = ink
            strokeWidth = 1.8f
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        override fun getIntrinsicWidth() = dp(20)
        override fun getIntrinsicHeight() = dp(20)
        override fun draw(canvas: Canvas) {
            val saved = canvas.save()
            canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
            canvas.scale(bounds.width() / 24f, bounds.height() / 24f)
            fun line(x1: Float, y1: Float, x2: Float, y2: Float) =
                canvas.drawLine(x1, y1, x2, y2, paint)
            when (control) {
                Control.RESIZE -> {
                    line(5f, 5f, 19f, 19f)
                    line(5f, 5f, 12f, 5f)
                    line(5f, 5f, 5f, 12f)
                    line(19f, 19f, 12f, 19f)
                    line(19f, 19f, 19f, 12f)
                }
                Control.PAGE -> {
                    canvas.drawRoundRect(4f, 3f, 20f, 21f, 2f, 2f, paint)
                    line(8f, 8f, 16f, 8f)
                    line(8f, 12f, 16f, 12f)
                    line(8f, 16f, 13f, 16f)
                }
                Control.MINIMIZE -> line(6f, 12f, 18f, 12f)
                Control.RESTORE -> {
                    line(6f, 15f, 12f, 9f)
                    line(12f, 9f, 18f, 15f)
                }
                Control.EXPAND -> canvas.drawRoundRect(5f, 5f, 19f, 19f, 2f, 2f, paint)
                Control.COMPACT -> {
                    canvas.drawRoundRect(4f, 4f, 20f, 20f, 2f, 2f, paint)
                    canvas.drawRoundRect(10f, 10f, 17f, 17f, 1f, 1f, paint)
                }
                Control.MORE -> {
                    paint.style = Paint.Style.FILL
                    for (x in listOf(5f, 12f, 19f)) canvas.drawCircle(x, 12f, 1.6f, paint)
                    paint.style = Paint.Style.STROKE
                }
                Control.CLOSE -> {
                    line(6f, 6f, 18f, 18f)
                    line(6f, 18f, 18f, 6f)
                }
            }
            canvas.restoreToCount(saved)
        }
        override fun setAlpha(alpha: Int) { paint.alpha = alpha; invalidateSelf() }
        override fun setColorFilter(colorFilter: ColorFilter?) { paint.colorFilter = colorFilter; invalidateSelf() }
        @Suppress("DEPRECATION")
        override fun getOpacity() = PixelFormat.TRANSLUCENT
    }

    private fun button(control: Control, description: String, click: () -> Unit): ImageButton {
        return ImageButton(activity).apply {
            setImageDrawable(icon(control))
            scaleType = ImageView.ScaleType.CENTER
            setPadding(0, 0, 0, 0)
            background = RippleDrawable(
                ColorStateList.valueOf(if (dark) 0x33FFFFFF else 0x22000000),
                null,
                GradientDrawable().apply {
                    setColor(Color.WHITE)
                    cornerRadius = dp(20).toFloat()
                },
            )
            contentDescription = description
            isFocusable = true
            setOnClickListener { click() }
            bar.addView(this, LinearLayout.LayoutParams(dp(40), dp(48)))
        }
    }

    private fun requestPageCapture() {
        if (!open || !foreground || minimized || pageCapturePending != null ||
            pageOfferPending || pageChooser != null) return
        if (!isLinkedConversationVisible()) {
            toast("Open the linked book conversation before sharing a page.")
            return
        }
        if (!onRequestPage()) toast("The reader is not ready. Reopen the ChatGPT panel and try again.")
    }

    private fun showPanelOptions() {
        if (!open || !foreground || minimized) return
        val menu = PopupMenu(activity, more)
        menu.menu.add(0, 4, 0, "Share current book page")
        menu.menu.add(0, 1, 1, "Return to linked conversation")
        menu.menu.add(0, 2, 1, "Test microphone")
        menu.menu.add(0, 3, 2, if (hasRememberedMicrophone()) "Microphone: remembered" else "Microphone: ask each time")
        menu.setOnMenuItemClickListener { item ->
            if (!open || !foreground || minimized) return@setOnMenuItemClickListener false
            when (item.itemId) {
                1 -> {
                    micProbe = null
                    web.loadUrl(target.toString())
                }
                2 -> confirmMicrophoneProbe()
                3 -> showMicrophonePreference()
                4 -> requestPageCapture()
            }
            true
        }
        menu.show()
    }

    // The reader passes a rectangle in root-view pixels. Moving the shortcut
    // only changes the minimized capsule placement, not the live WebView.
    fun setLauncherAnchor(anchor: Rect?) {
        launcherAnchor = anchor
        if (minimized) sizePanel()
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
        val width = if (minimized) dp(166).coerceAtMost(availableW) else normalWidth
        val height = if (minimized) dp(48).coerceAtMost(availableH) else normalHeight
        panelShape.cornerRadius = dp(if (minimized) 24 else 22).toFloat()
        panel.invalidateOutline()
        if (minimized) {
            val minX = dp(8) + (insets?.left ?: 0)
            val minY = dp(8) + (insets?.top ?: 0)
            val maxX = (root.width - right - width).coerceAtLeast(minX)
            val maxY = (root.height - bottom - height).coerceAtLeast(minY)
            val gap = dp(8)
            val anchor = launcherAnchor
            val x: Int
            val y: Int
            if (anchor == null) {
                x = (maxX - dp(56) - gap).coerceIn(minX, maxX)
                y = (maxY - dp(4)).coerceIn(minY, maxY)
            } else {
                val leftOf = anchor.left - gap - width
                val rightOf = anchor.right + gap
                val above = anchor.top - gap - height
                val below = anchor.bottom + gap
                if (leftOf >= minX || rightOf <= maxX) {
                    x = (if (leftOf >= minX) leftOf else rightOf).coerceIn(minX, maxX)
                    y = (anchor.centerY() - height / 2).coerceIn(minY, maxY)
                } else {
                    x = (anchor.centerX() - width / 2).coerceIn(minX, maxX)
                    y = (if (above >= minY) above else below).coerceIn(minY, maxY)
                }
            }
            panel.layoutParams = FrameLayout.LayoutParams(width, height, Gravity.TOP or Gravity.LEFT).apply {
                leftMargin = x
                topMargin = y
            }
        } else {
            panel.layoutParams = FrameLayout.LayoutParams(width, height, Gravity.BOTTOM or Gravity.RIGHT).apply {
                rightMargin = right
                bottomMargin = bottom
            }
        }
        // Preserve the full browser viewport (both width and height) when
        // minimized, so the tiny capsule doesn't reflow the live conversation.
        // It remains attached and clipped behind the toolbar.
        if (!minimized) {
            web.layoutParams = FrameLayout.LayoutParams(
                normalWidth,
                (normalHeight - dp(48)).coerceAtLeast(1)
            ).apply { topMargin = dp(48) }
        }
        web.importantForAccessibility = if (minimized)
            View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        grip.visibility = if (minimized) View.GONE else View.VISIBLE
        sharePage.visibility = if (minimized || normalWidth < dp(280)) View.GONE else View.VISIBLE
        expand.visibility = if (minimized) View.GONE else View.VISIBLE
        more.visibility = if (minimized) View.GONE else View.VISIBLE
        title.setPadding(if (minimized) dp(14) else 0, 0, 0, 0)
        title.isClickable = minimized
        title.isFocusable = minimized
        updatePanelTitle()
        minimize.setImageDrawable(icon(if (minimized) Control.RESTORE else Control.MINIMIZE))
        minimize.contentDescription = if (minimized) "Restore ChatGPT" else "Minimize without closing"
        expand.setImageDrawable(icon(if (expanded && !minimized) Control.COMPACT else Control.EXPAND))
        expand.contentDescription = if (expanded && !minimized) "Compact panel" else "Expand panel"
    }

    fun restore() {
        if (!open) return
        minimized = false
        stopMicIndicator()
        sizePanel()
    }

    fun beginPageCapture(): Long? {
        if (!open || !foreground || pageCapturePending != null || pageOfferPending || pageChooser != null ||
            micRequest != null || attachedPages.size >= 20) return null
        // A newly requested capture must never fall back to an older page.
        stagedPage?.delete()
        stagedPage = null
        val token = ++pageCaptureGeneration
        pageCapturePending = token
        // Keep the actual WebView attached and its voice session untouched,
        // but exclude every pixel of the native ChatGPT overlay from the image.
        panel.alpha = 0f
        return token
    }

    fun isPageCaptureInProgress(token: Long): Boolean =
        open && foreground && pageCapturePending == token

    fun finishPageCapture(token: Long, file: File?): Boolean {
        if (pageCapturePending != token) {
            file?.delete()
            return false
        }
        pageCapturePending = null
        if (!open || !foreground) {
            file?.delete()
            if (open) panel.alpha = 1f
            return false
        }
        panel.alpha = 1f
        if (file == null) return false
        stagedPage?.delete()
        stagedPage = file
        restore()
        offerPageToComposer(file)
        return true
    }

    /**
     * Only after an explicit reader/toolbar action: try the site's normal
     * file input, with a bounded in-memory JPEG. Do not invoke private APIs,
     * click Send, reload the conversation, or give the WebView broader
     * filesystem access. The website ultimately controls its attachment UI.
     */
    private fun offerPageToComposer(file: File) {
        fun fallback(reason: String) {
            toast("$reason Page captured, not sent. In ChatGPT, tap + and add photos or files.")
        }
        if (!isLinkedConversationVisible()) {
            fallback("Open the linked conversation first.")
            return
        }
        if (file.length() !in 1L..1_500_000L) {
            fallback("The page is too large for direct attachment.")
            return
        }
        val encoded = runCatching { Base64.encodeToString(file.readBytes(), Base64.NO_WRAP) }.getOrNull()
        if (encoded == null) {
            fallback("Could not read the captured image.")
            return
        }
        pageOfferPending = true
        // A late callback from a closed or replaced panel must not change
        // the next page's state. The staged file remains available for manual
        // attachment if the website does not show a preview.
        val complete: (String?) -> Unit = { result ->
            if (open && stagedPage === file && pageOfferPending) {
                pageOfferPending = false
                if (foreground) {
                    when (result) {
                        "\"offered\"", "\"paste-offered\"" -> toast("Page offered to ChatGPT. Check for its attachment preview. Not sent.")
                        "\"wrong-chat\"" -> fallback("The linked chat changed.")
                        "\"busy-input\"" -> fallback("ChatGPT already has a file selected.")
                        "\"no-input\"" -> fallback("ChatGPT did not expose an attachment input.")
                        else -> fallback("Direct attachment was not confirmed.")
                    }
                }
            }
        }
        try {
            web.evaluateJavascript(ChatGPTPageAttachmentScript.build(target, encoded)) { result -> complete(result) }
            web.postDelayed({ complete(null) }, 3500L)
        } catch (_: Exception) {
            complete(null)
        }
    }

    private fun isLinkedConversationVisible(): Boolean {
        if (!open || !foreground || minimized || pageCapturePending != null) return false
        return runCatching {
            val current = URI(web.url ?: "")
            val canonical = if (current.scheme == "https" && current.host == "chatgpt.com" &&
                current.rawUserInfo == null && current.port == -1) {
                ChatGPTPanelTarget.parse("https://chatgpt.com" + current.rawPath)
            } else null
            // A project conversation can be redirected to the ordinary /c/
            // route; both must still identify the same exact conversation UUID.
            canonical != null && canonical.path.trimEnd('/').substringAfterLast('/') ==
                target.path.trimEnd('/').substringAfterLast('/')
        }.getOrDefault(false)
    }

    private fun showPageAttachment(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams) {
        val file = stagedPage
        val accepted = (params.acceptTypes ?: emptyArray()).flatMap { it.split(',') }.map { it.trim().lowercase() }
        val acceptsJpeg = accepted.isEmpty() || accepted.any {
            it in setOf("", "*/*", "image/*", "image/jpeg", "image/jpg", ".jpg", ".jpeg")
        }
        if (file == null || !file.isFile || !isLinkedConversationVisible() || !acceptsJpeg ||
            pageOfferPending || params.isCaptureEnabled || params.mode !in setOf(WebChromeClient.FileChooserParams.MODE_OPEN,
                WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) || pageChooser != null) {
            callback.onReceiveValue(null)
            if (open && foreground) {
                val message = when {
                    file == null || !file.isFile -> "No page prepared. Long-press the Readest AI button and choose Share current page."
                    !isLinkedConversationVisible() -> "Open the linked book conversation before attaching its page."
                    !acceptsJpeg || params.isCaptureEnabled -> "Choose add photos or files, not camera or a different file type."
                    else -> "Close the existing attachment dialog and try again."
                }
                toast(message)
            }
            return
        }
        val preview = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply { inSampleSize = 2 })
        if (preview == null) {
            callback.onReceiveValue(null)
            toast("Could not preview the page. Capture it again.")
            return
        }
        val image = ImageView(activity).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            setImageBitmap(preview)
        }
        val content = FrameLayout(activity).apply {
            setPadding(dp(16), 0, dp(16), 0)
            addView(image, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(270)))
        }
        pageChooser = callback
        fun answer(attach: Boolean) {
            if (pageChooser !== callback) return
            pageChooser = null
            if (attach && stagedPage === file && isLinkedConversationVisible()) {
                val uri = runCatching { FileProvider.getUriForFile(activity,
                    "${activity.packageName}.chatgpt-pages", file) }.getOrNull()
                if (uri != null) {
                    stagedPage = null
                    attachedPages.add(file)
                    callback.onReceiveValue(arrayOf(uri))
                    return
                }
                toast("Could not attach this page. Try preparing it again.")
            }
            callback.onReceiveValue(null)
        }
        pagePreview = AlertDialog.Builder(activity)
            .setTitle("Attach this book page?")
            .setMessage("Check the image before giving this page to the linked ChatGPT conversation.")
            .setView(content)
            .setPositiveButton("Attach page") { _, _ -> answer(true) }
            .setNegativeButton("Cancel") { _, _ -> answer(false) }
            .setOnCancelListener { answer(false) }
            .create()
        pagePreview?.setOnDismissListener {
            answer(false)
            image.setImageDrawable(null)
            preview.recycle()
            pagePreview = null
        }
        pagePreview?.show()
    }

    private fun cancelPageChooser() {
        val pending = pageChooser
        pageChooser = null
        runCatching { pending?.onReceiveValue(null) }
        pagePreview?.dismiss()
        pagePreview = null
    }

    private fun updatePanelTitle() {
        if (!::title.isInitialized) return
        val showActive = minimized && micActive
        title.maxLines = if (showActive) 2 else 1
        if (showActive) {
            // The inline bars are decorative: only the native recording
            // activity flag controls them. They never sample microphone audio.
            val label = SpannableString("ChatGPT\n▮ Mic active")
            val statusStart = "ChatGPT\n".length
            val activeColor = if (dark) Color.rgb(118, 231, 164) else Color.rgb(20, 117, 65)
            label.setSpan(MicActivityWave(activeColor), statusStart, statusStart + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            label.setSpan(
                ForegroundColorSpan(activeColor),
                statusStart, label.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE,
            )
            label.setSpan(RelativeSizeSpan(.75f), statusStart, label.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            title.text = label
            title.contentDescription = "ChatGPT, microphone active. Restore panel."
        } else {
            title.text = "ChatGPT"
            title.contentDescription = if (minimized) "Restore ChatGPT" else null
        }
    }

    private inner class MicActivityWave(activeColor: Int) : ReplacementSpan() {
        private val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = activeColor }

        override fun getSize(
            paint: Paint, text: CharSequence, start: Int, end: Int, fm: Paint.FontMetricsInt?,
        ): Int = dp(16)

        override fun draw(
            canvas: Canvas, text: CharSequence, start: Int, end: Int,
            x: Float, top: Int, y: Int, bottom: Int, paint: Paint,
        ) {
            val base = y - dp(1).toFloat()
            val radius = dp(1).toFloat()
            for (index in 0 until 4) {
                val wave = ((sin(micWavePhase * 2.0 * PI + index * 1.45) + 1.0) / 2.0).toFloat()
                val height = dp(3) + wave * dp(8)
                val left = x + index * dp(4)
                canvas.drawRoundRect(left, base - height, left + dp(2), base, radius, radius, barPaint)
            }
        }
    }

    private fun startMicWave() {
        stopMicWave()
        // The active-op indicator is supported on API 30+, so this respects
        // the user's Android animation setting without needing an older API.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !ValueAnimator.areAnimatorsEnabled()) return
        if (!open || !foreground || !minimized || !micActive) return
        micWaveAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 900L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.RESTART
            interpolator = LinearInterpolator()
            addUpdateListener {
                micWavePhase = it.animatedValue as Float
                if (open && foreground && minimized && micActive) title.invalidate()
            }
            start()
        }
    }

    private fun stopMicWave() {
        micWaveAnimator?.cancel()
        micWaveAnimator?.removeAllUpdateListeners()
        micWaveAnimator = null
        micWavePhase = 0f
    }

    private fun setMicActive(active: Boolean) {
        if (micActive == active) return
        micActive = active
        updatePanelTitle()
        if (active) startMicWave() else stopMicWave()
    }

    private fun startMicIndicator() {
        stopMicIndicator()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !open || !foreground ||
            !minimized || !microphoneGranted) return
        val generation = micWatchGeneration
        stopMicWatch = observeOwnMicrophone { active ->
            if (generation == micWatchGeneration && open && foreground && minimized) {
                setMicActive(active)
            }
        }
    }

    private fun stopMicIndicator() {
        // Invalidate any platform callback that was queued before stopping.
        micWatchGeneration++
        stopMicWatch?.invoke()
        stopMicWatch = null
        setMicActive(false)
        stopMicWave()
    }

    /**
     * Use Android's own recording AppOp, not site UI, audio samples or the
     * permission grant. Without WATCH_APPOPS this observer is restricted to
     * our own UID; the package and operation are checked again in the callback.
     * This indicates microphone use, not a specific ChatGPT voice/session mode.
     */
    @RequiresApi(Build.VERSION_CODES.R)
    private fun observeOwnMicrophone(update: (Boolean) -> Unit): (() -> Unit)? {
        val ops = activity.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return null
        val uid = Process.myUid()
        val pkg = activity.packageName
        val op = AppOpsManager.OPSTR_RECORD_AUDIO
        fun current(): Boolean? = runCatching { ops.isOpActive(op, uid, pkg) }.getOrNull()
        val listener = AppOpsManager.OnOpActiveChangedListener { changedOp, changedUid, changedPackage, active ->
            if (changedOp == op && changedUid == uid && changedPackage == pkg) {
                update(current() ?: active)
            }
        }
        return try {
            ops.startWatchingActive(arrayOf(op), activity.mainExecutor, listener)
            // Read the current state as well, since voice may already be
            // running by the time the panel is minimized.
            update(current() ?: false)
            val stop: () -> Unit = {
                runCatching { ops.stopWatchingActive(listener) }
                Unit
            }
            stop
        } catch (_: Exception) {
            // No privileged permissions or hidden APIs. If this device won't
            // register the listener, poll only its own active-op state while
            // minimized, and cancel immediately on restore or close.
            runCatching { ops.stopWatchingActive(listener) }
            if (current() == null) return null
            val poll = object : Runnable {
                override fun run() {
                    if (!open || !foreground || !minimized) return
                    update(current() ?: false)
                    panel.postDelayed(this, 1000L)
                }
            }
            poll.run()
            val stop: () -> Unit = { panel.removeCallbacks(poll); Unit }
            stop
        }
    }

    // Keep the same login page when the user briefly opens their mail app.
    // If this WebView has ever received microphone access, destroy it instead
    // of relying on WebView.onPause() to stop media capture.
    fun onHostStopped(): Boolean {
        stopMicIndicator()
        cancelPageChooser()
        pageCapturePending?.let { finishPageCapture(it, null) }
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
        if (minimized) startMicIndicator()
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
        EmbeddedChatGPTMicrophonePolicy.isChatGPTUri(uri.toString())

    private fun hasRememberedMicrophone(): Boolean =
        EmbeddedChatGPTMicrophonePolicy.isRemembered(rememberedMicrophone)

    private fun rememberMicrophone(): Boolean =
        EmbeddedChatGPTMicrophonePolicy.remember(rememberedMicrophone)

    private fun showMicrophonePreference() {
        if (!open || !foreground || minimized) return
        val dialog = AlertDialog.Builder(activity).setTitle("ChatGPT microphone permission")
        if (hasRememberedMicrophone()) {
            dialog.setMessage("You chose to remember microphone access for chatgpt.com. It only applies when the visible embedded panel requests audio and Android allows the microphone. Forgetting this permission closes the panel to stop any active capture.")
                .setPositiveButton("Forget and close") { _, _ ->
                    val forgotten = EmbeddedChatGPTMicrophonePolicy.forget(rememberedMicrophone)
                    close()
                    toast(if (forgotten) "Microphone permission forgotten. Reopen ChatGPT to grant it again."
                        else "Could not forget the microphone permission. You can revoke Readest microphone access in Android Settings.")
                }
                .setNegativeButton("Keep", null)
        } else {
            dialog.setMessage("ChatGPT will ask for microphone access when needed. Choose Always allow on that prompt to remember your choice. You can also use the microphone test.")
                .setPositiveButton("OK", null)
        }
        dialog.show()
    }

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

    private fun microphoneDenial(request: PermissionRequest): String? =
        EmbeddedChatGPTMicrophonePolicy.denial(
            open, foreground, minimized,
            request.origin.toString(), if (open && foreground && !minimized) web.url ?: "" else "",
            request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)),
            ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED,
        )

    private fun grantMicrophone(request: PermissionRequest) {
        // Both a saved grant and a fresh consent must pass the same live checks.
        // Never grant camera, protected media or arbitrary resources.
        microphoneGranted = true
        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
    }

    private fun askForMicrophone(request: PermissionRequest) {
        if (micProbe != null) micProbePromptSeen = true
        val denial = if (micRequest != null) "Another microphone permission request is pending."
            else microphoneDenial(request)
        if (denial != null) {
            request.deny()
            if (open && foreground) toast(denial)
            return
        }
        if (hasRememberedMicrophone()) {
            grantMicrophone(request)
            return
        }
        micRequest = request
        fun finish(grant: Boolean, remember: Boolean = false) {
            if (micRequest !== request) return
            micRequest = null
            micDialog = null
            if (grant && microphoneDenial(request) == null) {
                grantMicrophone(request)
                if (remember && !rememberMicrophone()) {
                    toast("Microphone allowed for now, but the choice could not be saved.")
                }
            } else request.deny()
        }
        micDialog = AlertDialog.Builder(activity)
            .setTitle("Allow ChatGPT microphone?")
            .setMessage("Allow chatgpt.com to use your microphone for voice conversations. Always allow remembers this choice on this device. You can change it from the panel's options menu.")
            .setPositiveButton("Always allow") { _, _ -> finish(true, remember = true) }
            .setNeutralButton("Allow once") { _, _ -> finish(true) }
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
        stopMicIndicator()
        cancelPageChooser()
        pageCapturePending = null
        pageOfferPending = false
        stagedPage?.delete()
        stagedPage = null
        attachedPages.forEach { it.delete() }
        attachedPages.clear()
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
