package com.whisperaero.app

import android.content.Context
import android.os.PowerManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class WhisperFirebaseMessagingService : FirebaseMessagingService() {

    companion object {
        private val http = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .build()
    }

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        SessionStore.saveFcmToken(this, token)
        Thread {
            SessionStore.syncFcmTokenToServer(this, http, token)
        }.start()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        if (data.isEmpty()) return

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "whisper:fcm_delivery")
        wakeLock.setReferenceCounted(false)
        wakeLock.acquire(10_000L)

        try {
            val type = data["type"] ?: "message"
            val convId = data["conversationId"] ?: ""
            val meta = if (convId.isNotBlank()) SessionStore.getPeerMeta(this, convId) else null
            val title = (meta?.name?.takeIf { it.isNotBlank() && it != "Whisper" }
                ?: data["senderName"]
                ?: data["title"]
                ?: "Whisper")
            val icon = meta?.avatar?.takeIf { it.isNotBlank() } ?: (data["icon"] ?: "")

            // Advance sync watermark so WorkManager does not replay this notification hours later.
            SessionStore.touchLastSeenNow(this)

            val body = data["body"] ?: "New message"
            NotificationHelper.parseNotifyNowBody(body)?.let { (durationSec, pingId) ->
                NotificationHelper.handleIncomingNotifyNow(
                    context = this,
                    http = http,
                    conversationId = convId,
                    senderName = title,
                    durationSec = durationSec,
                    pingId = pingId,
                )
                return
            }
            NotificationHelper.parseNotifyAckBody(body)?.let { ack ->
                NotificationHelper.showNotifyAckToastOnce(
                    this,
                    ack.pingId,
                    ack.status,
                    NotificationHelper.formatNotifyNowAckMessage(title, ack.mode, ack.status, ack.durationSec),
                )
                return
            }

            if (type == "call") {
                NotificationHelper.showIncomingCallAlarm(
                    context = this,
                    conversationId = convId,
                    callerName = title,
                    iconUrl = icon,
                    blocking = true,
                )
                return
            }

            if (MainActivity.isAppInForeground) return
            if (convId.isNotBlank() && meta?.muted == true) return

            val tag = data["tag"] ?: if (convId.isNotBlank()) "whisper-msg-$convId" else "whisper"
            val msgId = data["messageId"] ?: (data["sentAt"] ?: "")

            NotificationHelper.show(
                context = this,
                conversationId = convId,
                title = title,
                body = body,
                iconUrl = icon,
                tag = tag,
                messageId = msgId,
                blocking = true,
            )
        } finally {
            if (wakeLock.isHeld) {
                runCatching { wakeLock.release() }
            }
        }
    }
}
