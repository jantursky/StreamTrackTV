package com.jantursky.streamtracktv.core.wire

import com.jantursky.streamtracktv.core.capture.CaptureSnapshot
import com.jantursky.streamtracktv.core.capture.Foreground
import com.jantursky.streamtracktv.core.capture.RefusedReason
import com.jantursky.streamtracktv.core.capture.WithheldReason
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Mirrors of the capture schemas in packages/schema/src/index.ts. Field names are the wire names.

/** Body of `POST /api/v1/capture/settings`: the owner turned Remote capture on or off on the TV. */
@Serializable
public data class CaptureSettingsRequestDto(val schemaVersion: Int = SCHEMA_VERSION, val enabled: Boolean)

@Serializable
public data class CaptureSettingsResponseDto(val enabled: Boolean)

/** Body of `POST /api/v1/capture/poll`. */
@Serializable
public data class CapturePollRequestDto(val schemaVersion: Int = SCHEMA_VERSION)

/** Discriminated by the `status` field, see [WireJson]. */
@Serializable
public sealed interface CapturePollResponseDto {
    @Serializable
    @SerialName("none")
    public data object None : CapturePollResponseDto

    @Serializable
    @SerialName("request")
    public data class Request(val requestId: String, val expiresAt: String) : CapturePollResponseDto
}

/** `name` and `packageName` are left out for an excluded app. */
@Serializable
public data class CaptureForegroundDto(val excluded: Boolean, val name: String? = null, val packageName: String? = null)

@Serializable
public data class CaptureGoalDto(val state: String, val usedMs: Long? = null, val limitMs: Long? = null)

@Serializable
public data class CaptureSnapshotDto(
    val capturedAt: String,
    val foreground: CaptureForegroundDto? = null,
    val sessionMs: Long,
    val appTodayMs: Long,
    val screenOnTodayMs: Long,
    val keyPressesToday: Long,
    val goal: CaptureGoalDto,
)

/**
 * The JSON part of `POST /api/v1/capture/upload`. A captured upload has [snapshot] and [hasImage] (and [withheld]
 * when there is no image); a refused one has only [reason]. Null fields are left out of the JSON, as the strict
 * schema on the server requires. Build one with [captured] or [refused].
 */
@Serializable
public data class CaptureUploadMetadataDto(
    val schemaVersion: Int = SCHEMA_VERSION,
    val requestId: String,
    val outcome: String,
    val snapshot: CaptureSnapshotDto? = null,
    val hasImage: Boolean? = null,
    val withheld: String? = null,
    val reason: String? = null,
) {
    public companion object {
        public fun captured(requestId: String, snapshot: CaptureSnapshot, withheld: WithheldReason?): CaptureUploadMetadataDto =
            CaptureUploadMetadataDto(
                requestId = requestId,
                outcome = "captured",
                snapshot = snapshot.toDto(),
                hasImage = withheld == null,
                withheld = withheld?.wireName,
            )

        public fun refused(requestId: String, reason: RefusedReason): CaptureUploadMetadataDto =
            CaptureUploadMetadataDto(requestId = requestId, outcome = "refused", reason = reason.wireName)
    }
}

@Serializable
public data class CaptureUploadResponseDto(val stored: Boolean)

private const val DAY_MS = 86_400_000L
private const val MAX_SESSION_MS = 7L * DAY_MS

/** The wire form of a snapshot. Values are kept inside what the schema accepts. */
public fun CaptureSnapshot.toDto(): CaptureSnapshotDto =
    CaptureSnapshotDto(
        capturedAt =
            java.time.Instant
                .ofEpochMilli(capturedAtMs)
                .toString(),
        foreground =
            when (val app = foreground) {
                null -> {
                    null
                }

                Foreground.Excluded -> {
                    CaptureForegroundDto(excluded = true)
                }

                is Foreground.App -> {
                    if (isValidPackageName(app.packageName)) {
                        CaptureForegroundDto(
                            excluded = false,
                            name = app.name.take(WireLimits.MAX_LABEL_LENGTH).ifBlank { app.packageName },
                            packageName = app.packageName,
                        )
                    } else {
                        null
                    }
                }
            },
        sessionMs = sessionMs.coerceIn(0, MAX_SESSION_MS),
        appTodayMs = appTodayMs.coerceIn(0, DAY_MS),
        screenOnTodayMs = screenOnTodayMs.coerceIn(0, DAY_MS),
        keyPressesToday = keyPressesToday.coerceIn(0, WireLimits.MAX_KEY_COUNT),
        goal = CaptureGoalDto(goalState.wireName, goalUsedMs, goalLimitMs),
    )
