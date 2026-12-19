package com.jantursky.streamtracktv.collector

import android.content.Context
import android.view.WindowManager
import androidx.test.core.app.ApplicationProvider
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@RunWith(RobolectricTestRunner::class)
class CaptureServiceConfigTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val ns = "http://schemas.android.com/apk/res/android"

    private fun attributes(): android.content.res.XmlResourceParser {
        val parser = context.resources.getXml(R.xml.key_press_service)
        while (parser.name != "accessibility-service") parser.next()
        return parser
    }

    @Test
    fun `the service may take screenshots but still cannot read window content`() {
        val parser = attributes()
        assertTrue(parser.getAttributeBooleanValue(ns, "canTakeScreenshot", false))
        assertFalse(parser.getAttributeBooleanValue(ns, "canRetrieveWindowContent", true))
        assertTrue(parser.getAttributeBooleanValue(ns, "canRequestFilterKeyEvents", false))
    }

    @Test
    fun `the notice window takes no focus and no touches, so no key reaches it`() {
        val params = ReminderBanner.overlayParams(1f)
        val flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        assertEquals(flags, params.flags and flags)
        assertEquals(WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, params.type)
    }
}
