package com.jantursky.streamtracktv.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/** `sent` is cleared whenever the value changes, so the next sync uploads the new absolute value. */
@Entity(tableName = "usage_buckets", primaryKeys = ["day", "hour", "packageName"], indices = [Index(value = ["sent"])])
data class UsageBucketEntity(
    val day: String,
    val hour: Int,
    val packageName: String,
    val foregroundMs: Long,
    val sent: Boolean = false,
)

@Entity(tableName = "key_buckets", primaryKeys = ["day", "hour", "keyClass"], indices = [Index(value = ["sent"])])
data class KeyBucketEntity(
    val day: String,
    val hour: Int,
    val keyClass: String,
    val count: Long,
    val sent: Boolean = false,
)

@Entity(tableName = "screen_buckets", primaryKeys = ["day", "hour"], indices = [Index(value = ["sent"])])
data class ScreenBucketEntity(
    val day: String,
    val hour: Int,
    val screenOnMs: Long,
    val sent: Boolean = false,
)

/** Last known display name of an app, kept so labels survive an uninstall. */
@Entity(tableName = "app_labels")
data class AppLabelEntity(
    @PrimaryKey val packageName: String,
    val label: String,
)

/** One security event; `id` keeps the order they happened in, `sent` is set once the server accepted it. */
@Entity(tableName = "security_events", indices = [Index(value = ["sent", "id"])])
data class SecurityEventEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val eventId: String,
    val type: String,
    val atMs: Long,
    val value: Int?,
    val sent: Boolean = false,
)
