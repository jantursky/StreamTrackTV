package com.jantursky.streamtracktv.collector

import com.jantursky.streamtracktv.core.aggregation.foregroundSessions
import com.jantursky.streamtracktv.core.aggregation.localDate
import com.jantursky.streamtracktv.core.capture.SnapshotInputs
import com.jantursky.streamtracktv.core.insights.summarizeDay
import com.jantursky.streamtracktv.data.UsageRepository
import com.jantursky.streamtracktv.data.settings.SettingsRepository
import kotlinx.coroutines.flow.first
import java.time.ZoneId

/** How far back the usage events are read to find what is in front now: a session older than this is not "now". */
private const val LOOKBACK_MS = 6L * 60 * 60 * 1000

/**
 * Gathers what a capture snapshot is made from: the app in front and since when (from the usage events), the
 * day's totals (from the stored buckets) and the limits that apply today.
 */
class ForegroundProbe(
    private val events: UsageEventSource,
    private val repository: UsageRepository,
    private val settings: SettingsRepository,
    private val catalog: AppCatalog,
    private val zone: () -> ZoneId = ZoneId::systemDefault,
) {
    suspend fun inputs(nowMs: Long): SnapshotInputs {
        val zone = zone()
        val today = localDate(nowMs, zone)
        val state = settings.current()
        val open =
            foregroundSessions(events.events(nowMs - LOOKBACK_MS, nowMs), nowMs)
                .lastOrNull { it.interval.endMs >= nowMs }
        return SnapshotInputs(
            nowMs = nowMs,
            foregroundPackage = open?.packageName,
            label = { catalog.label(it) },
            excludedPackages = state.excludedPackages,
            sessionStartMs = open?.interval?.startMs,
            today = summarizeDay(today, repository.observeDays(today, today).first()),
            goals = state.goalsFor(today),
        )
    }
}
