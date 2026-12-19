package com.jantursky.streamtracktv.collector

import com.jantursky.streamtracktv.core.capture.CAPTURE_POLL_INTERVAL_MS
import com.jantursky.streamtracktv.core.capture.CaptureConditions
import com.jantursky.streamtracktv.core.capture.CaptureDecision
import com.jantursky.streamtracktv.core.capture.SnapshotInputs
import com.jantursky.streamtracktv.core.capture.WithheldReason
import com.jantursky.streamtracktv.core.capture.buildSnapshot
import com.jantursky.streamtracktv.core.capture.decideCapture
import com.jantursky.streamtracktv.core.capture.shouldPollForCapture
import com.jantursky.streamtracktv.core.wire.CapturePollResponseDto
import com.jantursky.streamtracktv.core.wire.CaptureUploadMetadataDto
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import java.time.Instant
import kotlin.coroutines.coroutineContext

/**
 * Asks the server every [CAPTURE_POLL_INTERVAL_MS] whether the owner wants a capture and answers it. It asks only
 * while the owner turned capture on, the TV is paired and the screen is on; in any other state it makes no network
 * call at all. Every dependency is a plain function, so the loop can be driven with a fake clock.
 */
@Suppress("LongParameterList") // every dependency is a plain function so the loop runs on a fake clock
class CaptureAgent(
    private val link: CaptureLink,
    private val screenshots: ScreenshotSource,
    private val captureEnabled: suspend () -> Boolean,
    private val paired: suspend () -> Boolean,
    private val screenOn: () -> Boolean,
    private val canTakeScreenshot: () -> Boolean,
    private val sdkInt: Int,
    private val ownPackage: String,
    private val inputs: suspend (nowMs: Long) -> SnapshotInputs,
    /** Shows the on-screen notice that a capture was taken. */
    private val notice: () -> Unit,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val pauseMs: suspend (Long) -> Unit = { delay(it) },
) {
    /** Runs until the calling coroutine is cancelled. A failed round is dropped; the next one starts clean. */
    @Suppress("TooGenericExceptionCaught") // One bad round must never end the loop.
    suspend fun run() {
        while (coroutineContext.isActive) {
            try {
                tick()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failed: Exception) {
                android.util.Log.w(TAG, "Capture round failed", failed)
            }
            pauseMs(CAPTURE_POLL_INTERVAL_MS)
        }
    }

    /** One round: poll when allowed and answer a request if there is one. */
    suspend fun tick() {
        if (!shouldPollForCapture(captureEnabled(), paired(), screenOn())) return
        val request = link.poll()
        val deadline = request?.let { runCatching { Instant.parse(it.expiresAt).toEpochMilli() }.getOrNull() }
        if (request != null && deadline != null && nowMs() < deadline) answer(request.requestId, deadline)
    }

    private suspend fun answer(requestId: String, deadlineMs: Long) {
        val data = inputs(nowMs())
        val decision =
            decideCapture(
                CaptureConditions(
                    captureEnabled = captureEnabled(),
                    screenOn = screenOn(),
                    canTakeScreenshot = canTakeScreenshot(),
                    sdkInt = sdkInt,
                    foregroundPackage = data.foregroundPackage,
                    excludedPackages = data.excludedPackages,
                    ownPackage = ownPackage,
                ),
            )
        when (decision) {
            is CaptureDecision.Refuse -> {
                link.upload(CaptureUploadMetadataDto.refused(requestId, decision.reason), null, deadlineMs)
            }

            is CaptureDecision.SnapshotOnly -> {
                send(requestId, data, decision.reason, null, deadlineMs)
            }

            CaptureDecision.TakeImage -> {
                when (val shot = screenshots.take()) {
                    is ShotResult.Image -> send(requestId, data, null, shot.jpeg, deadlineMs)
                    ShotResult.Black, ShotResult.SecureWindow -> send(requestId, data, WithheldReason.PROTECTED_CONTENT, null, deadlineMs)
                    ShotResult.Failed -> send(requestId, data, WithheldReason.NOT_CAPTURED_HERE, null, deadlineMs)
                }
            }
        }
    }

    private suspend fun send(requestId: String, data: SnapshotInputs, withheld: WithheldReason?, jpeg: ByteArray?, deadlineMs: Long) {
        val snapshot = buildSnapshot(data.copy(nowMs = nowMs()))
        notice()
        link.upload(CaptureUploadMetadataDto.captured(requestId, snapshot, withheld), jpeg, deadlineMs)
    }

    private companion object {
        const val TAG = "CaptureAgent"
    }
}
