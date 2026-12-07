package com.jantursky.streamtracktv.sync

import com.jantursky.streamtracktv.core.pairing.ServerUrl
import com.jantursky.streamtracktv.core.wire.CaptureUploadMetadataDto
import kotlinx.coroutines.delay

/** How an answer to a capture request ended. */
sealed interface UploadOutcome {
    /** The server stored the capture, or noted the refusal. */
    data object Done : UploadOutcome

    /** The server no longer holds the request (it expired, or capture was turned off). Sending again will not help. */
    data object RequestGone : UploadOutcome

    /** Out of time or the server refused: no further attempts. */
    data class GaveUp(val reason: String) : UploadOutcome
}

/**
 * Sends the answer to a capture request. A failed attempt is repeated only while the request is still alive on the
 * server, so there is never a retry loop that outlives the request: when the deadline is near, it stops.
 */
class CaptureUploader(
    private val api: StreamTrackApi,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val pause: suspend (Long) -> Unit = { delay(it) },
) {
    suspend fun upload(
        server: ServerUrl,
        token: String,
        metadata: CaptureUploadMetadataDto,
        jpeg: ByteArray?,
        deadlineMs: Long,
    ): UploadOutcome {
        var wait = FIRST_PAUSE_MS
        var outcome: UploadOutcome? = null
        var attempts = 0
        while (outcome == null && attempts++ < MAX_ATTEMPTS) {
            val result = api.uploadCapture(server, token, metadata, jpeg)
            outcome =
                when (result) {
                    is ApiResult.Ok -> UploadOutcome.Done
                    is ApiResult.Failed -> settle(result.failure, wait, deadlineMs)
                }
            if (outcome == null) {
                pause(wait)
                wait *= 2
            }
        }
        return outcome ?: UploadOutcome.GaveUp("Too many attempts")
    }

    /** The final outcome of a failed attempt, or null when another attempt is worth making. */
    private fun settle(failure: ApiFailure, wait: Long, deadlineMs: Long): UploadOutcome? =
        when {
            failure is ApiFailure.Rejected && failure.status == NOT_FOUND -> UploadOutcome.RequestGone
            failure !is ApiFailure.Network && failure !is ApiFailure.ServerError -> UploadOutcome.GaveUp(failure.describe())
            nowMs() + wait + MIN_TIME_LEFT_MS > deadlineMs -> UploadOutcome.GaveUp(failure.describe())
            else -> null
        }

    private companion object {
        const val FIRST_PAUSE_MS = 2_000L
        const val MAX_ATTEMPTS = 4
        const val NOT_FOUND = 404

        /** An attempt needs a few seconds to be worth starting. */
        const val MIN_TIME_LEFT_MS = 3_000L
    }
}
