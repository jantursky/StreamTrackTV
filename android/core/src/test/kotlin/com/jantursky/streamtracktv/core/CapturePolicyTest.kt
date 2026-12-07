package com.jantursky.streamtracktv.core

import com.jantursky.streamtracktv.core.capture.CAPTURE_MAX_WIDTH_PX
import com.jantursky.streamtracktv.core.capture.CaptureConditions
import com.jantursky.streamtracktv.core.capture.CaptureDecision
import com.jantursky.streamtracktv.core.capture.RefusedReason
import com.jantursky.streamtracktv.core.capture.WithheldReason
import com.jantursky.streamtracktv.core.capture.decideCapture
import com.jantursky.streamtracktv.core.capture.isBlackFrame
import com.jantursky.streamtracktv.core.capture.scaledSize
import com.jantursky.streamtracktv.core.capture.shouldPollForCapture
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CapturePolicyTest {
    private val own = "com.jantursky.streamtracktv"

    @Suppress("LongParameterList") // one default per condition keeps each test line short
    private fun decide(
        enabled: Boolean = true,
        screenOn: Boolean = true,
        canShoot: Boolean = true,
        sdk: Int = 34,
        pkg: String? = "com.netflix.ninja",
        excluded: Set<String> = emptySet(),
    ) = decideCapture(CaptureConditions(enabled, screenOn, canShoot, sdk, pkg, excluded, own))

    @Test
    fun `a normal app on a TV that can capture gets an image`() {
        assertEquals(CaptureDecision.TakeImage, decide())
        assertEquals(CaptureDecision.TakeImage, decide(pkg = null))
    }

    @Test
    fun `capture off refuses before anything else`() {
        assertEquals(CaptureDecision.Refuse(RefusedReason.CAPTURE_DISABLED), decide(enabled = false, screenOn = false))
    }

    @Test
    fun `screen off refuses`() {
        assertEquals(CaptureDecision.Refuse(RefusedReason.SCREEN_OFF), decide(screenOn = false))
    }

    @Test
    fun `android 10 and older send the snapshot only`() {
        assertEquals(CaptureDecision.SnapshotOnly(WithheldReason.ANDROID_VERSION), decide(sdk = 29))
        assertEquals(CaptureDecision.SnapshotOnly(WithheldReason.ANDROID_VERSION), decide(sdk = 26, canShoot = false))
        assertEquals(CaptureDecision.TakeImage, decide(sdk = 30))
    }

    @Test
    fun `a service without the capability sends the snapshot only`() {
        assertEquals(CaptureDecision.SnapshotOnly(WithheldReason.NO_CAPABILITY), decide(canShoot = false))
    }

    @Test
    fun `an excluded app is withheld`() {
        val pkg = "com.netflix.ninja"
        assertEquals(CaptureDecision.SnapshotOnly(WithheldReason.EXCLUDED_APP), decide(excluded = setOf(pkg)))
    }

    @Test
    fun `this app and system settings are never captured`() {
        val notHere = CaptureDecision.SnapshotOnly(WithheldReason.NOT_CAPTURED_HERE)
        assertEquals(notHere, decide(pkg = own))
        assertEquals(notHere, decide(pkg = "com.android.settings"))
        assertEquals(notHere, decide(pkg = "com.android.tv.settings"))
        assertEquals(notHere, decide(pkg = "com.google.android.tvsettings"))
    }

    @Test
    fun `polling needs capture on, a paired TV and a screen that is on`() {
        assertTrue(shouldPollForCapture(captureEnabled = true, paired = true, screenInteractive = true))
        assertFalse(shouldPollForCapture(captureEnabled = false, paired = true, screenInteractive = true))
        assertFalse(shouldPollForCapture(captureEnabled = true, paired = false, screenInteractive = true))
        assertFalse(shouldPollForCapture(captureEnabled = true, paired = true, screenInteractive = false))
    }

    @Test
    fun `images are scaled down to 1280 wide and never up`() {
        assertEquals(1280 to 720, scaledSize(1920, 1080))
        assertEquals(1280 to 720, scaledSize(3840, 2160))
        assertEquals(1280 to 720, scaledSize(1280, 720))
        assertEquals(1000 to 500, scaledSize(1000, 500))
        assertEquals(CAPTURE_MAX_WIDTH_PX, scaledSize(5000, 5000).first)
        assertFailsWith<IllegalArgumentException> { scaledSize(0, 10) }
    }

    @Test
    fun `an all black frame is detected, a frame with any light is not`() {
        assertTrue(isBlackFrame(IntArray(64) { 0xFF000000.toInt() }))
        assertTrue(isBlackFrame(IntArray(64)))
        assertFalse(isBlackFrame(IntArray(64) { if (it == 7) 0xFF010000.toInt() else 0xFF000000.toInt() }))
        assertFalse(isBlackFrame(IntArray(0)))
    }
}
