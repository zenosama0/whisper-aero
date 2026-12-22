package com.whisperaero.app

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class CallForegroundService : Service() {

    companion object {
        private const val EXTRA_IS_VIDEO = "is_video"
        private const val CALL_SERVICE_NOTIF_ID = 7002
        @Volatile
        private var currentSpeakerEnabled: Boolean = false
        @Volatile
        private var activeInstance: CallForegroundService? = null

        fun setCallActive(context: Context, active: Boolean, isVideo: Boolean) {
            val intent = Intent(context, CallForegroundService::class.java).apply {
                putExtra(EXTRA_IS_VIDEO, isVideo)
            }
            if (active) {
                currentSpeakerEnabled = isVideo
                setSpeakerEnabled(context, isVideo)
                try {
                    ContextCompat.startForegroundService(context, intent)
                } catch (_: Exception) {
                }
            } else {
                currentSpeakerEnabled = false
                resetAudioRoute(context)
                context.stopService(intent)
            }
        }

        fun setSpeakerEnabled(context: Context, enabled: Boolean) {
            currentSpeakerEnabled = enabled
            runCatching {
                val am = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                    ?: return@runCatching
                am.mode = AudioManager.MODE_IN_COMMUNICATION
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val targetType = if (enabled) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                    val dev = am.availableCommunicationDevices.firstOrNull { it.type == targetType }
                    if (dev != null) {
                        am.setCommunicationDevice(dev)
                    } else if (!enabled) {
                        am.clearCommunicationDevice()
                    }
                } else {
                    @Suppress("DEPRECATION")
                    am.isSpeakerphoneOn = enabled
                }
            }
            activeInstance?.let { svc ->
                svc.updateProximityWakeLock(!svc.lastIsVideo && !enabled)
            }
        }

        private fun resetAudioRoute(context: Context) {
            runCatching {
                val am = context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
                    ?: return@runCatching
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    am.clearCommunicationDevice()
                } else {
                    @Suppress("DEPRECATION")
                    am.isSpeakerphoneOn = false
                }
                am.mode = AudioManager.MODE_NORMAL
            }
        }
    }

    private var proximityLock: PowerManager.WakeLock? = null
    private var lastIsVideo: Boolean = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        activeInstance = this
        val isVideo = intent?.getBooleanExtra(EXTRA_IS_VIDEO, false) == true
        lastIsVideo = isVideo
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
        updateProximityWakeLock(!isVideo && !currentSpeakerEnabled)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (activeInstance === this) activeInstance = null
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
