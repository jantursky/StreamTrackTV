package com.jantursky.streamtracktv.collector

import com.jantursky.streamtracktv.core.aggregation.MAX_BACKFILL_DAYS
import com.jantursky.streamtracktv.core.aggregation.bucketsFromEvents
import com.jantursky.streamtracktv.core.aggregation.collectionWindow
import com.jantursky.streamtracktv.core.aggregation.localDate
import com.jantursky.streamtracktv.core.model.BucketSet
import com.jantursky.streamtracktv.core.model.TimeInterval
import com.jantursky.streamtracktv.data.UsageRepository
import com.jantursky.streamtracktv.data.settings.SettingsRepository
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.ZoneId

/**
 * Recomputes the foreground and screen-on buckets from the usage events and stores them as absolute values.
 * The window starts at the first day not yet stored (see [collectionWindow]), so a few days off are filled in.
 * When the time zone changed since the last collection, the days the old zone filed are removed and collected
 * again in the new zone, so no hour is counted twice. Running it often is cheap and safe.
 */
class UsageCollector(
    private val source: UsageEventSource,
    private val repository: UsageRepository,
    private val settings: SettingsRepository,
    private val catalog: AppCatalog,
    private val now: () -> Long = System::currentTimeMillis,
    private val zone: () -> ZoneId = ZoneId::systemDefault,
) {
    private val mutex = Mutex()

    suspend fun collect(): BucketSet =
        mutex.withLock {
            val nowMs = now()
            val zone = zone()
            val state = settings.current()
            val lastAt = state.lastCollectedAtMs
            val oldZone = state.lastCollectedZone?.let { runCatching { ZoneId.of(it) }.getOrNull() }
            val zoneChanged = lastAt != null && oldZone != null && oldZone != zone
            val window =
                if (zoneChanged) {
                    zoneChangeWindow(nowMs, zone, lastAt, oldZone)
                } else {
                    collectionWindow(nowMs, zone, lastAt)
                }
            val events = source.events(window.startMs - LOOKBACK_MS, nowMs)
            val buckets = bucketsFromEvents(events, window.startMs, nowMs, zone, settings.current().excludedPackages)
            if (zoneChanged) repository.deleteDays(localDate(window.startMs, zone), localDate(nowMs, zone))
            repository.record(buckets)
            val labels =
                buckets.usage
                    .map { it.packageName }
                    .distinct()
                    .mapNotNull { pkg -> catalog.label(pkg)?.let { pkg to it } }
                    .toMap()
            if (labels.isNotEmpty()) repository.saveLabels(labels)
            settings.recordCollection(nowMs, zone.id)
            buckets
        }

    /**
     * After a zone change the old zone may have filed hours on the days at the edge of the window, so the window
     * starts at the earlier of the normal start and the day before the last collection in the old zone, but never
     * more than [MAX_BACKFILL_DAYS] days back. Everything from that day on is removed and collected again.
     */
    private fun zoneChangeWindow(nowMs: Long, zone: ZoneId, lastAt: Long, oldZone: ZoneId): TimeInterval {
        val normal = collectionWindow(nowMs, zone, lastAt)
        val today = localDate(nowMs, zone)
        val earliest = minOf(localDate(normal.startMs, zone), localDate(lastAt, oldZone).minusDays(1))
        val from = maxOf(earliest, today.minusDays(MAX_BACKFILL_DAYS))
        return TimeInterval(from.atStartOfDay(zone).toInstant().toEpochMilli(), nowMs)
    }

    private companion object {
        /** Events this far before the window tell which app was already open when it started. */
        const val LOOKBACK_MS = 6 * 60 * 60_000L
    }
}
