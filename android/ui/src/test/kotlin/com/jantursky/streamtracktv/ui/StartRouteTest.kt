package com.jantursky.streamtracktv.ui

import com.jantursky.streamtracktv.data.settings.StorageChoice
import org.junit.Assert.assertEquals
import org.junit.Test

class StartRouteTest {
    @Test
    fun waitsUntilLockPairingAndSettingsAreKnown() {
        assertEquals(StartRoute.WAITING, startRoute(null, true, true, StorageChoice.LOCAL))
        assertEquals(StartRoute.WAITING, startRoute(false, null, true, StorageChoice.LOCAL))
        assertEquals(StartRoute.WAITING, startRoute(false, false, false, null))
    }

    @Test
    fun lockComesBeforeEverythingElse() {
        assertEquals(StartRoute.LOCK, startRoute(true, true, true, StorageChoice.SERVER))
        assertEquals(StartRoute.LOCK, startRoute(true, false, true, null))
    }

    @Test
    fun pairedTvAlwaysGoesToTheShell() {
        assertEquals(StartRoute.MAIN, startRoute(false, true, true, null))
        assertEquals(StartRoute.MAIN, startRoute(false, true, true, StorageChoice.SERVER))
    }

    @Test
    fun unpairedTvWithoutAChoiceAsksFirst() {
        assertEquals(StartRoute.CHOOSE_STORAGE, startRoute(false, false, true, null))
    }

    @Test
    fun localChoiceRunsWithoutAServer() {
        assertEquals(StartRoute.MAIN, startRoute(false, false, true, StorageChoice.LOCAL))
    }

    @Test
    fun serverChoiceGoesToPairing() {
        assertEquals(StartRoute.PAIR, startRoute(false, false, true, StorageChoice.SERVER))
    }
}
