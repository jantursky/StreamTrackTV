package com.jantursky.streamtracktv.ui

import com.jantursky.streamtracktv.ui.dashboard.CollectThrottle
import kotlin.test.Test
import kotlin.test.assertEquals

class CollectThrottleTest {
    private var now = 0L
    private val throttle = CollectThrottle(minIntervalMs = 60_000) { now }

    @Test
    fun `two resumes within a minute collect once`() {
        now = 1_000
        assertEquals(true, throttle.tryStart())
        now = 1_000 + 59_000
        assertEquals(false, throttle.tryStart())
    }

    @Test
    fun `a resume after five minutes collects again`() {
        now = 1_000
        throttle.tryStart()
        now = 1_000 + 5 * 60_000
        assertEquals(true, throttle.tryStart())
    }

    @Test
    fun `a refused resume does not restart the minute`() {
        now = 0
        throttle.tryStart()
        now = 30_000
        throttle.tryStart()
        now = 60_000
        assertEquals(true, throttle.tryStart(), "The minute counts from the collection that started, not from the refusal")
    }

    @Test
    fun `a clock that moved backwards does not block collection`() {
        now = 10_000_000
        throttle.tryStart()
        now = 5_000
        assertEquals(true, throttle.tryStart())
    }
}
