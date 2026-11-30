package com.jantursky.streamtracktv.collector

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.jantursky.streamtracktv.core.aggregation.KeyCounter
import com.jantursky.streamtracktv.core.model.KeyBucket

/**
 * Broadcasts that mean pending key counts should reach the database now: the screen went off, or the clock or
 * the time zone changed. A TV in standby can be stopped before the 60 second timer runs again.
 */
internal val FLUSH_ACTIONS: Set<String> =
    setOf(Intent.ACTION_SCREEN_OFF, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_TIME_CHANGED)

/** Calls [onTrigger] for each flush broadcast and ignores everything else. */
internal class FlushReceiver(private val onTrigger: () -> Unit) : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action?.let { it in FLUSH_ACTIONS } == true) onTrigger()
    }
}

/** Hands the increments since the last flush to [sink], and nothing when there are none. */
internal class KeyFlusher(private val counter: KeyCounter, private val sink: suspend (List<KeyBucket>) -> Unit) {
    suspend fun flush() {
        val increments = counter.drain()
        if (increments.isNotEmpty()) sink(increments)
    }
}
