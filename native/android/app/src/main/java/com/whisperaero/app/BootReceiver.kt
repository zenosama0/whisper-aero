package com.whisperaero.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            WhisperSyncService.syncState(context)
            WhisperSyncWorker.schedule(context)
            WhisperSyncWorker.enqueueNow(context)
            StreakReminderReceiver.scheduleNext11Pm(context)
        }
    }
}
