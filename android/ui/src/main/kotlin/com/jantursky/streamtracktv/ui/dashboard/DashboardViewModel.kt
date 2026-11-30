package com.jantursky.streamtracktv.ui.dashboard

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.jantursky.streamtracktv.ui.UiGraph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate

class DashboardViewModel(private val graph: UiGraph, private val clock: () -> LocalDate = LocalDate::now) : ViewModel() {
    private val today = MutableStateFlow(clock())
    private val openSteps = MutableStateFlow(0)
    private val collectThrottle = CollectThrottle(COLLECT_MIN_INTERVAL_MS)

    /** The model is built on a background dispatcher, so a database write or a key flush never delays a frame. */
    @OptIn(ExperimentalCoroutinesApi::class)
    val model: StateFlow<DashboardModel?> =
        today
            .flatMapLatest { day ->
                combine(
                    graph.usage.observeDays(day.minusDays(WEEK_DAYS - 1), day),
                    graph.settings.settings,
                    graph.usage.observeLabels(),
                    graph.usage.observePendingCount(),
                    combine(graph.syncScheduler.nextRunAt(), openSteps) { next, open -> next to open },
                ) { week, settings, labels, pending, (next, open) ->
                    dashboardModel(DashboardInputs(day, week, settings, labels, pending, next, open))
                }
            }.flowOn(Dispatchers.Default)
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(STOP_TIMEOUT_MS), null)

    /**
     * Called whenever the screen comes back: the day may have changed and permissions may be granted. The
     * permission check runs every time; a usage collection only when the last one started over a minute ago.
     */
    fun refresh() {
        today.value = clock()
        val collect = collectThrottle.tryStart()
        viewModelScope.launch {
            openSteps.value = withContext(Dispatchers.IO) { graph.permissions.statuses().count { !it.granted } }
            if (collect) {
                withContext(Dispatchers.IO) {
                    try {
                        graph.collectNow()
                    } catch (_: SecurityException) {
                        // Usage access missing; the setup card already says so.
                    }
                }
            }
        }
    }

    fun syncNow() = graph.syncScheduler.syncNow()

    private companion object {
        const val WEEK_DAYS = 7L
        const val STOP_TIMEOUT_MS = 5_000L
        const val COLLECT_MIN_INTERVAL_MS = 60_000L
    }
}
