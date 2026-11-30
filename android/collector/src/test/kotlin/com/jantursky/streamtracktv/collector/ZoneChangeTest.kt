package com.jantursky.streamtracktv.collector

import android.content.Context
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.jantursky.streamtracktv.core.aggregation.DeviceEvent
import com.jantursky.streamtracktv.core.model.HourSlot
import com.jantursky.streamtracktv.core.model.KeyBucket
import com.jantursky.streamtracktv.core.model.KeyClass
import com.jantursky.streamtracktv.data.UsageRepository
import com.jantursky.streamtracktv.data.db.StreamTrackDatabase
import com.jantursky.streamtracktv.data.settings.SettingsRepository
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.assertEquals

/** A time zone change must leave each hour once, and key counts must not be touched. */
@RunWith(RobolectricTestRunner::class)
class ZoneChangeTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val db =
        Room
            .inMemoryDatabaseBuilder(
                ApplicationProvider.getApplicationContext<Context>(),
                StreamTrackDatabase::class.java,
            ).allowMainThreadQueries()
            .build()
    private val repository = UsageRepository(db.buckets())

    @After
    fun close() = db.close()

    private fun utc(local: String) =
        LocalDateTime
            .parse(local)
            .atZone(ZoneId.of("UTC"))
            .toInstant()
            .toEpochMilli()

    @Test
    fun `moving from UTC to UTC+2 files each hour once and keeps key counts`() =
        runTest {
            val settings =
                SettingsRepository(
                    PreferenceDataStoreFactory.create(scope = backgroundScope) {
                        folder.newFile("s.preferences_pb").also { it.delete() }
                    },
                )
            var zone = ZoneId.of("UTC")
            var nowMs = utc("2026-11-08T12:00")
            val events = listOf(DeviceEvent.ScreenOn(utc("2026-11-08T10:00")), DeviceEvent.ScreenOff(utc("2026-11-08T10:30")))
            val collector =
                UsageCollector(
                    source = { _, _ -> events },
                    repository = repository,
                    settings = settings,
                    catalog = { null },
                    now = { nowMs },
                    zone = { zone },
                )
            repository.addKeyPresses(listOf(KeyBucket(HourSlot(LocalDate.parse("2026-11-08"), 10), KeyClass.SELECT, 7)))

            collector.collect()
            assertEquals(listOf(10), screenHours())

            zone = ZoneId.of("Europe/Athens")
            nowMs = utc("2026-11-08T13:00")
            collector.collect()
            collector.collect()

            // 10:00 UTC is 12:00 in Athens; the row filed under 10 UTC is gone and the hour is stored once.
            assertEquals(listOf(12), screenHours())
            assertEquals(7L, keyTotal())
        }

    private suspend fun screenHours(): List<Int> =
        repository
            .observeDays(LocalDate.parse("2026-11-07"), LocalDate.parse("2026-11-08"))
            .first()
            .screen
            .map { it.slot.hour }

    private suspend fun keyTotal(): Long =
        db
            .buckets()
            .observeKeys("2026-11-07", "2026-11-08")
            .first()
            .sumOf { it.count }
}
