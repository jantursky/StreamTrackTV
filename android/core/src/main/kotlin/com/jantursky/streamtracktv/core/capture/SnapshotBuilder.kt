package com.jantursky.streamtracktv.core.capture

import com.jantursky.streamtracktv.core.insights.DaySummary
import com.jantursky.streamtracktv.core.insights.Goal
import com.jantursky.streamtracktv.core.insights.GoalState
import com.jantursky.streamtracktv.core.insights.GoalTarget
import com.jantursky.streamtracktv.core.insights.evaluateGoals

/** Everything a snapshot is made from, gathered by the collector and kept free of Android types. */
public data class SnapshotInputs(
    val nowMs: Long,
    /** The package in front, or null when it is not known. */
    val foregroundPackage: String?,
    /** The label of a package as the TV shows it; null when it has none. */
    val label: (String) -> String?,
    val excludedPackages: Set<String>,
    /** When [foregroundPackage] came to the front, or null when unknown. */
    val sessionStartMs: Long?,
    /** Today's totals on the TV's local calendar. */
    val today: DaySummary,
    /** The limits that apply today. */
    val goals: List<Goal>,
)

/** Longest single stretch a snapshot reports: more than a day in front is not believable and not wanted. */
private const val MAX_SESSION_MS = 7L * 24 * 60 * 60 * 1000
private const val DAY_MS = 24L * 60 * 60 * 1000
private const val MAX_KEY_PRESSES = 1_000_000L

/**
 * Builds the snapshot the owner sees. An excluded app is reported as excluded, with no name and no package, and
 * its time is not reported either, so the owner's choice to leave an app out of tracking holds here too.
 */
public fun buildSnapshot(input: SnapshotInputs): CaptureSnapshot {
    val pkg = input.foregroundPackage
    val tracked = pkg != null && pkg !in input.excludedPackages
    val appToday =
        if (tracked) {
            input.today.apps
                .firstOrNull { it.packageName == pkg }
                ?.foregroundMs ?: 0L
        } else {
            0L
        }
    val screenGoal = evaluateGoals(input.goals, input.today).firstOrNull { it.goal.target == GoalTarget.ScreenTime }
    return CaptureSnapshot(
        capturedAtMs = input.nowMs,
        foreground = foregroundOf(input),
        sessionMs = sessionOf(input, tracked),
        appTodayMs = appToday.coerceIn(0, DAY_MS),
        screenOnTodayMs = input.today.screenOnMs.coerceIn(0, DAY_MS),
        keyPressesToday = input.today.keyPresses.coerceIn(0, MAX_KEY_PRESSES),
        goalState = goalStateOf(screenGoal?.state),
        goalUsedMs = screenGoal?.usedMs?.coerceIn(0, DAY_MS),
        goalLimitMs = screenGoal?.goal?.dailyLimitMs?.coerceIn(1, DAY_MS),
    )
}

private fun foregroundOf(input: SnapshotInputs): Foreground? {
    val pkg = input.foregroundPackage ?: return null
    if (pkg in input.excludedPackages) return Foreground.Excluded
    return Foreground.App(name = input.label(pkg)?.takeIf { it.isNotBlank() } ?: pkg, packageName = pkg)
}

private fun sessionOf(input: SnapshotInputs, tracked: Boolean): Long {
    val start = input.sessionStartMs
    return if (!tracked || start == null) 0L else (input.nowMs - start).coerceIn(0, MAX_SESSION_MS)
}

private fun goalStateOf(state: GoalState?): CaptureGoalState =
    when (state) {
        null -> CaptureGoalState.NONE
        GoalState.ON_TRACK -> CaptureGoalState.UNDER
        GoalState.NEAR_LIMIT -> CaptureGoalState.NEAR
        GoalState.EXCEEDED -> CaptureGoalState.REACHED
    }
