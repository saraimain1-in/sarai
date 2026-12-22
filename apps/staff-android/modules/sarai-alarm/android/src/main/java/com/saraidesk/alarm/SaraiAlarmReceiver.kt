package com.saraidesk.alarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class SaraiAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      SaraiAlarmConstants.ACTION_STOP_ALARM -> {
        val stopIntent = Intent(context, SaraiAlarmForegroundService::class.java).apply {
          action = SaraiAlarmConstants.ACTION_STOP_ALARM
        }
        context.stopService(stopIntent)
      }

      SaraiAlarmConstants.ACTION_TRIGGER_SCHEDULED_ALARM -> {
        val serviceIntent = Intent(context, SaraiAlarmForegroundService::class.java).apply {
          action = SaraiAlarmConstants.ACTION_START_ALARM
          putExtra(
            SaraiAlarmConstants.EXTRA_CHANNEL,
            intent.getStringExtra(SaraiAlarmConstants.EXTRA_CHANNEL)
              ?: SaraiAlarmConstants.LOGICAL_ORDERS_URGENT
          )
          putExtra(
            SaraiAlarmConstants.EXTRA_TITLE,
            intent.getStringExtra(SaraiAlarmConstants.EXTRA_TITLE)
              ?: "Scheduled Lock-Screen Ring"
          )
          putExtra(
            SaraiAlarmConstants.EXTRA_SUBTITLE,
            intent.getStringExtra(SaraiAlarmConstants.EXTRA_SUBTITLE)
              ?: "Hardware wake test fired"
          )
          putExtra(
            SaraiAlarmConstants.EXTRA_ROOM_LABEL,
            intent.getStringExtra(SaraiAlarmConstants.EXTRA_ROOM_LABEL) ?: "104"
          )
          putExtra(
            SaraiAlarmConstants.EXTRA_ORDER_ID,
            intent.getStringExtra(SaraiAlarmConstants.EXTRA_ORDER_ID) ?: "lock-test"
          )
        }
        ContextCompat.startForegroundService(context, serviceIntent)
      }
    }
  }
}
