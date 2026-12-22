package com.whisperaero.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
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
import android.os.Environment
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ServiceWorkerController
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import org.json.JSONObject
import rikka.shizuku.Shizuku
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingCameraFilePath: String? = null
    private var pendingWebPermRequest: PermissionRequest? = null
    private var pendingChatFromIntent: String? = null
    private var pendingAutoAnswerCallChat: String? = null
    private var pendingSharedText: String? = null
    private var pendingSharedImageUris: List<Uri>? = null
    private var pendingSharedChatId: String? = null
    private var pendingInstallApkPath: String? = null
    @Volatile
    private var isDownloadingUpdate: Boolean = false
    private var retriedFromCache: Boolean = false
    private val shizukuPermListener = Shizuku.OnRequestPermissionResultListener { requestCode, grantResult ->
        if (requestCode == ShizukuUpdater.REQ_SHIZUKU_PERM) {
            if (grantResult == PackageManager.PERMISSION_GRANTED) {
                ShizukuUpdater.setEnabled(this, true)
            }
            notifyShizukuStatusChanged()
        }
    }

    private fun notifyShizukuStatusChanged() {
        if (!::webView.isInitialized) return
        val qStatus = JSONObject.quote(ShizukuUpdater.getStatusJson(this))
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "if(typeof window.WhisperOnShizukuStatusChanged==='function') window.WhisperOnShizukuStatusChanged($qStatus);",
                    null,
                )
            }
        }
    }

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
            // Activity was destroyed/recreated while the OEM Camera was open.
            // Keep SessionStore pending capture intact and deliver directly to WebView once JS is ready.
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

    companion object {
        private const val BASE_URL = "https://zenosama0.github.io/whisper-aero/"
        private const val REQ_POST_NOTIFICATIONS = 1001

        @Volatile
        var isAppInForeground: Boolean = false

        private val http = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .build()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        NotificationHelper.ensureChannels(this)
        requestNotificationPermissionIfNeeded()
        runCatching { Shizuku.addRequestPermissionResultListener(shizukuPermListener) }

        pendingChatFromIntent = extractChatId(intent)
        if (intent?.getBooleanExtra("autoAnswerCall", false) == true && !pendingChatFromIntent.isNullOrBlank()) {
            pendingAutoAnswerCallChat = pendingChatFromIntent
        }
        if (pendingChatFromIntent.isNullOrBlank()) {
            val camChat = SessionStore.getPendingCameraCapture(this)?.chatId
            if (!camChat.isNullOrBlank()) pendingChatFromIntent = camChat
        }
        pendingSharedText = extractSharedText(intent)
        val sharedImgs = extractSharedImageUris(intent)
        if (sharedImgs.isNotEmpty()) {
            pendingSharedImageUris = sharedImgs
            pendingSharedChatId = pendingChatFromIntent
        }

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

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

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
            setSupportMultipleWindows(false)
            userAgentString = userAgentString.replace("; wv", "")
        }

        webView.addJavascriptInterface(WhisperNativeBridge(), "WhisperNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse? {
                return LocalWebAssetServer.intercept(this@MainActivity, request, isNetworkAvailable())
                    ?: super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val host = (uri.host ?: "").lowercase()
                val scheme = (uri.scheme ?: "").lowercase()

                if (scheme == "whisperaero") {
                    val chatId = uri.getQueryParameter("chat")
                    if (!chatId.isNullOrBlank()) {
                        openChatInWeb(chatId)
                    }
                    return true
                }

                val allowedInApp = host == "zenosama0.github.io" ||
                    host.endsWith(".supabase.co") ||
                    host == "accounts.google.com" ||
                    host.endsWith(".google.com") ||
                    host.endsWith(".gstatic.com") ||
                    host.endsWith(".googleusercontent.com")

                if (allowedInApp) return false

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
                    view?.loadUrl(request.url?.toString() ?: BASE_URL)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (isNetworkAvailable()) {
                    retriedFromCache = false
                    view?.settings?.cacheMode = WebSettings.LOAD_DEFAULT
                }
                val targetAutoAnswer = pendingAutoAnswerCallChat
                val targetChat = pendingChatFromIntent
                if (!targetAutoAnswer.isNullOrBlank()) {
                    pendingAutoAnswerCallChat = null
                    pendingChatFromIntent = null
                    val qAuto = JSONObject.quote(targetAutoAnswer)
                    view?.evaluateJavascript(
                        "if(typeof window.WhisperAutoAnswerCall==='function') window.WhisperAutoAnswerCall($qAuto);",
                        null,
                    )
                } else if (!targetChat.isNullOrBlank()) {
                    pendingChatFromIntent = null
                    openChatInWeb(targetChat)
                }
                val shared = pendingSharedText
                if (!shared.isNullOrBlank()) {
                    pendingSharedText = null
                    deliverSharedText(shared, targetChat ?: "")
                }
                deliverPendingSharedImagesIfAny()
                deliverPendingCameraPhotoIfAny()
                notifyCapabilitiesChanged()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = (request.origin?.host ?: "").lowercase()
                if (originHost != "zenosama0.github.io") {
                    request.deny()
                    return
                }
                val needsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (needsAudio && ContextCompat.checkSelfPermission(
                        this@MainActivity,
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
                            this@MainActivity,
                            "${packageName}.fileprovider",
                            photoFile,
                        )
                        pendingCameraUri = outUri
                        pendingCameraFilePath = photoFile.absolutePath
                        SessionStore.savePendingCameraCapture(
                            this@MainActivity,
                            photoFile.absolutePath,
                            SessionStore.getActiveChatId(this@MainActivity),
                        )
                        Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                            putExtra(MediaStore.EXTRA_OUTPUT, outUri)
                            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                    } catch (_: Exception) {
                        pendingCameraUri = null
                        pendingCameraFilePath = null
                        SessionStore.clearPendingCameraCapture(this@MainActivity)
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
                    SessionStore.clearPendingCameraCapture(this@MainActivity)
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

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            try {
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                    addRequestHeader("User-Agent", userAgent)
                    val fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                    setTitle(fileName)
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                }
                val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
            } catch (_: Exception) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                }
            }
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    webView.evaluateJavascript(
                        "(function(){return typeof window.WhisperHandleNativeBack==='function' && window.WhisperHandleNativeBack();})()",
                    ) { result ->
                        if (result != "true") {
                            if (webView.canGoBack() && (webView.url ?: "").startsWith("https://accounts.google.com")) {
                                webView.goBack()
                            } else {
                                moveTaskToBack(true)
                            }
                        }
                    }
                }
            },
        )

        updateWebViewCacheMode()
        val restored = if (savedInstanceState != null) webView.restoreState(savedInstanceState) else null
        if (restored == null) {
            val initialUrl = if (!pendingChatFromIntent.isNullOrBlank()) {
                "$BASE_URL?chat=${Uri.encode(pendingChatFromIntent)}"
            } else {
                BASE_URL
            }
            webView.loadUrl(initialUrl)
        } else if (!pendingChatFromIntent.isNullOrBlank()) {
            openChatInWeb(pendingChatFromIntent!!)
        }
        WhisperSyncService.syncState(this)
        WhisperSyncWorker.schedule(this)
        StreakReminderReceiver.scheduleNext11Pm(this)
        pendingChatFromIntent?.let { if (it.isNotBlank()) NotificationHelper.clearIncomingCall(this, it) }
        syncFcmIfConfigured()
        if (isNetworkAvailable()) {
            LocalWebAssetServer.checkAndApplyOtaAsync(this, http, getInstalledVersionName()) { newVer ->
                runOnUiThread {
                    if (::webView.isInitialized) {
                        val qVer = JSONObject.quote(newVer)
                        webView.evaluateJavascript(
                            "if(typeof window.WhisperOnOtaReady==='function') window.WhisperOnOtaReady($qVer);",
                            null,
                        )
                    }
                }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onDestroy() {
        runCatching { Shizuku.removeRequestPermissionResultListener(shizukuPermListener) }
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val chatId = extractChatId(intent)
        if (intent.getBooleanExtra("autoAnswerCall", false) && !chatId.isNullOrBlank()) {
            NotificationHelper.clearIncomingCall(this, chatId)
            val qAuto = JSONObject.quote(chatId)
            webView.evaluateJavascript(
                "if(typeof window.WhisperAutoAnswerCall==='function') window.WhisperAutoAnswerCall($qAuto);",
                null,
            )
        } else if (!chatId.isNullOrBlank()) {
            NotificationHelper.clearIncomingCall(this, chatId)
            openChatInWeb(chatId)
        }
        val shared = extractSharedText(intent)
        if (!shared.isNullOrBlank()) {
            deliverSharedText(shared, chatId ?: "")
        }
        val sharedImgs = extractSharedImageUris(intent)
        if (sharedImgs.isNotEmpty()) {
            pendingSharedImageUris = sharedImgs
            pendingSharedChatId = chatId
            deliverPendingSharedImagesIfAny()
        }
    }

    override fun onResume() {
        super.onResume()
        isAppInForeground = true
        val pendingApk = pendingInstallApkPath
        if (!pendingApk.isNullOrBlank() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls())
        ) {
            val f = File(pendingApk)
            if (f.exists() && f.length() > 100_000L) {
                launchApkInstaller(f)
            } else {
                pendingInstallApkPath = null
            }
        }
        if (::webView.isInitialized) {
            updateWebViewCacheMode()
            webView.onResume()
            webView.evaluateJavascript(
                "if(typeof window.WhisperOnNativeResume==='function') window.WhisperOnNativeResume();",
                null,
            )
            notifyCapabilitiesChanged()
        }
    }

    override fun onPause() {
        isAppInForeground = false
        super.onPause()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            notifyCapabilitiesChanged()
        }
    }

    private fun extractChatId(intent: Intent?): String? {
        if (intent == null) return null
        val fromExtra = intent.getStringExtra(NotificationHelper.EXTRA_CHAT_ID)
        if (!fromExtra.isNullOrBlank()) return fromExtra
        val shortcutId = intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID)
            ?: intent.getStringExtra("android.intent.extra.shortcut.ID")
        if (!shortcutId.isNullOrBlank()) {
            return shortcutId.removePrefix("chat_")
        }
        return intent.data?.getQueryParameter("chat")
    }

    private fun extractSharedText(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_SEND) return null
        if (intent.type != "text/plain") return null
        return intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()?.takeIf { it.isNotEmpty() }
    }

    private fun extractSharedImageUris(intent: Intent?): List<Uri> {
        if (intent == null) return emptyList()
        val action = intent.action ?: return emptyList()
        val type = intent.type?.lowercase().orEmpty()
        if (type == "text/plain" && action == Intent.ACTION_SEND && intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) == null) {
            return emptyList()
        }
        val list = mutableListOf<Uri>()
        if (action == Intent.ACTION_SEND) {
            @Suppress("DEPRECATION")
            val single = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            if (single != null) list.add(single)
        } else if (action == Intent.ACTION_SEND_MULTIPLE) {
            @Suppress("DEPRECATION")
            val multi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
            }
            if (multi != null) list.addAll(multi)
        }
        if (list.isEmpty()) {
            val clip = intent.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { list.add(it) }
                }
            }
        }
        return list.distinct()
    }

    private fun deliverPendingSharedImagesIfAny() {
        val uris = pendingSharedImageUris ?: return
        if (uris.isEmpty() || !::webView.isInitialized) return
        val targetChat = pendingSharedChatId.orEmpty()
        runOnUiThread {
            if (!::webView.isInitialized) return@runOnUiThread
            webView.evaluateJavascript("typeof window.WhisperReceiveSharedMedia === 'function'") { ready ->
                if (ready != "true") return@evaluateJavascript
                pendingSharedImageUris = null
                pendingSharedChatId = null
                Thread {
                    val json = SessionStore.encodeSharedImageUris(this@MainActivity, uris)
                    if (json == "[]" || json.isBlank()) return@Thread
                    val qJson = JSONObject.quote(json)
                    val qChat = JSONObject.quote(targetChat)
                    runOnUiThread {
                        if (::webView.isInitialized) {
                            webView.evaluateJavascript(
                                "if(typeof window.WhisperReceiveSharedMedia==='function') window.WhisperReceiveSharedMedia($qJson,$qChat);",
                                null,
                            )
                        }
                    }
                }.start()
            }
        }
    }

    private fun openChatInWeb(chatId: String) {
        if (!::webView.isInitialized) return
        val quoted = JSONObject.quote(chatId)
        webView.evaluateJavascript(
            "if(typeof window.WhisperOpenChat==='function') window.WhisperOpenChat($quoted);",
            null,
        )
    }

    private fun deliverSharedText(text: String, targetChatId: String = "") {
        if (!::webView.isInitialized) return
        val quoted = JSONObject.quote(text)
        val qChat = JSONObject.quote(targetChatId)
        webView.evaluateJavascript(
            "if(typeof window.WhisperReceiveSharedText==='function') window.WhisperReceiveSharedText($quoted,$qChat);",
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
                    val payload = SessionStore.consumePendingCameraPhotoPayload(this@MainActivity)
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

    private fun notifyCapabilitiesChanged() {
        if (!::webView.isInitialized) return
        runOnUiThread {
            webView.evaluateJavascript(
                "if(typeof window.WhisperOnNativeCapsChanged==='function') window.WhisperOnNativeCapsChanged();",
                null,
            )
        }
    }

    private fun isBatteryOptimized(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        return !pm.isIgnoringBatteryOptimizations(packageName)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_POST_NOTIFICATIONS,
                )
            }
        }
    }

    private fun syncFcmIfConfigured() {
        try {
            if (FirebaseApp.getApps(this).isEmpty()) return
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    SessionStore.saveFcmToken(this, token)
                    Thread { SessionStore.syncFcmTokenToServer(this, http, token) }.start()
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun randomHexNonce(): String {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    private fun sha256Hex(raw: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun getInstalledVersionName(): String {
        return try {
            val pInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            pInfo.versionName ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun notifyUpdateProgress(percent: Int, status: String, message: String) {
        if (!::webView.isInitialized) return
        val qStatus = JSONObject.quote(status)
        val qMsg = JSONObject.quote(message)
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "if(typeof window.WhisperOnUpdateProgress==='function') window.WhisperOnUpdateProgress($percent,$qStatus,$qMsg);",
                    null,
                )
            }
        }
    }

    private fun launchApkInstaller(apkFile: File) {
        if (ShizukuUpdater.canSilentInstall(this)) {
            pendingInstallApkPath = null
            notifyUpdateProgress(100, "installing", "Installing silently via Shizuku…")
            Thread {
                val ok = ShizukuUpdater.installApkSilently(this, apkFile)
                if (ok) {
                    notifyUpdateProgress(100, "installed", "Updated via Shizuku")
                } else {
                    launchStandardApkInstaller(apkFile)
                }
            }.start()
            return
        }
        launchStandardApkInstaller(apkFile)
    }

    private fun launchStandardApkInstaller(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingInstallApkPath = apkFile.absolutePath
            notifyUpdateProgress(100, "permission_required", "Allow Whisper to install updates, then return")
            runOnUiThread {
                try {
                    startActivity(
                        Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:$packageName"),
                        ),
                    )
                } catch (_: Exception) {
                    notifyUpdateProgress(0, "error", "Enable 'Install unknown apps' for Whisper in Settings")
                }
            }
            return
        }
        pendingInstallApkPath = null
        notifyUpdateProgress(100, "installing", "Opening installer…")
        runOnUiThread {
            try {
                val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", apkFile)
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(installIntent)
            } catch (_: Exception) {
                notifyUpdateProgress(0, "error", "Could not open package installer")
            }
        }
    }

    private inner class WhisperNativeBridge {
        @JavascriptInterface
        fun isNative(): Boolean = true

        @JavascriptInterface
        fun getPlatform(): String = "android"

        @JavascriptInterface
        fun getAppVersion(): String = getInstalledVersionName()

        @JavascriptInterface
        fun getShizukuStatus(): String = ShizukuUpdater.getStatusJson(this@MainActivity)

        @JavascriptInterface
        fun setShizukuUpdateEnabled(enabled: Boolean): String {
            ShizukuUpdater.setEnabled(this@MainActivity, enabled)
            return ShizukuUpdater.getStatusJson(this@MainActivity)
        }

        @JavascriptInterface
        fun requestShizukuPermission() {
            ShizukuUpdater.requestPermission(ShizukuUpdater.REQ_SHIZUKU_PERM)
        }

        @JavascriptInterface
        fun installAppUpdate(apkUrl: String?, version: String?) {
            val cleanUrl = apkUrl?.trim().orEmpty()
            if (!cleanUrl.startsWith("https://github.com/zenosama0/whisper-aero/releases/")) {
                notifyUpdateProgress(0, "error", "Invalid update source URL")
                return
            }
            if (isDownloadingUpdate) return
            isDownloadingUpdate = true
            val safeVer = (version?.trim().orEmpty().replace(Regex("[^a-zA-Z0-9._-]"), "")).ifEmpty { "latest" }
            notifyUpdateProgress(0, "downloading", "Starting download…")

            Thread {
                try {
                    val dlClient = OkHttpClient.Builder()
                        .connectTimeout(15, TimeUnit.SECONDS)
                        .readTimeout(60, TimeUnit.SECONDS)
                        .followRedirects(true)
                        .build()
                    val req = okhttp3.Request.Builder().url(cleanUrl).get().build()
                    dlClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) {
                            notifyUpdateProgress(0, "error", "Update not ready yet (HTTP ${resp.code})")
                            return@Thread
                        }
                        val body = resp.body ?: run {
                            notifyUpdateProgress(0, "error", "Empty update response")
                            return@Thread
                        }
                        val total = body.contentLength()
                        val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
                        updatesDir.listFiles()?.forEach { old -> if (old.isFile) old.delete() }
                        val outFile = File(updatesDir, "Whisper-$safeVer.apk")
                        val tmpFile = File(updatesDir, "Whisper-$safeVer.apk.part")

                        body.byteStream().use { input ->
                            tmpFile.outputStream().use { output ->
                                val buf = ByteArray(16 * 1024)
                                var readTotal = 0L
                                var lastPct = -1
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    output.write(buf, 0, n)
                                    readTotal += n
                                    if (total > 0) {
                                        val pct = ((readTotal * 100L) / total).toInt().coerceIn(0, 99)
                                        if (pct != lastPct && (pct % 2 == 0 || pct == 99)) {
                                            lastPct = pct
                                            notifyUpdateProgress(pct, "downloading", "Downloading update… $pct%")
                                        }
                                    }
                                }
                            }
                        }

                        if (!tmpFile.exists() || tmpFile.length() < 100_000L) {
                            tmpFile.delete()
                            notifyUpdateProgress(0, "error", "Downloaded APK looks incomplete")
                            return@Thread
                        }
                        tmpFile.renameTo(outFile)
                        launchApkInstaller(outFile)
                    }
                } catch (_: Exception) {
                    notifyUpdateProgress(0, "error", "Download failed. Check your connection.")
                } finally {
                    isDownloadingUpdate = false
                }
            }.start()
        }

        @JavascriptInterface
        fun getCapabilities(): String {
            return JSONObject()
                .put("platform", "android")
                .put("appVersion", getInstalledVersionName())
                .put("notificationsGranted", NotificationHelper.isPermissionGranted(this@MainActivity))
                .put("backgroundSyncEnabled", SessionStore.isBackgroundSyncEnabled(this@MainActivity))
                .put("batteryOptimized", isBatteryOptimized())
                .put("bubblesEnabled", NotificationHelper.areBubblesEnabled(this@MainActivity))
                .toString()
        }

        @JavascriptInterface
        fun signInWithGoogle(webClientId: String?) {
            val clientId = webClientId?.trim().orEmpty()
            if (clientId.isEmpty()) {
                runOnUiThread {
                    webView.evaluateJavascript(
                        "if(typeof window.WhisperOnNativeGoogleError==='function') window.WhisperOnNativeGoogleError('missing_client_id');",
                        null,
                    )
                }
                return
            }

            lifecycleScope.launch {
                try {
                    val rawNonce = randomHexNonce()
                    val hashedNonce = sha256Hex(rawNonce)
                    val googleIdOption = GetGoogleIdOption.Builder()
                        .setFilterByAuthorizedAccounts(false)
                        .setServerClientId(clientId)
                        .setAutoSelectEnabled(false)
                        .setNonce(hashedNonce)
                        .build()
                    val request = GetCredentialRequest.Builder()
                        .addCredentialOption(googleIdOption)
                        .build()

                    val credentialManager = CredentialManager.create(this@MainActivity)
                    val result = credentialManager.getCredential(this@MainActivity, request)
                    val googleCred = GoogleIdTokenCredential.createFrom(result.credential.data)
                    val qToken = JSONObject.quote(googleCred.idToken)
                    val qNonce = JSONObject.quote(rawNonce)
                    webView.evaluateJavascript(
                        "if(typeof window.WhisperOnNativeGoogleToken==='function') window.WhisperOnNativeGoogleToken($qToken, $qNonce);",
                        null,
                    )
                } catch (_: GetCredentialCancellationException) {
                    webView.evaluateJavascript(
                        "if(typeof window.WhisperOnNativeGoogleError==='function') window.WhisperOnNativeGoogleError('cancelled');",
                        null,
                    )
                } catch (e: Exception) {
                    val qErr = JSONObject.quote(e.message ?: "Native Google sign-in failed")
                    webView.evaluateJavascript(
                        "if(typeof window.WhisperOnNativeGoogleError==='function') window.WhisperOnNativeGoogleError($qErr);",
                        null,
                    )
                }
            }
        }

        @JavascriptInterface
        fun requestNotificationPermission() {
            runOnUiThread {
                if (NotificationHelper.isPermissionGranted(this@MainActivity)) {
                    openNotificationSettings()
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    ActivityCompat.requestPermissions(
                        this@MainActivity,
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQ_POST_NOTIFICATIONS,
                    )
                }
            }
        }

        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                }
                startActivity(intent)
            }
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
                    openNotificationSettings()
                }
            }
        }

        @JavascriptInterface
        fun pushChatShortcuts(json: String?) {
            if (json.isNullOrBlank()) return
            NotificationHelper.publishShortcutsFromJson(this@MainActivity, json)
        }

        @JavascriptInterface
        fun openChatBubble(conversationId: String?, title: String?, iconUrl: String?): Boolean {
            val id = conversationId?.trim().orEmpty()
            if (id.isEmpty()) return false
            val opened = NotificationHelper.openChatAsBubble(
                this@MainActivity,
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
        fun setBackgroundSyncEnabled(enabled: Boolean) {
            SessionStore.setBackgroundSyncEnabled(this@MainActivity, enabled)
            WhisperSyncService.syncState(this@MainActivity)
            notifyCapabilitiesChanged()
        }

        @JavascriptInterface
        fun requestIgnoreBatteryOptimizations() {
            runOnUiThread {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    try {
                        val intent = if (isBatteryOptimized()) {
                            Intent(
                                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                Uri.parse("package:$packageName"),
                            )
                        } else {
                            Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                        }
                        startActivity(intent)
                    } catch (_: Exception) {
                        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
                    }
                }
            }
        }

        @JavascriptInterface
        fun sendTestNotification() {
            NotificationHelper.showTest(this@MainActivity)
        }

        @JavascriptInterface
        fun setCallActive(active: Boolean, isVideo: Boolean) {
            CallForegroundService.setCallActive(this@MainActivity, active, isVideo)
        }

        @JavascriptInterface
        fun setCallSpeakerEnabled(enabled: Boolean) {
            CallForegroundService.setSpeakerEnabled(this@MainActivity, enabled)
        }

        @JavascriptInterface
        fun saveMediaToGallery(attachmentId: String?, base64Data: String?, fileName: String?, mimeType: String?) {
            val id = attachmentId?.trim().orEmpty()
            val b64 = base64Data?.trim().orEmpty()
            if (id.isEmpty() || b64.isEmpty()) return
            DownloadSaver.saveMediaWithPointer(
                this@MainActivity,
                id,
                b64,
                fileName ?: "whisper-media",
                mimeType ?: "application/octet-stream",
            )
        }

        @JavascriptInterface
        fun syncSession(json: String?) {
            if (json.isNullOrBlank()) return
            SessionStore.saveFromJson(this@MainActivity, json)
            WhisperSyncService.syncState(this@MainActivity)
            StreakReminderReceiver.scheduleNext11Pm(this@MainActivity)
            syncFcmIfConfigured()
            Thread { SessionStore.syncFcmTokenToServer(this@MainActivity, http) }.start()
        }

        @JavascriptInterface
        fun showToast(message: String?) {
            NotificationHelper.showNativeToast(this@MainActivity, message ?: "")
        }

        @JavascriptInterface
        fun triggerNotifyNowAlert(conversationId: String?, senderName: String?, pingId: String?, durationSec: Int) {
            val convId = conversationId?.trim().orEmpty()
            val pId = pingId?.trim().orEmpty()
            if (convId.isEmpty() || pId.isEmpty()) return
            NotificationHelper.handleIncomingNotifyNow(
                context = this@MainActivity,
                http = http,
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
                this@MainActivity,
                pingId?.trim().orEmpty(),
                status?.trim().orEmpty().ifBlank { "started" },
                msg,
            )
        }

        @JavascriptInterface
        fun playNotificationSound() {
            NotificationHelper.playInAppNotificationSound(this@MainActivity)
        }

        @JavascriptInterface
        fun testStreakReminder() {
            Thread {
                StreakReminderReceiver.runCheckAsync(this@MainActivity, forceTest = true)
            }.start()
        }

        @JavascriptInterface
        fun getStoredSession(): String {
            return SessionStore.getSessionJson(this@MainActivity)
        }

        @JavascriptInterface
        fun clearSession() {
            Thread {
                SessionStore.unsubscribeFcmTokenFromServer(this@MainActivity, http)
                SessionStore.clear(this@MainActivity)
                WhisperSyncService.syncState(this@MainActivity)
            }.start()
        }

        @JavascriptInterface
        fun setActiveChatId(chatId: String?) {
            SessionStore.setActiveChatId(this@MainActivity, chatId?.trim().orEmpty())
        }

        @JavascriptInterface
        fun consumePendingCameraPhoto() {
            deliverPendingCameraPhotoIfAny()
        }

        @JavascriptInterface
        fun showIncomingCallAlarm(conversationId: String?, title: String?, iconUrl: String?) {
            NotificationHelper.showIncomingCallAlarm(
                this@MainActivity,
                conversationId ?: "",
                title ?: "Whisper contact",
                iconUrl ?: "",
            )
        }

        @JavascriptInterface
        fun copyToClipboard(text: String?) {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("Whisper", text ?: ""))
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
        fun showNotification(conversationId: String?, title: String?, body: String?, iconUrl: String?, tag: String?) {
            NotificationHelper.show(
                this@MainActivity,
                conversationId ?: "",
                title ?: "Whisper",
                body ?: "",
                iconUrl ?: "",
                tag ?: "whisper",
            )
        }

        @JavascriptInterface
        fun showNotificationWithId(
            conversationId: String?,
            title: String?,
            body: String?,
            iconUrl: String?,
            tag: String?,
            messageId: String?,
        ) {
            NotificationHelper.show(
                this@MainActivity,
                conversationId ?: "",
                title ?: "Whisper",
                body ?: "",
                iconUrl ?: "",
                tag ?: "whisper",
                messageId = messageId ?: "",
            )
        }

        @JavascriptInterface
        fun clearNotification(conversationId: String?) {
            NotificationHelper.clearChat(this@MainActivity, conversationId ?: "")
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
                this@MainActivity,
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
                val statusColor = if (isDark) Color.parseColor("#202B29") else Color.parseColor("#EEF6F8")
                val navColor = if (isDark) Color.parseColor("#17201E") else Color.parseColor("#FFFFFF")
                rootContainer.setBackgroundColor(statusColor)
                webView.setBackgroundColor(statusColor)
                @Suppress("DEPRECATION")
                window.statusBarColor = statusColor
                @Suppress("DEPRECATION")
                window.navigationBarColor = navColor
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                controller.isAppearanceLightStatusBars = !isDark
                controller.isAppearanceLightNavigationBars = !isDark
            }
        }
    }
}
