package com.jantursky.streamtracktv.collector

import com.jantursky.streamtracktv.core.capture.SnapshotInputs
import com.jantursky.streamtracktv.core.insights.DaySummary
import com.jantursky.streamtracktv.core.wire.CapturePollResponseDto
import com.jantursky.streamtracktv.core.wire.CaptureUploadMetadataDto
import com.jantursky.streamtracktv.sync.UploadOutcome
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val NOW = 1_800_000_000_000L
private val emptyDay = DaySummary(LocalDate.parse("2027-01-15"), 0, 0, emptyMap(), emptyList(), List(24) { 0L }, emptyList())

private class FakeLink(var request: CapturePollResponseDto.Request?) : CaptureLink {
    var polls = 0
    var paired = true
    val uploads = mutableListOf<Triple<CaptureUploadMetadataDto, ByteArray?, Long>>()

    override suspend fun isPaired() = paired

    override suspend fun poll(): CapturePollResponseDto.Request? {
        polls++
        return request
    }

    override suspend fun upload(metadata: CaptureUploadMetadataDto, jpeg: ByteArray?, deadlineMs: Long): UploadOutcome {
        uploads += Triple(metadata, jpeg, deadlineMs)
        return UploadOutcome.Done
    }
}

@OptIn(ExperimentalCoroutinesApi::class)
class CaptureAgentTest {
    private val request = CapturePollResponseDto.Request("req-1", Instant.ofEpochMilli(NOW + 60_000).toString())
    private val link = FakeLink(request)
    private var enabled = true
    private var screenOn = true
    private var canShoot = true
    private var sdk = 34
    private var foreground: String? = "com.netflix.ninja"
    private var shot: ShotResult = ShotResult.Image(byteArrayOf(9))
    private var shots = 0
    private var notices = 0
    private var now = NOW

    private fun agent(pause: suspend (Long) -> Unit = {}) =
        CaptureAgent(
            link = link,
            screenshots = {
                shots++
                shot
            },
            captureEnabled = { enabled },
            paired = { link.paired },
            screenOn = { screenOn },
            canTakeScreenshot = { canShoot },
            sdkInt = sdk,
            ownPackage = "com.jantursky.streamtracktv",
            inputs = { t ->
                SnapshotInputs(
                    nowMs = t,
                    foregroundPackage = foreground,
                    label = { "Netflix" },
                    excludedPackages = setOf("com.secret.app"),
                    sessionStartMs = t - 90_000,
                    today = DaySummary(LocalDate.parse("2027-01-15"), 600_000, 12, emptyMap(), emptyList(), List(24) { 0L }, emptyList()),
                    goals = emptyList(),
                )
            },
            notice = { notices++ },
            nowMs = { now },
            pauseMs = pause,
        )

    private val sent get() = link.uploads.single().first

    @Test
    fun `sends the image and a notice for an open request`() =
        runTest {
            agent().tick()
            assertEquals("captured", sent.outcome)
            assertEquals(true, sent.hasImage)
            assertEquals(
                1,
                link.uploads
                    .single()
                    .second
                    ?.size,
            )
            assertEquals(NOW + 60_000, link.uploads.single().third)
            assertEquals(1, notices)
        }

    @Test
    fun `does not even ask the server while capture is off, the TV is unpaired or the screen is off`() =
        runTest {
            enabled = false
            agent().tick()
            enabled = true
            link.paired = false
            agent().tick()
            link.paired = true
            screenOn = false
            agent().tick()
            assertEquals(0, link.polls)
        }

    @Test
    fun `no request means no upload`() =
        runTest {
            link.request = null
            agent().tick()
            assertEquals(1, link.polls)
            assertTrue(link.uploads.isEmpty())
        }

    @Test
    fun `an expired request is dropped`() =
        runTest {
            now = NOW + 61_000
            agent().tick()
            assertTrue(link.uploads.isEmpty())
            assertEquals(0, shots)
        }

    @Test
    fun `below API 30 only the snapshot goes`() =
        runTest {
            sdk = 29
            agent().tick()
            assertEquals(0, shots)
            assertEquals(false, sent.hasImage)
            assertEquals("android_version", sent.withheld)
        }

    @Test
    fun `missing screenshot capability sends a snapshot with no_capability`() =
        runTest {
            canShoot = false
            agent().tick()
            assertEquals("no_capability", sent.withheld)
            assertNull(link.uploads.single().second)
        }

    @Test
    fun `a never-capture screen is not photographed`() =
        runTest {
            foreground = "com.android.settings"
            agent().tick()
            assertEquals(0, shots)
            assertEquals("not_captured_here", sent.withheld)
        }

    @Test
    fun `an excluded app is reported without its name and not photographed`() =
        runTest {
            foreground = "com.secret.app"
            agent().tick()
            assertEquals(0, shots)
            assertEquals("excluded_app", sent.withheld)
            assertEquals(true, sent.snapshot?.foreground?.excluded)
            assertNull(sent.snapshot?.foreground?.packageName)
            assertNull(sent.snapshot?.foreground?.name)
        }

    @Test
    fun `a black frame and a secure window are withheld as protected content`() =
        runTest {
            shot = ShotResult.Black
            agent().tick()
            link.uploads.clear()
            shot = ShotResult.SecureWindow
            agent().tick()
            assertEquals("protected_content", sent.withheld)
            assertNull(link.uploads.single().second)
        }

    @Test
    fun `a failed screenshot still sends the snapshot`() =
        runTest {
            shot = ShotResult.Failed
            agent().tick()
            assertEquals("not_captured_here", sent.withheld)
        }

    @Test
    fun `a request that arrives after capture was switched off is refused`() =
        runTest {
            var calls = 0
            val a =
                CaptureAgent(
                    link,
                    {
                        shots++
                        shot
                    },
                    { calls++ == 0 },
                    { true },
                    { true },
                    { true },
                    34,
                    "x",
                    { SnapshotInputs(it, null, { null }, emptySet(), null, emptyDay, emptyList()) },
                    { notices++ },
                    { now },
                    {},
                )
            a.tick()
            assertEquals("refused", sent.outcome)
            assertEquals("capture_disabled", sent.reason)
            assertEquals(0, shots)
            assertEquals(0, notices)
        }

    @Test
    fun `the loop polls every 10 seconds on a fake clock`() =
        runTest {
            link.request = null
            val job = async(start = CoroutineStart.UNDISPATCHED) { agent { kotlinx.coroutines.delay(it) }.run() }
            runCurrent()
            assertEquals(1, link.polls)
            advanceTimeBy(9_999)
            assertEquals(1, link.polls)
            advanceTimeBy(1)
            runCurrent()
            assertEquals(2, link.polls)
            advanceTimeBy(20_000)
            runCurrent()
            assertEquals(4, link.polls)
            assertEquals(30_000, currentTime)
            job.cancel()
        }
}
