package com.jantursky.streamtracktv.core

import com.jantursky.streamtracktv.core.capture.CaptureGoalState
import com.jantursky.streamtracktv.core.capture.CaptureSnapshot
import com.jantursky.streamtracktv.core.capture.Foreground
import com.jantursky.streamtracktv.core.capture.RefusedReason
import com.jantursky.streamtracktv.core.capture.WithheldReason
import com.jantursky.streamtracktv.core.wire.CaptureUploadMetadataDto
import com.jantursky.streamtracktv.core.wire.WireJson
import com.jantursky.streamtracktv.core.wire.toDto
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

class CaptureWireTest {
    private val snapshot =
        CaptureSnapshot(
            capturedAtMs = 1_796_673_630_000,
            foreground = Foreground.App("Netflix", "com.netflix.ninja"),
            sessionMs = 2_520_000,
            appTodayMs = 5_400_000,
            screenOnTodayMs = 10_800_000,
            keyPressesToday = 310,
            goalState = CaptureGoalState.NEAR,
            goalUsedMs = 10_800_000,
            goalLimitMs = 12_600_000,
        )

    private fun json(dto: CaptureUploadMetadataDto): JsonObject =
        Json.parseToJsonElement(WireJson.encodeToString(CaptureUploadMetadataDto.serializer(), dto)).jsonObject

    @Test
    fun `a captured upload with an image has hasImage and no withheld field`() {
        val body = json(CaptureUploadMetadataDto.captured("req", snapshot, null))
        assertEquals("captured", body["outcome"]?.toString()?.trim('"'))
        assertEquals("true", body["hasImage"].toString())
        assertFalse("withheld" in body)
        assertFalse("reason" in body)
    }

    @Test
    fun `a withheld upload says why and has no image`() {
        val body = json(CaptureUploadMetadataDto.captured("req", snapshot, WithheldReason.PROTECTED_CONTENT))
        assertEquals("false", body["hasImage"].toString())
        assertEquals("protected_content", body["withheld"]?.toString()?.trim('"'))
    }

    @Test
    fun `a refusal carries only the reason`() {
        val body = json(CaptureUploadMetadataDto.refused("req", RefusedReason.SCREEN_OFF))
        assertEquals(setOf("schemaVersion", "requestId", "outcome", "reason"), body.keys)
    }

    @Test
    fun `an excluded app is sent without name and package`() {
        val dto = snapshot.copy(foreground = Foreground.Excluded).toDto()
        assertEquals(true, dto.foreground?.excluded)
        assertEquals(null, dto.foreground?.name)
        assertEquals(null, dto.foreground?.packageName)
    }

    @Test
    fun `an app the schema would refuse is sent as no app, and values are kept inside the schema`() {
        val bad = snapshot.copy(foreground = Foreground.App("X", "not a package"), appTodayMs = 99 * HOUR, keyPressesToday = 9_999_999)
        val dto = bad.toDto()
        assertEquals(null, dto.foreground)
        assertEquals(24 * HOUR, dto.appTodayMs)
        assertEquals(1_000_000, dto.keyPressesToday)
    }

    @Test
    fun `the capture time is an ISO instant`() {
        assertEquals("2026-12-07T20:00:30Z", snapshot.toDto().capturedAt)
    }
}
