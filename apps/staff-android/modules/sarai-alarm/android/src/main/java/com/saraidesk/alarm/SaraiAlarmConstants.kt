package com.saraidesk.alarm

object SaraiAlarmConstants {
  const val CHANNEL_ORDERS_URGENT = "orders_urgent_v1"
  const val CHANNEL_OWNER_TRIPWIRE = "owner_tripwire_v1"

  const val LOGICAL_ORDERS_URGENT = "orders_urgent"
  const val LOGICAL_OWNER_TRIPWIRE = "owner_tripwire"

  const val SOUND_ORDERS_URGENT = "orders_urgent_chime"
  const val SOUND_OWNER_TRIPWIRE = "owner_tripwire_chime"

  const val ACTION_START_ALARM = "com.saraidesk.alarm.ACTION_START_ALARM"
  const val ACTION_STOP_ALARM = "com.saraidesk.alarm.ACTION_STOP_ALARM"
  const val ACTION_TRIGGER_SCHEDULED_ALARM = "com.saraidesk.alarm.ACTION_TRIGGER_SCHEDULED_ALARM"

  const val EXTRA_CHANNEL = "channel"
  const val EXTRA_TITLE = "title"
  const val EXTRA_SUBTITLE = "subtitle"
  const val EXTRA_ROOM_LABEL = "roomLabel"
  const val EXTRA_ORDER_ID = "orderId"
  const val EXTRA_HOTEL_ID = "hotelId"
  const val EXTRA_ALERT_ID = "alertId"

  const val NOTIFICATION_ID = 9401
  const val SCHEDULED_REQUEST_CODE = 9402
  const val MAX_RING_DURATION_MS = 60_000L

  fun notificationChannelId(logicalChannel: String): String =
    if (logicalChannel == LOGICAL_OWNER_TRIPWIRE || logicalChannel == CHANNEL_OWNER_TRIPWIRE) {
      CHANNEL_OWNER_TRIPWIRE
    } else {
      CHANNEL_ORDERS_URGENT
    }

  fun rawSoundName(logicalChannel: String): String =
    if (logicalChannel == LOGICAL_OWNER_TRIPWIRE || logicalChannel == CHANNEL_OWNER_TRIPWIRE) {
      SOUND_OWNER_TRIPWIRE
    } else {
      SOUND_ORDERS_URGENT
    }
}
