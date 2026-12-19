package com.jantursky.streamtracktv.collector

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.jantursky.streamtracktv.core.insights.Reminder
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

/** Below Android 13 a service context speaks the TV's language, not the one chosen in the app. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30], qualifiers = "en")
class ReminderTextTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    private fun bedtime() = reminderText(context, Reminder.Bedtime) { it }

    @Test
    fun `a reminder uses the app language AppCompat stored`() {
        // The file AppCompat writes when autoStoreLocales is on.
        context
            .openFileOutput("androidx.appcompat.app.AppCompatDelegate.application_locales_record_file", Context.MODE_PRIVATE)
            .use { it.write("""<?xml version="1.0" encoding="UTF-8"?><locales application_locales="sk" />""".toByteArray()) }

        val slovak =
            context.createConfigurationContext(
                android.content.res
                    .Configuration(context.resources.configuration)
                    .apply { setLocale(Locale.forLanguageTag("sk")) },
            )
        assertEquals(slovak.getString(R.string.reminder_bedtime), bedtime())
        assertNotEquals(context.getString(R.string.reminder_bedtime), bedtime())
    }

    @Test
    fun `without a chosen app language a reminder is in the TV's language`() {
        assertEquals(context.getString(R.string.reminder_bedtime), bedtime())
    }
}
