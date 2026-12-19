package com.jantursky.streamtracktv.core

import com.jantursky.streamtracktv.core.capture.CaptureGoalState
import com.jantursky.streamtracktv.core.capture.Foreground
import com.jantursky.streamtracktv.core.capture.SnapshotInputs
import com.jantursky.streamtracktv.core.capture.buildSnapshot
import com.jantursky.streamtracktv.core.insights.AppTime
import com.jantursky.streamtracktv.core.insights.DaySummary
import com.jantursky.streamtracktv.core.insights.Goal
import com.jantursky.streamtracktv.core.insights.GoalTarget
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/** The scenarios of the `capture-snapshot` spec: what a snapshot says about the app in front and the day. */
class CaptureSnapshotTest {
    private val netflix = "com.netflix.ninja"
    private val now = at("2026-12-07T20:00")

    private fun today(screenMin: Long = 180, appMin: Long = 90, keys: Long = 310) =
        DaySummary(
            day = LocalDate.parse("2026-12-07"),
            screenOnMs = screenMin * MINUTE,
            keyPresses = keys,
            keysByClass = emptyMap(),
            apps = listOf(AppTime(netflix, appMin * MINUTE), AppTime("com.other.app", 10 * MINUTE)),
            screenOnByHour = emptyList(),
            activeWindows = emptyList(),
        )

    private fun inputs(
        pkg: String? = netflix,
        excluded: Set<String> = emptySet(),
        sessionStart: Long? = now - 42 * MINUTE,
        day: DaySummary = today(),
        goals: List<Goal> = emptyList(),
    ) = SnapshotInputs(now, pkg, { if (it == netflix) "Netflix" else null }, excluded, sessionStart, day, goals)

    @Test
    fun `video app in front names the app and gives session and totals`() {
        val s = buildSnapshot(inputs())
        assertEquals(Foreground.App("Netflix", netflix), s.foreground)
        assertEquals(42 * MINUTE, s.sessionMs)
        assertEquals(90 * MINUTE, s.appTodayMs)
        assertEquals(180 * MINUTE, s.screenOnTodayMs)
        assertEquals(310, s.keyPressesToday)
        assertEquals(now, s.capturedAtMs)
    }

    @Test
    fun `excluded app has no name no package no time`() {
        val s = buildSnapshot(inputs(excluded = setOf(netflix)))
        assertEquals(Foreground.Excluded, s.foreground)
        assertEquals(0, s.sessionMs)
        assertEquals(0, s.appTodayMs)
        // The screen total is not about one app, so it stays.
        assertEquals(180 * MINUTE, s.screenOnTodayMs)
    }

    @Test
    fun `launcher in front is reported like any other app`() {
        val s = buildSnapshot(inputs(pkg = "com.google.android.tvlauncher", sessionStart = now - MINUTE))
        assertEquals(Foreground.App("com.google.android.tvlauncher", "com.google.android.tvlauncher"), s.foreground)
        assertEquals(MINUTE, s.sessionMs)
        assertEquals(0, s.appTodayMs)
    }

    @Test
    fun `no foreground app is reported as none`() {
        val s = buildSnapshot(inputs(pkg = null))
        assertNull(s.foreground)
        assertEquals(0, s.sessionMs)
    }

    @Test
    fun `unknown session start means no session time`() {
        assertEquals(0, buildSnapshot(inputs(sessionStart = null)).sessionMs)
    }

    @Test
    fun `a session start in the future never gives negative time and a huge one is capped`() {
        assertEquals(0, buildSnapshot(inputs(sessionStart = now + HOUR)).sessionMs)
        assertEquals(7L * 24 * HOUR, buildSnapshot(inputs(sessionStart = now - 30L * 24 * HOUR)).sessionMs)
    }

    @Test
    fun `goal state follows the screen limit`() {
        fun state(limitMin: Long) = buildSnapshot(inputs(goals = listOf(Goal(GoalTarget.ScreenTime, limitMin * MINUTE)))).goalState
        assertEquals(CaptureGoalState.NONE, buildSnapshot(inputs()).goalState)
        assertEquals(CaptureGoalState.UNDER, state(400))
        assertEquals(CaptureGoalState.NEAR, state(210))
        assertEquals(CaptureGoalState.REACHED, state(180))
        assertEquals(CaptureGoalState.REACHED, state(60))
    }

    @Test
    fun `an app limit alone does not make a screen goal`() {
        val appOnly = listOf(Goal(GoalTarget.App(netflix), 30 * MINUTE))
        assertEquals(CaptureGoalState.NONE, buildSnapshot(inputs(goals = appOnly)).goalState)
    }

    @Test
    fun `goal figures are carried with the state`() {
        val s = buildSnapshot(inputs(goals = listOf(Goal(GoalTarget.ScreenTime, 210 * MINUTE))))
        assertEquals(180 * MINUTE, s.goalUsedMs)
        assertEquals(210 * MINUTE, s.goalLimitMs)
        assertIs<Foreground.App>(s.foreground)
    }

    @Test
    fun `totals are kept inside a day and the key count inside the wire limit`() {
        val s = buildSnapshot(inputs(day = today(screenMin = 40 * 60, keys = 5_000_000)))
        assertEquals(24 * HOUR, s.screenOnTodayMs)
        assertEquals(1_000_000, s.keyPressesToday)
    }
}
