package com.whisperaero.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.widget.Toast
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.LocusIdCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

data class BufferedMsgLine(
    val text: String,
    val timestamp: Long,
)

data class NotifyAckPayload(
    val status: String,
    val mode: String,
    val durationSec: Int,
    val pingId: String,
)

object NotificationHelper {
    const val CHANNEL_MESSAGES = "whisper_messages_v3"
    private const val LEGACY_CHANNEL_MESSAGES = "whisper_messages"
    private const val LEGACY_CHANNEL_MESSAGES_V2 = "whisper_messages_v2"
    const val CHANNEL_CALLS = "whisper_calls_v2"
    private const val LEGACY_CHANNEL_CALLS = "whisper_calls"
    const val CHANNEL_CALLS_ALARM = "whisper_calls_alarm_v2"
    const val CHANNEL_SERVICE = "whisper_service"
    const val SERVICE_NOTIF_ID = 7001
    private const val CALL_NOTIF_OFFSET = 44000
    private const val COLD_STREAK_NOTIF_ID = 7911
    const val DIRECT_SHARE_CATEGORY = "com.whisperaero.app.category.DIRECT_SHARE"

    const val EXTRA_CHAT_ID = "conversationId"
    const val EXTRA_MESSAGE_ID = "messageId"
    const val EXTRA_SENDER_ID = "senderId"
    const val EXTRA_PING_ID = "pingId"
    const val EXTRA_ALERT_MODE = "alertMode"
    const val EXTRA_DURATION_SEC = "durationSec"
    const val KEY_REPLY_TEXT = "key_reply_text"

    const val NOTIFY_NOW_PREFIX = "⟦W_NOTIFY_NOW⟧|"
    const val NOTIFY_ACK_PREFIX = "⟦W_NOTIFY_ACK⟧|"

    private val seenNotifyPingIds = LinkedHashSet<String>()
    private val seenNotifyAckKeys = LinkedHashSet<String>()

    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile
    private var activeToast: Toast? = null
    @Volatile
    private var lastSoundAtMs: Long = 0L
    @Volatile
    private var activeNotifyNowPlayer: MediaPlayer? = null
    @Volatile
    private var notifyNowStopTask: Runnable? = null
    @Volatile
    private var notifyNowFallbackTask: Runnable? = null
    @Volatile
    private var activeNotifyNowVibrator: Vibrator? = null
    @Volatile
    private var activeNotifyNowWakeLock: PowerManager.WakeLock? = null
    @Volatile
    private var activeNotifyNowPingId: String = ""
    @Volatile
    private var activeNotifyNowConvId: String = ""
    @Volatile
    private var activeNotifyNowMode: String = "sound"
    @Volatile
    private var activeNotifyNowDurationSec: Int = 5
    @Volatile
    private var activeNotifyNowEnded: Boolean = true
    @Volatile
    private var activeNotifyNowActivityActive: Boolean = false
    @Volatile
    private var activeNotifyNowDiagJson: String = ""

    private val chatHistory = ConcurrentHashMap<String, MutableList<BufferedMsgLine>>()
    private val avatarCache = ConcurrentHashMap<String, Bitmap>()
    private val seenIds = LinkedHashSet<String>()
    private var seenIdsLoaded = false
    private val ioPool = Executors.newCachedThreadPool()
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        for (legacyId in listOf(LEGACY_CHANNEL_MESSAGES, LEGACY_CHANNEL_MESSAGES_V2, LEGACY_CHANNEL_CALLS)) {
            try {
                nm.deleteNotificationChannel(legacyId)
            } catch (_: Exception) {
            }
        }

