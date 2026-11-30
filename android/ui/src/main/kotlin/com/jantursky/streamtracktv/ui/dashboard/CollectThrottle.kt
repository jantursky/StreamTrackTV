package com.jantursky.streamtracktv.ui.dashboard

/**
 * Lets a usage collection start only when the previous one started at least [minIntervalMs] ago, so returning to
 * the dashboard again and again does not re-read the usage events every time. A clock that moved backwards
 * counts as due, so a wrong clock cannot block collection for long.
 */
class CollectThrottle(
    private val minIntervalMs: Long,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private var lastStartedMs: Long? = null

    /** True when a collection should start now; the start is recorded when it returns true. */
    @Synchronized
    fun tryStart(): Boolean {
        val now = nowMs()
        val last = lastStartedMs
        if (last != null && now >= last && now - last < minIntervalMs) return false
        lastStartedMs = now
        return true
    }
}
