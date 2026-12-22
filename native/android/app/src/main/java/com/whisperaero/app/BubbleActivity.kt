package com.whisperaero.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ServiceWorkerController
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File

class BubbleActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraFilePath: String? = null
    private var pendingWebPermRequest: PermissionRequest? = null
    private var activeChatId: String = ""
    private var initialChatDelivered = false
    private var retriedFromCache = false

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return true
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun updateWebViewCacheMode() {
        val mode = if (isNetworkAvailable()) {
            WebSettings.LOAD_DEFAULT
        } else {
            WebSettings.LOAD_CACHE_ELSE_NETWORK
        }
        if (::webView.isInitialized) {
            webView.settings.cacheMode = mode
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            runCatching {
                ServiceWorkerController.getInstance().serviceWorkerWebSettings.cacheMode = mode
            }
        }
    }

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        val req = pendingWebPermRequest ?: return@registerForActivityResult
        pendingWebPermRequest = null
        if (granted) req.grant(req.resources) else req.deny()
    }

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        val capturedUri = pendingCameraUri
        pendingCameraUri = null
        val capturedFilePath = pendingCameraFilePath
        pendingCameraFilePath = null

        if (result.resultCode != RESULT_OK) {
            capturedFilePath?.let { path ->
                runCatching {
                    val f = File(path)
                    if (f.exists() && f.length() == 0L) f.delete()
                }
            }
            SessionStore.clearPendingCameraCapture(this)
            callback?.onReceiveValue(null)
            return@registerForActivityResult
        }

        if (callback == null) {
            deliverPendingCameraPhotoIfAny()
            return@registerForActivityResult
        }

        SessionStore.clearPendingCameraCapture(this)
        val data = result.data
        val list = mutableListOf<Uri>()
        val clip = data?.clipData
        if (clip != null && clip.itemCount > 0) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { list.add(it) }
            }
        } else {
            data?.data?.let { list.add(it) }
        }
        if (list.isEmpty() && capturedUri != null) {
            list.add(capturedUri)
        }
        val uris = if (list.isNotEmpty()) {
            list.toTypedArray()
        } else if (data != null) {
            WebChromeClient.FileChooserParams.parseResult(result.resultCode, data)
        } else {
            null
        }
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        val initialDark = getSharedPreferences("whisper_ui_prefs", MODE_PRIVATE).getBoolean("is_dark", false)
        val initialBg = Color.parseColor(if (initialDark) "#202B29" else "#EEF6F8")
        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(initialBg)
        }
        webView = WebView(this).apply {
            setBackgroundColor(initialBg)
        }
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars()
                    or WindowInsetsCompat.Type.displayCutout()
                    or WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(rootContainer)

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(webView, true)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = userAgentString.replace("; wv", "")
        }

        webView.addJavascriptInterface(BubbleNativeBridge(), "WhisperNative")

        activeChatId = intent.getStringExtra(NotificationHelper.EXTRA_CHAT_ID)
            ?: savedInstanceState?.getString("active_chat_id")
            ?: ""

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse? {
                return LocalWebAssetServer.intercept(this@BubbleActivity, request, isNetworkAvailable())
                    ?: super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val host = (uri.host ?: "").lowercase()
                val allowed = host == "zenosama0.github.io" ||
                    host.endsWith(".supabase.co") ||
                    host.endsWith(".google.com") ||
                    host.endsWith(".gstatic.com") ||
                    host.endsWith(".googleusercontent.com")
                if (allowed) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                } catch (_: Exception) {
                    false
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true && !retriedFromCache) {
                    retriedFromCache = true
                    view?.settings?.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
                    view?.loadUrl(
                        request.url?.toString()
                            ?: "https://zenosama0.github.io/whisper-aero/?bubble=1",
                    )
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (isNetworkAvailable()) {
                    retriedFromCache = false
                    view?.settings?.cacheMode = WebSettings.LOAD_DEFAULT
                }
                if (!initialChatDelivered && activeChatId.isNotBlank() && activeChatId != "whisper-preview") {
                    initialChatDelivered = true
                    if (!(url ?: "").contains("chat=")) {
                        openChatInWeb(activeChatId)
                    }
                }
                deliverPendingCameraPhotoIfAny()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = (request.origin?.host ?: "").lowercase()
                if (!originHost.equals("zenosama0.github.io", ignoreCase = true)) {
                    request.deny()
                    return
                }
                val needsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (needsAudio && ContextCompat.checkSelfPermission(
                        this@BubbleActivity,
                        Manifest.permission.RECORD_AUDIO,
                    ) != PackageManager.PERMISSION_GRANTED
                ) {
                    pendingWebPermRequest?.deny()
                    pendingWebPermRequest = request
                    audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                } else {
                    request.grant(request.resources)
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                pendingCameraUri = null
                pendingCameraFilePath = null
                val acceptTypes = fileChooserParams?.acceptTypes?.joinToString(",")?.lowercase().orEmpty()
                val wantsCapture = fileChooserParams?.isCaptureEnabled == true
                val wantsMedia = acceptTypes.contains("image/") || acceptTypes.contains("video/")
                val allowMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE

                val primaryIntent = if (wantsCapture) {
                    try {
                        val camDir = File(cacheDir, "camera").apply { mkdirs() }
                        val photoFile = File(camDir, "whisper-cam-${System.currentTimeMillis()}.jpg")
                        val outUri = FileProvider.getUriForFile(
                            this@BubbleActivity,
                            "${packageName}.fileprovider",
                            photoFile,
                        )
                        pendingCameraUri = outUri
                        pendingCameraFilePath = photoFile.absolutePath
                        val targetChat = activeChatId.ifBlank { SessionStore.getActiveChatId(this@BubbleActivity) }
                        SessionStore.savePendingCameraCapture(
                            this@BubbleActivity,
                            photoFile.absolutePath,
                            targetChat,
                        )
                        Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                            putExtra(MediaStore.EXTRA_OUTPUT, outUri)
                            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                    } catch (_: Exception) {
                        pendingCameraUri = null
                        pendingCameraFilePath = null
                        SessionStore.clearPendingCameraCapture(this@BubbleActivity)
                        null
                    }
                } else if (wantsMedia) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                            if (allowMultiple) {
                                putExtra(
                                    MediaStore.EXTRA_PICK_IMAGES_MAX,
                                    MediaStore.getPickImagesMaxLimit().coerceAtMost(20),
                                )
                            }
                        }
                    } else {
                        Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*"))
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                        }
                    }
                } else {
                    Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                    }
                }

                return try {
                    if (primaryIntent != null) {
                        filePickerLauncher.launch(primaryIntent)
                        true
                    } else {
                        throw IllegalStateException("No primary intent")
                    }
                } catch (_: Exception) {
                    pendingCameraUri = null
                    pendingCameraFilePath = null
                    SessionStore.clearPendingCameraCapture(this@BubbleActivity)
                    try {
                        val fallback = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
                        }
                        filePickerLauncher.launch(fallback)
                        true
                    } catch (_: Exception) {
                        filePathCallback = null
                        false
                    }
                }
            }
        }

        updateWebViewCacheMode()
        val restored = if (savedInstanceState != null) webView.restoreState(savedInstanceState) else null
        if (restored == null) {
            val url = if (activeChatId.isNotBlank() && activeChatId != "whisper-preview") {
                "https://zenosama0.github.io/whisper-aero/?bubble=1&chat=${Uri.encode(activeChatId)}"
            } else {
                "https://zenosama0.github.io/whisper-aero/?bubble=1"
            }
            webView.loadUrl(url)
        } else if (activeChatId.isNotBlank() && activeChatId != "whisper-preview") {
            openChatInWeb(activeChatId)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("active_chat_id", activeChatId)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val chatId = intent.getStringExtra(NotificationHelper.EXTRA_CHAT_ID) ?: ""
        if (chatId.isNotBlank() && chatId != "whisper-preview") {
            activeChatId = chatId
            openChatInWeb(chatId)
        }
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            updateWebViewCacheMode()
            webView.onResume()
            webView.evaluateJavascript(
                "if(typeof window.WhisperOnNativeResume==='function') window.WhisperOnNativeResume();",
                null,
            )
        }
    }

    private fun openChatInWeb(chatId: String) {
        val quoted = JSONObject.quote(chatId)
        webView.evaluateJavascript(
            "if(typeof window.WhisperOpenChat==='function') window.WhisperOpenChat($quoted);",
            null,
        )
    }

    private fun deliverPendingCameraPhotoIfAny() {
        if (!::webView.isInitialized) return
        if (SessionStore.getPendingCameraCapture(this) == null) return
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript("typeof window.WhisperReceiveCapturedPhoto === 'function'") { ready ->
                if (ready != "true") return@evaluateJavascript
                Thread {
                    val payload = SessionStore.consumePendingCameraPhotoPayload(this@BubbleActivity)
                        ?: return@Thread
                    val qB64 = JSONObject.quote(payload.base64)
                    val qName = JSONObject.quote(payload.fileName)
                    val qChat = JSONObject.quote(payload.chatId)
                    runOnUiThread {
                        if (::webView.isInitialized) {
                            webView.evaluateJavascript(
                                "if(typeof window.WhisperReceiveCapturedPhoto==='function') window.WhisperReceiveCapturedPhoto($qB64,$qName,$qChat);",
                                null,
                            )
                        }
                    }
                }.start()
            }
        }
    }

    private inner class BubbleNativeBridge {
        @JavascriptInterface
        fun isNative(): Boolean = true

        @JavascriptInterface
        fun isBubble(): Boolean = true

        @JavascriptInterface
        fun getBubbleChatId(): String = activeChatId

        @JavascriptInterface
        fun getPlatform(): String = "android"

        @JavascriptInterface
        fun getStoredSession(): String {
            return SessionStore.getSessionJson(this@BubbleActivity)
        }

        @JavascriptInterface
        fun syncSession(json: String?) {
            if (json.isNullOrBlank()) return
            SessionStore.saveFromJson(this@BubbleActivity, json)
        }

        @JavascriptInterface
        fun setActiveChatId(chatId: String?) {
            SessionStore.setActiveChatId(this@BubbleActivity, chatId?.trim().orEmpty())
        }

        @JavascriptInterface
        fun showToast(message: String?) {
            NotificationHelper.showNativeToast(this@BubbleActivity, message ?: "")
        }

        @JavascriptInterface
        fun triggerNotifyNowAlert(conversationId: String?, senderName: String?, pingId: String?, durationSec: Int) {
            val convId = conversationId?.trim().orEmpty()
            val pId = pingId?.trim().orEmpty()
            if (convId.isEmpty() || pId.isEmpty()) return
            NotificationHelper.handleIncomingNotifyNow(
                context = this@BubbleActivity,
                http = okhttp3.OkHttpClient(),
                conversationId = convId,
                senderName = senderName?.trim().orEmpty().ifBlank { "Whisper" },
                durationSec = durationSec.coerceIn(5, 60),
                pingId = pId,
            )
        }

        @JavascriptInterface
        fun showNotifyAckToast(pingId: String?, status: String?, message: String?) {
            val msg = message?.trim().orEmpty()
            if (msg.isEmpty()) return
            NotificationHelper.showNotifyAckToastOnce(
                this@BubbleActivity,
                pingId?.trim().orEmpty(),
                status?.trim().orEmpty().ifBlank { "started" },
                msg,
            )
        }

        @JavascriptInterface
        fun playNotificationSound() {
            NotificationHelper.playInAppNotificationSound(this@BubbleActivity)
        }

        @JavascriptInterface
        fun setCallActive(active: Boolean, isVideo: Boolean) {
            CallForegroundService.setCallActive(this@BubbleActivity, active, isVideo)
        }

        @JavascriptInterface
        fun setCallSpeakerEnabled(enabled: Boolean) {
            CallForegroundService.setSpeakerEnabled(this@BubbleActivity, enabled)
        }

        @JavascriptInterface
        fun consumePendingCameraPhoto() {
            deliverPendingCameraPhotoIfAny()
        }

        @JavascriptInterface
        fun openBubbleSettings() {
            runOnUiThread {
                try {
                    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        Intent(Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    } else {
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun openChatBubble(conversationId: String?, title: String?, iconUrl: String?): Boolean {
            val id = conversationId?.trim().orEmpty()
            if (id.isEmpty()) return false
            val opened = NotificationHelper.openChatAsBubble(
                this@BubbleActivity,
                conversationId = id,
                title = title ?: "Whisper",
                iconUrl = iconUrl ?: "",
            )
            if (!opened) {
                openBubbleSettings()
            }
            return opened
        }

        @JavascriptInterface
        fun clearNotification(conversationId: String?) {
            // Intentional no-op: cancelling a bubble notification closes the floating bubble itself.
        }

        @JavascriptInterface
        fun copyToClipboard(text: String?) {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Whisper", text ?: ""))
        }

        @JavascriptInterface
        fun setCallActive(active: Boolean, isVideo: Boolean) {
            CallForegroundService.setCallActive(this@BubbleActivity, active, isVideo)
        }

        @JavascriptInterface
        fun saveMediaToGallery(attachmentId: String?, base64Data: String?, fileName: String?, mimeType: String?) {
            val id = attachmentId?.trim().orEmpty()
            val b64 = base64Data?.trim().orEmpty()
            if (id.isEmpty() || b64.isEmpty()) return
            DownloadSaver.saveMediaWithPointer(
                this@BubbleActivity,
                id,
                b64,
                fileName ?: "whisper-media",
                mimeType ?: "application/octet-stream",
            )
        }

        @JavascriptInterface
        fun shareText(title: String?, text: String?) {
            runOnUiThread {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    putExtra(Intent.EXTRA_SUBJECT, title ?: "Whisper")
                    putExtra(Intent.EXTRA_TEXT, text ?: "")
                    type = "text/plain"
                }
                startActivity(Intent.createChooser(sendIntent, title ?: "Share via"))
            }
        }

        @JavascriptInterface
        fun vibrate(ms: Int) {
            val duration = ms.coerceIn(5, 300).toLong()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator.vibrate(
                    VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE),
                )
            } else {
                @Suppress("DEPRECATION")
                val vibrator = getSystemService(VIBRATOR_SERVICE) as Vibrator
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(
                        VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE),
                    )
                } else {
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(duration)
                }
            }
        }

        @JavascriptInterface
        fun downloadFile(url: String?, fileName: String?, mimeType: String?) {
            DownloadSaver.saveToDownloads(
                this@BubbleActivity,
                url ?: "",
                fileName ?: "",
                mimeType ?: "",
            )
        }

        @JavascriptInterface
        fun setTheme(theme: String?) {
            val isDark = theme == "dark"
            getSharedPreferences("whisper_ui_prefs", MODE_PRIVATE).edit().putBoolean("is_dark", isDark).apply()
            runOnUiThread {
                val bg = Color.parseColor(if (isDark) "#202B29" else "#EEF6F8")
                rootContainer.setBackgroundColor(bg)
                webView.setBackgroundColor(bg)
            }
        }
    }
}
