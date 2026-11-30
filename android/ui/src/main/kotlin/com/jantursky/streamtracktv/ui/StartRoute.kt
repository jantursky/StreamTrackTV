package com.jantursky.streamtracktv.ui

import com.jantursky.streamtracktv.data.settings.StorageChoice

/** The first screen the TV shows. Checks run in this order: the PIN lock, then pairing, then the storage choice. */
enum class StartRoute { WAITING, LOCK, CHOOSE_STORAGE, PAIR, MAIN }

/**
 * Picks the start screen. A TV with a device token always goes to the main shell. Without one, the owner's choice
 * decides: [StorageChoice.LOCAL] goes to the main shell with no server, [StorageChoice.SERVER] goes to pairing, and
 * no choice yet means the choice screen.
 */
fun startRoute(locked: Boolean?, paired: Boolean?, settingsLoaded: Boolean, choice: StorageChoice?): StartRoute =
    when {
        locked == null || paired == null || !settingsLoaded -> StartRoute.WAITING
        locked -> StartRoute.LOCK
        paired -> StartRoute.MAIN
        choice == null -> StartRoute.CHOOSE_STORAGE
        choice == StorageChoice.LOCAL -> StartRoute.MAIN
        else -> StartRoute.PAIR
    }
