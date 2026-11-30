package com.jantursky.streamtracktv.core.aggregation

import com.jantursky.streamtracktv.core.model.BucketSet
import com.jantursky.streamtracktv.core.model.ScreenBucket
import com.jantursky.streamtracktv.core.model.TimeInterval
import com.jantursky.streamtracktv.core.model.UsageBucket
import com.jantursky.streamtracktv.core.wire.isValidPackageName
import java.time.LocalDate
import java.time.ZoneId

/**
 * Turns the usage events of `[fromMs, toMs)` into absolute hourly buckets.
 *
 * [events] should start a few hours before [fromMs] so sessions that began earlier are known; only
 * the part inside the window is counted. Packages in [excluded] and names the server would reject are
 * dropped. Every bucket is a complete value for its hour, so writing it twice changes nothing.
 */
public fun bucketsFromEvents(
    events: List<DeviceEvent>,
    fromMs: Long,
    toMs: Long,
    zone: ZoneId,
    excluded: Set<String>,
): BucketSet {
    val lookbackStart = minOf(fromMs, events.minOfOrNull { it.timeMs } ?: fromMs)
    val sessions = foregroundSessions(events, toMs)
    val usage =
        sessions
            .filter { it.packageName !in excluded && isValidPackageName(it.packageName) }
            .groupBy({ it.packageName }, { it.interval.clip(fromMs, toMs) })
            .flatMap { (pkg, intervals) ->
                sumBySlot(intervals.filterNotNull(), zone).map { (slot, ms) -> UsageBucket(slot, pkg, ms) }
            }
    val screen =
        screenOnIntervals(events, lookbackStart, toMs, sessions)
            .mapNotNull { it.clip(fromMs, toMs) }
            .let { sumBySlot(it, zone) }
            .map { (slot, ms) -> ScreenBucket(slot, ms) }
    return BucketSet(usage = usage.sortedBy { it.slot }, screen = screen.sortedBy { it.slot })
}

/** Longest catch-up a collection may reach back, which is about what the system keeps usage events for. */
public const val MAX_BACKFILL_DAYS: Long = 7

/**
 * Window for one collection run, from [nowMs] back to the first day that is not yet stored.
 *
 * Without [lastCollectedAtMs] (the first run) it starts at the beginning of yesterday. With it, it starts the day
 * before the last successful collection, so a gap of days is filled, but never later than yesterday and never
 * earlier than [MAX_BACKFILL_DAYS] days back.
 */
public fun collectionWindow(nowMs: Long, zone: ZoneId, lastCollectedAtMs: Long? = null): TimeInterval {
    val today = localDate(nowMs, zone)
    val yesterday = today.minusDays(1)
    val fromDay =
        if (lastCollectedAtMs == null) {
            yesterday
        } else {
            val sinceLast = localDate(lastCollectedAtMs, zone).minusDays(1)
            minOf(yesterday, maxOf(sinceLast, today.minusDays(MAX_BACKFILL_DAYS)))
        }
    return TimeInterval(fromDay.atStartOfDay(zone).toInstant().toEpochMilli(), nowMs)
}

/** The calendar day of [ms] in [zone]. */
public fun localDate(ms: Long, zone: ZoneId): LocalDate =
    java.time.Instant
        .ofEpochMilli(ms)
        .atZone(zone)
        .toLocalDate()
