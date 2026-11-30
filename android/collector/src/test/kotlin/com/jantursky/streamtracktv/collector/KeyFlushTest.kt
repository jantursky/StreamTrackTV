package com.jantursky.streamtracktv.collector

import android.content.Context
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import com.jantursky.streamtracktv.core.aggregation.KeyCounter
import com.jantursky.streamtracktv.core.model.KeyBucket
import com.jantursky.streamtracktv.core.model.KeyClass
import kotlinx.coroutines.test.runTest
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.time.ZoneId
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@RunWith(RobolectricTestRunner::class)
class KeyFlushTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    private fun triggerCount(action: String?): Int {
        var triggered = 0
        FlushReceiver { triggered++ }.onReceive(context, Intent(action))
        return triggered
    }

    @Test
    fun `screen off, time zone change and time set each trigger a flush`() {
        assertEquals(1, triggerCount(Intent.ACTION_SCREEN_OFF))
        assertEquals(1, triggerCount(Intent.ACTION_TIMEZONE_CHANGED))
        assertEquals(1, triggerCount(Intent.ACTION_TIME_CHANGED))
    }

    @Test
    fun `other broadcasts do not trigger a flush`() {
        assertEquals(0, triggerCount(Intent.ACTION_SCREEN_ON))
        assertEquals(0, triggerCount(null))
    }

    @Test
    fun `a flush writes the pending counts once and writes nothing when none are pending`() =
        runTest {
            val counter = KeyCounter { ZoneId.of("UTC") }
            counter.record(0L, KeyClass.SELECT)
            counter.record(1L, KeyClass.SELECT)
            val written = mutableListOf<List<KeyBucket>>()
            val flusher = KeyFlusher(counter) { written += it }

            flusher.flush()
            flusher.flush()

            assertEquals(1, written.size, "The second flush has nothing pending and must not call the sink")
            assertEquals(2L, written.single().single().count)
            assertTrue(written.single().single().keyClass == KeyClass.SELECT)
        }
}
