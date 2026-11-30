package com.jantursky.streamtracktv.core

import com.jantursky.streamtracktv.core.aggregation.MAX_BACKFILL_DAYS
import com.jantursky.streamtracktv.core.aggregation.collectionWindow
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

class CollectionWindowTest {
    private val zone = ZoneId.of("Europe/Bratislava")

    private fun at(local: String) =
        LocalDateTime
            .parse(local)
            .atZone(zone)
            .toInstant()
            .toEpochMilli()

    private val now = at("2026-11-10T09:00")

    @Test
    fun `first run starts at the beginning of yesterday`() {
        assertEquals(at("2026-11-09T00:00"), collectionWindow(now, zone).startMs)
    }

    @Test
    fun `no gap since the last collection still reaches back to yesterday`() {
        assertEquals(at("2026-11-09T00:00"), collectionWindow(now, zone, lastCollectedAtMs = at("2026-11-10T08:00")).startMs)
    }

    @Test
    fun `a gap of three days also fills the day before the last collection`() {
        // Last collected on 7 Nov, so 6 Nov is refilled as well as everything since.
        assertEquals(at("2026-11-06T00:00"), collectionWindow(now, zone, lastCollectedAtMs = at("2026-11-07T10:00")).startMs)
    }

    @Test
    fun `a gap of thirty days is capped at seven days back`() {
        assertEquals(at("2026-11-03T00:00"), collectionWindow(now, zone, lastCollectedAtMs = at("2026-10-11T10:00")).startMs)
        assertEquals(MAX_BACKFILL_DAYS, 7L)
    }

    @Test
    fun `the window always ends now`() {
        assertEquals(now, collectionWindow(now, zone, lastCollectedAtMs = at("2026-11-01T10:00")).endMs)
    }
}
