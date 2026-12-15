package com.whisperaero.app

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class CallForegroundService : Service() {

    companion object {
        private const val EXTRA_IS_VIDEO = "is_video"
        private const val CALL_SERVICE_NOTIF_ID = 7002

        fun setCallActive(context: Context, active: Boolean, isVideo: Boolean) {
            val intent = Intent(context, CallForegroundService::class.java).apply {
                putExtra(EXTRA_IS_VIDEO, isVideo)
            }
            if (active) {
                try {
                    ContextCompat.startForegroundService(context, intent)
                } catch (_: Exception) {
                }
            } else {
                context.stopService(intent)
            }
        }
    }

    private var proximityLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val isVideo = intent?.getBooleanExtra(EXTRA_IS_VIDEO, false) == true
        val notif = buildCallNotification(isVideo)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            startForeground(
                CALL_SERVICE_NOTIF_ID,
                notif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
            )
        } else {
            startForeground(CALL_SERVICE_NOTIF_ID, notif)
        }
        updateProximityWakeLock(!isVideo)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        releaseProximityWakeLock()
        super.onDestroy()
    }

    private fun buildCallNotification(isVideo: Boolean): Notification {
        NotificationHelper.ensureChannels(this)
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            CALL_SERVICE_NOTIF_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, NotificationHelper.CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(if (isVideo) "Video call in progress" else "Voice call in progress")
            .setContentText("Tap to return to Whisper")
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(pi)
            .build()
    }

    private fun updateProximityWakeLock(enable: Boolean) {
        if (!enable) {
            releaseProximityWakeLock()
            return
        }
        if (proximityLock?.isHeld == true) return
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) {
                val lock = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Whisper:CallProximity")
                lock.setReferenceCounted(false)
                lock.acquire(4 * 60 * 60 * 1000L)
                proximityLock = lock
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseProximityWakeLock() {
        try {
            if (proximityLock?.isHeld == true) {
                proximityLock?.release()
            }
        } catch (_: Exception) {
        }
        proximityLock = null
    }
}