        val notifUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val notifAudioAttr = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val messages = NotificationChannel(
            CHANNEL_MESSAGES,
            "Messages",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Incoming Whisper messages and floating chat bubbles"
            enableVibration(true)
            if (notifUri != null) setSound(notifUri, notifAudioAttr)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                setAllowBubbles(true)
            }
        }

        val calls = NotificationChannel(
            CHANNEL_CALLS,
            "Call alerts",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Incoming Whisper call notifications"
            enableVibration(true)
            if (notifUri != null) setSound(notifUri, notifAudioAttr)
        }

        val ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        val alarmAttr = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        val callsAlarm = NotificationChannel(
            CHANNEL_CALLS_ALARM,
            "Incoming call ring",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Full-screen ringing alert when a contact calls you"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 350, 600, 350, 800)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            if (ringtoneUri != null) setSound(ringtoneUri, alarmAttr)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                setBypassDnd(true)
            }
        }

        val service = NotificationChannel(
            CHANNEL_SERVICE,
            "Background connection",
            NotificationManager.IMPORTANCE_MIN,
        ).apply {
            description = "Keeps Whisper connected for real-time Android alerts & bubbles"
            setShowBadge(false)
            enableLights(false)
            enableVibration(false)
        }

        nm.createNotificationChannel(messages)
        nm.createNotificationChannel(calls)
        nm.createNotificationChannel(callsAlarm)
        nm.createNotificationChannel(service)
    }

    fun isPermissionGranted(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ActivityCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun areBubblesEnabled(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        ensureChannels(context)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return nm.bubblePreference != NotificationManager.BUBBLE_PREFERENCE_NONE
        }
        return true
    }

    fun buildServiceNotification(context: Context): Notification {
        ensureChannels(context)
        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            context,
            SERVICE_NOTIF_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(context, CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Whisper")
            .setContentText("Connected for messages & chat bubbles")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(pi)
            .build()
    }

    fun publishShortcutsFromJson(context: Context, json: String) {
        ioPool.execute {
            try {
                val arr = JSONArray(json)
                val shortcuts = mutableListOf<ShortcutInfoCompat>()
                for (i in 0 until arr.length().coerceAtMost(5)) {
                    val item = arr.optJSONObject(i) ?: continue
                    val id = item.optString("id")
                    val name = item.optString("name", "Whisper").ifBlank { "Whisper" }
                    val avatar = item.optString("avatar", "")
                    if (id.isBlank()) continue
                    val (circular, adaptive) = loadAvatarBitmaps(context, avatar, id, name)
                    val personIcon = IconCompat.createWithBitmap(circular)
                    val adaptiveIcon = IconCompat.createWithAdaptiveBitmap(adaptive)
                    val person = Person.Builder()
                        .setName(name)
                        .setKey("chat_$id")
                        .setIcon(personIcon)
                        .setImportant(true)
                        .build()
                    val intent = Intent(context, MainActivity::class.java).apply {
                        action = Intent.ACTION_VIEW
                        putExtra(EXTRA_CHAT_ID, id)
                    }
                    shortcuts.add(
                        ShortcutInfoCompat.Builder(context, "chat_$id")
                            .setShortLabel(name)
                            .setLongLabel(name)
                            .setRank(i)
                            .setLongLived(true)
                            .setCategories(setOf(DIRECT_SHARE_CATEGORY))
                            .setIcon(adaptiveIcon)
                            .setPerson(person)
                            .setLocusId(LocusIdCompat("chat_$id"))
                            .setIntent(intent)
                            .build(),
                    )
                }
                if (shortcuts.isNotEmpty()) {
                    ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts)
                    shortcuts.forEach { sc ->
                        runCatching { ShortcutManagerCompat.pushDynamicShortcut(context, sc) }
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    fun show(
        context: Context,
        conversationId: String,
        title: String,
        body: String,
        iconUrl: String,
        tag: String,
        messageId: String = "",
        blocking: Boolean = false,
    ) {
        ensureChannels(context)
        if (!isPermissionGranted(context)) return

        if (messageId.isNotBlank()) {
            synchronized(seenIds) {
                val prefs = context.getSharedPreferences("whisper_notif_dedup", Context.MODE_PRIVATE)
                if (!seenIdsLoaded) {
                    seenIdsLoaded = true
                    val saved = prefs.getString("seen_ids", "") ?: ""
                    if (saved.isNotBlank()) {
                        saved.split(',').filter { it.isNotBlank() }.forEach { seenIds.add(it) }
                    }
                }
                if (!seenIds.add(messageId)) return
                while (seenIds.size > 150) {
                    val oldest = seenIds.firstOrNull() ?: break
                    seenIds.remove(oldest)
                }
                prefs.edit().putString("seen_ids", seenIds.joinToString(",")).apply()
            }
        }

        val key = conversationId.ifBlank { tag.ifBlank { "whisper" } }
        val cleanBody = body.ifBlank { "New message" }.trim()
        val nowMs = System.currentTimeMillis()
        val lines = synchronized(chatHistory) {
            val list = chatHistory.getOrPut(key) { mutableListOf() }
            val last = list.lastOrNull()
            if (last != null && last.text.trim() == cleanBody && (nowMs - last.timestamp) < 10_000L) {
                return
            }
            list.add(BufferedMsgLine(cleanBody, nowMs))
            if (list.size > 6) {
                list.subList(0, list.size - 6).clear()
            }
            list.toList()
        }

        val isCall = tag.startsWith("whisper-call")
        val channelId = if (isCall) CHANNEL_CALLS else CHANNEL_MESSAGES
        val notifId = key.hashCode()
        val peerTitle = title.ifBlank { "Whisper" }

        val postTask = Runnable {
            val (largeIcon, adaptiveSquare) = loadAvatarBitmaps(context, iconUrl, conversationId, peerTitle)

            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (conversationId.isNotBlank()) {
                    putExtra(EXTRA_CHAT_ID, conversationId)
                }
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                notifId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val builder = NotificationCompat.Builder(context, channelId)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(peerTitle)
                .setContentText(lines.last().text)
                .setLargeIcon(largeIcon)
                .setNumber(lines.size)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(if (isCall) NotificationCompat.CATEGORY_CALL else NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)

            val lastMsgId = messageId.trim()
            if (conversationId.isNotBlank() && !isCall) {
                applyChatBubbleStyle(
                    context = context,
                    builder = builder,
                    conversationId = conversationId,
                    peerTitle = peerTitle,
                    largeIcon = largeIcon,
                    adaptiveSquare = adaptiveSquare,
                    lines = lines,
                    notifId = notifId,
                    autoExpandBubble = false,
                    suppressNotif = false,
                )

                // Inline Quick Reply
                val replyIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                    action = NotificationActionReceiver.ACTION_REPLY
                    putExtra(EXTRA_CHAT_ID, conversationId)
                }
                val replyFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                } else {
                    PendingIntent.FLAG_UPDATE_CURRENT
                }
                val replyPending = PendingIntent.getBroadcast(
                    context,
                    notifId + 10001,
                    replyIntent,
                    replyFlags,
                )
                val remoteInput = RemoteInput.Builder(KEY_REPLY_TEXT)
                    .setLabel("Reply to $peerTitle")
                    .build()
                val replyAction = NotificationCompat.Action.Builder(
                    R.drawable.ic_notification,
                    "Reply",
                    replyPending,
                ).addRemoteInput(remoteInput).setAllowGeneratedReplies(true).build()
                builder.addAction(replyAction)

                // Quick Heart Reaction
                if (lastMsgId.isNotBlank()) {
                    val reactIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                        action = NotificationActionReceiver.ACTION_REACT_HEART
                        putExtra(EXTRA_CHAT_ID, conversationId)
                        putExtra(EXTRA_MESSAGE_ID, lastMsgId)
                    }
                    val reactPending = PendingIntent.getBroadcast(
                        context,
                        notifId + 15001,
                        reactIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    )
                    builder.addAction(
                        NotificationCompat.Action.Builder(0, "❤️", reactPending).build(),
                    )
                }

                // Mark Read
                val readIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                    action = NotificationActionReceiver.ACTION_MARK_READ
                    putExtra(EXTRA_CHAT_ID, conversationId)
                }
                val readPending = PendingIntent.getBroadcast(
                    context,
                    notifId + 20002,
                    readIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                builder.addAction(
                    NotificationCompat.Action.Builder(0, "Mark read", readPending).build(),
                )
            } else {
                val inbox = NotificationCompat.InboxStyle().setBigContentTitle(peerTitle)
                lines.forEach { inbox.addLine(it.text) }
                builder.setStyle(inbox)
            }

            try {
                NotificationManagerCompat.from(context).notify(notifId, builder.build())
            } catch (_: SecurityException) {
            }
        }
        if (blocking) postTask.run() else ioPool.execute(postTask)
    }

    private fun applyChatBubbleStyle(
        context: Context,
        builder: NotificationCompat.Builder,
        conversationId: String,
        peerTitle: String,
        largeIcon: Bitmap,
        adaptiveSquare: Bitmap,
        lines: List<BufferedMsgLine>,
        notifId: Int,
        autoExpandBubble: Boolean,
        suppressNotif: Boolean,
    ) {
        val personIcon = IconCompat.createWithBitmap(largeIcon)
        val shortcutAvatar = IconCompat.createWithAdaptiveBitmap(adaptiveSquare)
        val shortcutId = "chat_$conversationId"

        val senderPerson = Person.Builder()
            .setName(peerTitle)
            .setKey(shortcutId)
            .setIcon(personIcon)
            .setImportant(true)
            .build()

        val mePerson = Person.Builder()
            .setName("You")
            .setKey("me")
            .build()

        val shortcut = ShortcutInfoCompat.Builder(context, shortcutId)
            .setShortLabel(peerTitle)
            .setLongLabel(peerTitle)
            .setLongLived(true)
            .setIcon(shortcutAvatar)
            .setPerson(senderPerson)
            .setLocusId(LocusIdCompat(shortcutId))
            .setIntent(
                Intent(context, MainActivity::class.java).apply {
                    action = Intent.ACTION_VIEW
                    putExtra(EXTRA_CHAT_ID, conversationId)
                },
            )
            .build()
        ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)

        val messagingStyle = NotificationCompat.MessagingStyle(mePerson)
        lines.forEach { entry ->
            messagingStyle.addMessage(entry.text, entry.timestamp, senderPerson)
        }
        builder.setStyle(messagingStyle)
            .setShortcutId(shortcutId)
            .setLocusId(LocusIdCompat(shortcutId))

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val bubbleIntent = Intent(context, BubbleActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                data = android.net.Uri.parse("whisperaero://bubble/${android.net.Uri.encode(conversationId)}")
                putExtra(EXTRA_CHAT_ID, conversationId)
            }
            val bubbleFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val bubblePending = PendingIntent.getActivity(
                context,
                notifId + 30003,
                bubbleIntent,
                bubbleFlags,
            )
            val bubbleMeta = NotificationCompat.BubbleMetadata.Builder(bubblePending, shortcutAvatar)
                .setDesiredHeight(600)
                .setAutoExpandBubble(autoExpandBubble)
                .setSuppressNotification(suppressNotif)
                .build()
            builder.setBubbleMetadata(bubbleMeta)
        }
    }

    fun openChatAsBubble(
        context: Context,
        conversationId: String,
        title: String,
        iconUrl: String,
    ): Boolean {
        if (conversationId.isBlank() || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        ensureChannels(context)
        if (!isPermissionGranted(context) || !areBubblesEnabled(context)) return false

        val peerTitle = title.ifBlank { "Whisper" }
        val notifId = conversationId.hashCode()
        val existing = synchronized(chatHistory) {
            chatHistory[conversationId]?.toList()
        }
        val lines = if (!existing.isNullOrEmpty()) {
            existing
        } else {
            listOf(BufferedMsgLine("Chat ready in floating bubble", System.currentTimeMillis()))
        }

        ioPool.execute {
            val (largeIcon, adaptiveSquare) = loadAvatarBitmaps(context, iconUrl, conversationId, peerTitle)
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_CHAT_ID, conversationId)
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                notifId,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val builder = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(peerTitle)
                .setContentText(lines.last().text)
                .setLargeIcon(largeIcon)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setOnlyAlertOnce(true)
                .setContentIntent(pendingIntent)

            applyChatBubbleStyle(
                context = context,
                builder = builder,
                conversationId = conversationId,
                peerTitle = peerTitle,
                largeIcon = largeIcon,
                adaptiveSquare = adaptiveSquare,
                lines = lines,
                notifId = notifId,
                autoExpandBubble = true,
                suppressNotif = true,
            )

            try {
                NotificationManagerCompat.from(context).notify(notifId, builder.build())
            } catch (_: SecurityException) {
            }
        }
        return true
    }

    fun showTest(context: Context) {
        val first = SessionStore.getFirstChat(context)
        val sampleId = first?.first ?: "whisper-preview"
        val peerName = first?.second?.name?.ifBlank { "Whisper Native" } ?: "Whisper Native"
        val avatarUrl = first?.second?.avatar ?: ""
        show(
            context = context,
            conversationId = sampleId,
            title = peerName,
            body = "Notifications, Quick Reply & Chat Bubbles are active!",
            iconUrl = avatarUrl,
            tag = "whisper-test",
            messageId = "",
        )
    }

    fun clearChat(context: Context, conversationId: String) {
        if (conversationId.isBlank()) return
        synchronized(chatHistory) {
            chatHistory.remove(conversationId)
        }
        NotificationManagerCompat.from(context).cancel(conversationId.hashCode())
    }

    private fun callNotifId(conversationId: String): Int =
        CALL_NOTIF_OFFSET + ((conversationId.ifBlank { "call" }.hashCode()) and 0x7FFF)

    fun showIncomingCallAlarm(
        context: Context,
        conversationId: String,
        callerName: String,
        iconUrl: String,
        blocking: Boolean = false,
    ) {
        ensureChannels(context)
        val peerTitle = callerName.ifBlank { "Whisper contact" }
        val notifId = callNotifId(conversationId)

        val postTask = Runnable {
            val (largeIcon, _) = loadAvatarBitmaps(context, iconUrl, conversationId, peerTitle)

            val fullScreenIntent = Intent(context, IncomingCallActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(EXTRA_CHAT_ID, conversationId)
                putExtra(IncomingCallActivity.EXTRA_CALLER_NAME, peerTitle)
                putExtra(IncomingCallActivity.EXTRA_ICON_URL, iconUrl)
            }
            val fullScreenPending = PendingIntent.getActivity(
                context,
                notifId + 1,
                fullScreenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val answerIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                if (conversationId.isNotBlank()) putExtra(EXTRA_CHAT_ID, conversationId)
            }
            val answerPending = PendingIntent.getActivity(
                context,
                notifId + 2,
                answerIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val dismissIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                action = NotificationActionReceiver.ACTION_DISMISS_CALL
                putExtra(EXTRA_CHAT_ID, conversationId)
            }
            val dismissPending = PendingIntent.getBroadcast(
                context,
                notifId + 3,
                dismissIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val ringUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)

            val notif = NotificationCompat.Builder(context, CHANNEL_CALLS_ALARM)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("$peerTitle is calling")
                .setContentText("Tap Open Chat or Dismiss")
                .setLargeIcon(largeIcon)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setVibrate(longArrayOf(0, 600, 350, 600, 350, 800))
                .apply {
                    if (ringUri != null) setSound(ringUri, AudioManager.STREAM_RING)
                }
                .setFullScreenIntent(fullScreenPending, true)
                .setContentIntent(fullScreenPending)
                .addAction(0, "Dismiss", dismissPending)
                .addAction(R.drawable.ic_notification, "Open Chat", answerPending)
                .build().apply {
                    flags = flags or Notification.FLAG_INSISTENT
                }

            if (isPermissionGranted(context)) {
                try {
                    NotificationManagerCompat.from(context).notify(notifId, notif)
                } catch (_: SecurityException) {
                }
            }
            try {
                context.startActivity(fullScreenIntent)
            } catch (_: Exception) {
            }
        }
        if (blocking) postTask.run() else ioPool.execute(postTask)
    }

    fun clearIncomingCall(context: Context, conversationId: String) {
        NotificationManagerCompat.from(context).cancel(callNotifId(conversationId))
        val stopIntent = Intent(IncomingCallActivity.ACTION_STOP_RING).setPackage(context.packageName)
        context.sendBroadcast(stopIntent)
    }

    private fun loadAvatarBitmaps(
        context: Context,
        url: String,
        conversationId: String,
        fallbackName: String,
    ): Pair<Bitmap, Bitmap> {
        val raw = loadRawAvatarBitmap(context, url, conversationId)
        return if (raw != null) {
            toCircularBitmap(raw) to toSquareAdaptiveBitmap(raw)
        } else {
            buildFallbackCircularAvatar(fallbackName) to buildFallbackSquareAvatar(fallbackName)
        }
    }

    private fun buildFallbackSquareAvatar(name: String): Bitmap {
        val size = 192
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.parseColor("#66A7AA"))
        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 76f
            textAlign = Paint.Align.CENTER
            isFakeBoldText = true
        }
        val letter = name.trim().take(1).uppercase().ifEmpty { "W" }
        val y = size / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(letter, size / 2f, y, textPaint)
        return bmp
    }

    private fun buildFallbackCircularAvatar(name: String): Bitmap {
        val size = 128
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#66A7AA") }
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, bgPaint)
        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 54f
            textAlign = Paint.Align.CENTER
            isFakeBoldText = true
        }
        val letter = name.trim().take(1).uppercase().ifEmpty { "W" }
        val y = size / 2f - (textPaint.descent() + textPaint.ascent()) / 2f
        canvas.drawText(letter, size / 2f, y, textPaint)
        return bmp
    }

    private fun centerCropSquare(src: Bitmap, targetSize: Int): Bitmap {
        val side = minOf(src.width, src.height).coerceAtLeast(1)
        val x = ((src.width - side) / 2).coerceAtLeast(0)
        val y = ((src.height - side) / 2).coerceAtLeast(0)
        val cropped = if (src.width == side && src.height == side) {
            src
        } else {
            Bitmap.createBitmap(src, x, y, side, side)
        }
        return Bitmap.createScaledBitmap(cropped, targetSize, targetSize, true)
    }

    fun showNativeToast(context: Context, message: String) {
        val clean = message.trim()
        if (clean.isEmpty()) return
        mainHandler.post {
            runCatching {
                activeToast?.cancel()
                val t = Toast.makeText(context.applicationContext, clean, Toast.LENGTH_SHORT)
                activeToast = t
                t.show()
            }
        }
    }

    fun playInAppNotificationSound(context: Context) {
        val now = System.currentTimeMillis()
        if (now - lastSoundAtMs < 1200L) return
        lastSoundAtMs = now
        try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            if (am != null && am.ringerMode != AudioManager.RINGER_MODE_NORMAL) return
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION) ?: return
            val ringtone = RingtoneManager.getRingtone(context.applicationContext, uri) ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone.audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            } else {
                @Suppress("DEPRECATION")
                ringtone.streamType = AudioManager.STREAM_NOTIFICATION
            }
            ringtone.play()
        } catch (_: Exception) {
        }
    }

    private fun stopFallbackAlarmMedia() {
        notifyNowFallbackTask?.let { mainHandler.removeCallbacks(it) }
        notifyNowFallbackTask = null
        runCatching { activeNotifyNowPlayer?.stop() }
        runCatching { activeNotifyNowPlayer?.release() }
        activeNotifyNowPlayer = null
        runCatching { activeNotifyNowVibrator?.cancel() }
        activeNotifyNowVibrator = null
    }

    private fun stopNotifyNowAlert() {
        notifyNowStopTask?.let { mainHandler.removeCallbacks(it) }
        notifyNowStopTask = null
        stopFallbackAlarmMedia()
        runCatching {
            if (activeNotifyNowWakeLock?.isHeld == true) activeNotifyNowWakeLock?.release()
        }
        activeNotifyNowWakeLock = null
    }

    fun onNotifyNowActivityStarted(pingId: String) {
        if (pingId.isBlank() || pingId == activeNotifyNowPingId) {
            activeNotifyNowActivityActive = true
            mainHandler.post { stopFallbackAlarmMedia() }
        }
    }

    fun completeNotifyNowAlert(
        context: Context,
        conversationId: String,
        pingId: String,
        mode: String,
        durationSec: Int,
        status: String,
    ): Boolean {
        val appCtx = context.applicationContext
        val shouldAck: Boolean
        synchronized(this) {
            val matches = pingId.isBlank() || activeNotifyNowPingId.isBlank() || activeNotifyNowPingId == pingId
            shouldAck = !activeNotifyNowEnded && matches
            if (matches) {
                activeNotifyNowEnded = true
                activeNotifyNowActivityActive = false
            }
        }
        mainHandler.post { stopNotifyNowAlert() }
        if (conversationId.isNotBlank()) {
            runCatching {
                NotificationManagerCompat.from(appCtx).cancel(("notify_now_$conversationId").hashCode())
            }
        }
        runCatching {
            val stopIntent = Intent(IncomingCallActivity.ACTION_STOP_RING).setPackage(appCtx.packageName)
            appCtx.sendBroadcast(stopIntent)
        }
        if (shouldAck && conversationId.isNotBlank() && pingId.isNotBlank()) {
            val safeStatus = if (status == "dismissed") "dismissed" else "ended"
            val diagJson = activeNotifyNowDiagJson
            ioPool.execute {
                SessionStore.sendNotifyControlMessage(
                    appCtx,
                    httpClient,
                    conversationId,
                    buildNotifyAckBody(safeStatus, mode, durationSec, pingId, diagJson),
                    "whisper-nack-$pingId-$safeStatus",
                    "call",
                )
            }
        }
        return shouldAck
    }

    fun dismissActiveNotifyNowAlert(context: Context, conversationId: String, pingId: String): Boolean {
        return completeNotifyNowAlert(
            context,
            conversationId,
            pingId,
            activeNotifyNowMode,
            activeNotifyNowDurationSec,
            "dismissed",
        )
    }

    private fun startFallbackAlarmMedia(appCtx: Context, mode: String) {
        if (activeNotifyNowEnded || activeNotifyNowActivityActive) return
        when (mode) {
            "sound" -> {
                runCatching {
                    val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    if (uri != null) {
                        val mp = MediaPlayer().apply {
                            setAudioAttributes(
                                AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ALARM)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                    .build(),
                            )
                            setDataSource(appCtx, uri)
                            isLooping = true
                            prepare()
                            start()
                        }
                        activeNotifyNowPlayer = mp
                    }
                }
            }
            "vibrate" -> {
                runCatching {
                    val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        (appCtx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
                    } else {
                        @Suppress("DEPRECATION")
                        appCtx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                    }
                    if (vib != null && vib.hasVibrator()) {
                        activeNotifyNowVibrator = vib
                        val pattern = longArrayOf(0, 650, 350, 650, 350)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            vib.vibrate(VibrationEffect.createWaveform(pattern, 0))
                        } else {
                            @Suppress("DEPRECATION")
                            vib.vibrate(pattern, 0)
                        }
                    }
                }
            }
        }
    }

    private fun appendDiagStep(steps: JSONArray, step: String, status: String, detail: String) {
        runCatching {
            steps.put(
                JSONObject()
                    .put("step", step)
                    .put("status", status)
                    .put("detail", detail),
            )
        }
    }

    fun triggerNotifyNowAlert(
        context: Context,
        conversationId: String,
        senderId: String,
        senderName: String,
        pingId: String,
        durationSec: Int = 5,
    ): String {
        val appCtx = context.applicationContext
        val safeDurationSec = durationSec.coerceIn(5, 60)
        val durationMs = safeDurationSec * 1000L
        val steps = JSONArray()

        val ringerRes = runCatching {
            val am = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            am?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL
        }
        val ringerMode = ringerRes.getOrDefault(AudioManager.RINGER_MODE_NORMAL)
        val mode = when (ringerMode) {
            AudioManager.RINGER_MODE_NORMAL -> "sound"
            AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
            else -> "silent"
        }
        appendDiagStep(
            steps,
            "ringer_check",
            if (ringerRes.isSuccess) "ok" else "err",
            if (ringerRes.isSuccess) "mode=$mode (raw=$ringerMode)" else (ringerRes.exceptionOrNull()?.message ?: "failed"),
        )

        synchronized(this) {
            activeNotifyNowPingId = pingId
            activeNotifyNowConvId = conversationId
            activeNotifyNowMode = mode
            activeNotifyNowDurationSec = safeDurationSec
            activeNotifyNowEnded = false
            activeNotifyNowActivityActive = false
        }

        mainHandler.post {
            stopNotifyNowAlert()
            val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm != null) {
                runCatching {
                    val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "whisper:notify_now_alert")
                    wl.setReferenceCounted(false)
                    wl.acquire(durationMs + 5_000L)
                    activeNotifyNowWakeLock = wl
                }
            }
            val fallbackTask = Runnable { startFallbackAlarmMedia(appCtx, mode) }
            notifyNowFallbackTask = fallbackTask
            mainHandler.postDelayed(fallbackTask, 450L)

            val stopTask = Runnable {
                completeNotifyNowAlert(appCtx, conversationId, pingId, mode, safeDurationSec, "ended")
            }
            notifyNowStopTask = stopTask
            mainHandler.postDelayed(stopTask, durationMs)
        }
        appendDiagStep(steps, "wakelock_timer", "ok", "scheduled ${safeDurationSec}s")

        val cleanSender = senderName.ifBlank { "Whisper" }
        ensureChannels(appCtx)
        val notifId = ("notify_now_$conversationId").hashCode()
        val fullScreenIntent = Intent(appCtx, IncomingCallActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_CHAT_ID, conversationId)
            putExtra(IncomingCallActivity.EXTRA_CALLER_NAME, cleanSender)
            putExtra(IncomingCallActivity.EXTRA_IS_NOTIFY_NOW, true)
            putExtra(IncomingCallActivity.EXTRA_PING_ID, pingId)
            putExtra(IncomingCallActivity.EXTRA_DURATION_SEC, safeDurationSec)
            putExtra(IncomingCallActivity.EXTRA_ALERT_MODE, mode)
        }
        val fullScreenPending = PendingIntent.getActivity(
            appCtx,
            notifId + 19,
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val dismissIntent = Intent(appCtx, NotificationActionReceiver::class.java).apply {
            action = NotificationActionReceiver.ACTION_DISMISS_NOTIFY_NOW
            putExtra(EXTRA_CHAT_ID, conversationId)
            putExtra(EXTRA_SENDER_ID, senderId)
            putExtra(EXTRA_PING_ID, pingId)
            putExtra(EXTRA_ALERT_MODE, mode)
            putExtra(EXTRA_DURATION_SEC, safeDurationSec)
        }
        val dismissPi = PendingIntent.getBroadcast(
            appCtx,
            notifId + 17,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val hasPerm = isPermissionGranted(appCtx)
        if (hasPerm) {
            val notif = NotificationCompat.Builder(appCtx, CHANNEL_CALLS_ALARM)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(cleanSender)
                .setContentText("Alerting you for ${safeDurationSec}s")
                .setSilent(true)
                .setOngoing(true)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setFullScreenIntent(fullScreenPending, true)
                .setContentIntent(fullScreenPending)
                .addAction(0, "Dismiss notification", dismissPi)
                .build()
            val notifRes = runCatching {
                NotificationManagerCompat.from(appCtx).notify(notifId, notif)
            }
            appendDiagStep(
                steps,
                "call_notif_post",
                if (notifRes.isSuccess) "ok" else "err",
                if (notifRes.isSuccess) "posted id=$notifId" else (notifRes.exceptionOrNull()?.message ?: "notify failed"),
            )
        } else {
            appendDiagStep(steps, "call_notif_post", "skip", "POST_NOTIFICATIONS denied")
        }
        val actRes = runCatching { appCtx.startActivity(fullScreenIntent) }
        appendDiagStep(
            steps,
            "start_call_activity",
            if (actRes.isSuccess) "ok" else "err",
            if (actRes.isSuccess) "started" else (actRes.exceptionOrNull()?.message ?: "blocked"),
        )
        activeNotifyNowDiagJson = runCatching {
            JSONObject()
                .put("platform", "android")
                .put("foreground", MainActivity.isAppInForeground)
                .put("notifPerm", hasPerm)
                .put("steps", steps)
                .toString()
        }.getOrDefault("")
        return mode
    }

    fun isNotifyControlBody(raw: String?): Boolean {
        val clean = raw?.trim().orEmpty()
        return clean.startsWith(NOTIFY_NOW_PREFIX) || clean.startsWith(NOTIFY_ACK_PREFIX)
    }

    fun parseNotifyNowBody(raw: String?): Pair<Int, String>? {
        val clean = raw?.trim().orEmpty()
        if (!clean.startsWith(NOTIFY_NOW_PREFIX)) return null
        val parts = clean.removePrefix(NOTIFY_NOW_PREFIX).split('|')
        if (parts.size < 2) return null
        val dur = (parts[0].toIntOrNull() ?: 5).coerceIn(5, 60)
        val pingId = parts[1].trim()
        if (pingId.isEmpty()) return null
        return dur to pingId
    }

    fun parseNotifyAckBody(raw: String?): NotifyAckPayload? {
        val clean = raw?.trim().orEmpty()
        if (!clean.startsWith(NOTIFY_ACK_PREFIX)) return null
        val parts = clean.removePrefix(NOTIFY_ACK_PREFIX).split('|')
        if (parts.size < 4) return null
        val status = when (parts[0].trim()) {
            "ended", "dismissed" -> parts[0].trim()
            else -> "started"
        }
        val mode = when (parts[1].trim()) {
            "vibrate", "silent" -> parts[1].trim()
            else -> "sound"
        }
        val dur = (parts[2].toIntOrNull() ?: 5).coerceIn(5, 60)
        val pingId = parts[3].trim()
        if (pingId.isEmpty()) return null
        return NotifyAckPayload(status, mode, dur, pingId)
    }

    fun buildNotifyAckBody(
        status: String,
        mode: String,
        durationSec: Int,
        pingId: String,
        diagJson: String = "",
    ): String {
        val safeStatus = if (status == "ended" || status == "dismissed") status else "started"
        val safeMode = if (mode == "vibrate" || mode == "silent") mode else "sound"
        val safeDur = durationSec.coerceIn(5, 60)
        val base = "$NOTIFY_ACK_PREFIX$safeStatus|$safeMode|$safeDur|$pingId"
        return if (diagJson.isNotBlank()) "$base|$diagJson" else base
    }

    fun isRecentNotifyIso(iso: String?, maxAgeMs: Long = 90_000L): Boolean {
        val raw = iso?.trim().orEmpty()
        if (raw.isEmpty()) return false
        return try {
            val normalized = raw.replace(Regex("\\.\\d+"), "").replace("+00:00", "Z")
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
            fmt.timeZone = TimeZone.getTimeZone("UTC")
            val ts = fmt.parse(normalized)?.time ?: return false
            (System.currentTimeMillis() - ts) in -30_000L..maxAgeMs
        } catch (_: Exception) {
            false
        }
    }

    fun claimNotifyPing(pingId: String): Boolean {
        if (pingId.isBlank()) return false
        synchronized(seenNotifyPingIds) {
            if (!seenNotifyPingIds.add(pingId)) return false
            while (seenNotifyPingIds.size > 100) {
                val oldest = seenNotifyPingIds.firstOrNull() ?: break
                seenNotifyPingIds.remove(oldest)
            }
            return true
        }
    }

    fun showNotifyAckToastOnce(context: Context, pingId: String, status: String, message: String) {
        if (pingId.isNotBlank()) {
            val key = "$pingId:$status"
            synchronized(seenNotifyAckKeys) {
                if (!seenNotifyAckKeys.add(key)) return
                while (seenNotifyAckKeys.size > 100) {
                    val oldest = seenNotifyAckKeys.firstOrNull() ?: break
                    seenNotifyAckKeys.remove(oldest)
                }
            }
        }
        showNativeToast(context, message)
    }

    fun handleIncomingNotifyNow(
        context: Context,
        http: OkHttpClient,
        conversationId: String,
        senderName: String,
        durationSec: Int,
        pingId: String,
    ) {
        if (!claimNotifyPing(pingId)) return
        val appCtx = context.applicationContext
        val safeDur = durationSec.coerceIn(5, 60)
        val resolvedMode = triggerNotifyNowAlert(
            context = appCtx,
            conversationId = conversationId,
            senderId = "",
            senderName = senderName,
            pingId = pingId,
            durationSec = safeDur,
        )
        if (conversationId.isNotBlank() && pingId.isNotBlank()) {
            val diagJson = activeNotifyNowDiagJson
            ioPool.execute {
                SessionStore.sendNotifyControlMessage(
                    appCtx,
                    http,
                    conversationId,
                    buildNotifyAckBody("started", resolvedMode, safeDur, pingId, diagJson),
                    "whisper-nack-$pingId-started",
                    "call",
                )
            }
        }
    }

    fun formatNotifyNowAckMessage(
        receiverName: String,
        mode: String,
        status: String = "started",
        durationSec: Int = 5,
    ): String {
        val cleanName = receiverName.ifBlank { "Contact" }
        return when (status) {
            "dismissed" -> "$cleanName dismissed your alert"
            "ended" -> "Alert on $cleanName's phone ended"
            else -> when (mode) {
                "sound" -> "$cleanName's phone is ringing (${durationSec}s)"
                "vibrate" -> "$cleanName's phone is vibrating (${durationSec}s)"
                "silent" -> "$cleanName received alert (silent mode)"
                else -> "$cleanName is being notified now"
            }
        }
    }

    fun showColdStreakReminder(context: Context, unlitChats: List<Triple<String, String, Int>>) {
        if (unlitChats.isEmpty()) return
        ensureChannels(context)
        if (!isPermissionGranted(context)) return

        val first = unlitChats.first()
        val title = if (unlitChats.size == 1) {
            "Your streak is at risk!"
        } else {
            "Your streaks are at risk!"
        }
        val body = "Send a message and save your streak!!"

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (unlitChats.size == 1 && first.first.isNotBlank()) {
                putExtra(EXTRA_CHAT_ID, first.first)
            }
        }
        val pi = PendingIntent.getActivity(
            context,
            COLD_STREAK_NOTIF_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify(COLD_STREAK_NOTIF_ID, notif)
        }
    }

    private fun toSquareAdaptiveBitmap(src: Bitmap): Bitmap = centerCropSquare(src, 192)

    private fun toCircularBitmap(src: Bitmap): Bitmap {
        val size = 128
        val scaled = centerCropSquare(src, size)
        val output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val rect = Rect(0, 0, size, size)
        canvas.drawARGB(0, 0, 0, 0)
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint)
        paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN)
        canvas.drawBitmap(scaled, rect, rect, paint)
        return output
    }

    private fun downloadBitmap(url: String): Bitmap? {
        if (!url.startsWith("https://") && !url.startsWith("http://")) return null
        avatarCache[url]?.let { return it }
        return try {
            val req = Request.Builder().url(url).get().build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val bytes = resp.body?.bytes() ?: return null
                val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
                avatarCache[url] = decoded
                decoded
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun loadRawAvatarBitmap(context: Context, url: String, conversationId: String): Bitmap? {
        downloadBitmap(url)?.let { return it }
        if (conversationId.isNotBlank()) {
            val meta = SessionStore.getPeerMeta(context, conversationId)
            if (meta.avatar.isNotBlank() && meta.avatar != url) {
                downloadBitmap(meta.avatar)?.let { return it }
            }
            if (meta.avatarPath.isNotBlank()) {
                val freshUrl = SessionStore.resolveFreshAvatarUrl(context, httpClient, meta.avatarPath)
                if (!freshUrl.isNullOrBlank()) {
                    downloadBitmap(freshUrl)?.let { return it }
                }
            }
        }
        return null
    }
}
