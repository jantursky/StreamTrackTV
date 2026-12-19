package com.jantursky.streamtracktv.sync

import com.jantursky.streamtracktv.core.pairing.ServerUrl
import com.jantursky.streamtracktv.core.wire.CapturePollResponseDto
import com.jantursky.streamtracktv.core.wire.CaptureUploadMetadataDto
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.utils.io.ByteChannel
import io.ktor.utils.io.readRemaining
import kotlinx.coroutines.test.runTest
import kotlinx.io.readByteArray
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class CaptureSyncTest {
    private val server = ServerUrl.parse("https://tv.example.com", allowHttp = false)!!
    private val token = "a".repeat(32)
    private val refused = CaptureUploadMetadataDto(requestId = "r".repeat(8), outcome = "refused", reason = "screen_off")

    @Test
    fun `tells the server the switch with the device token`() =
        runTest {
            val fake = FakeServer(listOf(json("""{"enabled":true}""")))
            val result = fake.api.setCaptureEnabled(server, token, true)
            assertEquals(true, (result as ApiResult.Ok).value.enabled)
            assertEquals(
                "https://tv.example.com/api/v1/capture/settings",
                fake.requests
                    .single()
                    .url
                    .toString(),
            )
            assertEquals("Bearer $token", fake.requests.single().headers[HttpHeaders.Authorization])
            assertTrue(fake.bodyOf(0).endsWith(""""enabled":true}"""))
        }

    @Test
    fun `decodes both poll answers`() =
        runTest {
            val fake =
                FakeServer(
                    listOf(
                        json("""{"status":"none"}"""),
                        json("""{"status":"request","requestId":"abc12345","expiresAt":"2026-11-08T20:25:00Z"}"""),
                    ),
                )
            assertEquals(ApiResult.Ok(CapturePollResponseDto.None), fake.api.pollCapture(server, token))
            assertEquals(
                ApiResult.Ok(CapturePollResponseDto.Request("abc12345", "2026-11-08T20:25:00Z")),
                fake.api.pollCapture(server, token),
            )
            assertEquals("https://tv.example.com/api/v1/capture/poll", fake.requests[0].url.toString())
        }

    @Test
    fun `uploads multipart with the metadata and the image parts`() =
        runTest {
            val fake = FakeServer(listOf(json("""{"stored":true}""")))
            val result = fake.api.uploadCapture(server, token, refused, byteArrayOf(1, 2, 3))
            assertEquals(true, (result as ApiResult.Ok).value.stored)
            val request = fake.requests.single()
            assertEquals(HttpMethod.Post, request.method)
            assertEquals("https://tv.example.com/api/v1/capture/upload", request.url.toString())
            val body = request.body
            assertTrue(body is OutgoingContent.WriteChannelContent)
            assertTrue(body.contentType.toString().startsWith("multipart/form-data"))
            val channel = ByteChannel()
            body.writeTo(channel)
            channel.close()
            val text = String(channel.readRemaining().readByteArray(), Charsets.ISO_8859_1)
            assertTrue("""name=metadata""" in text || "name=\"metadata\"" in text)
            assertTrue("\"outcome\":\"refused\"" in text)
            assertTrue("image/jpeg" in text)
        }

    @Test
    fun `an upload without an image sends only the metadata part`() =
        runTest {
            val fake = FakeServer(listOf(json("""{"stored":true}""")))
            fake.api.uploadCapture(server, token, refused, null)
            val body = fake.requests.single().body as OutgoingContent.WriteChannelContent
            val channel = ByteChannel()
            body.writeTo(channel)
            channel.close()
            val text = String(channel.readRemaining().readByteArray(), Charsets.ISO_8859_1)
            assertTrue("image/jpeg" !in text)
        }

    @Test
    fun `a gone request is not retried`() =
        runTest {
            val fake = FakeServer(listOf(json("""{"error":"not_found","message":"gone"}""", HttpStatusCode.NotFound)))
            val outcome = CaptureUploader(fake.api, nowMs = { 0 }, pause = {}).upload(server, token, refused, null, 60_000)
            assertEquals(UploadOutcome.RequestGone, outcome)
            assertEquals(1, fake.requests.size)
        }

    @Test
    fun `retries a network failure while the request is alive`() =
        runTest {
            val fake = FakeServer(listOf({ throw IOException("down") }, json("""{"stored":true}""")))
            val pauses = mutableListOf<Long>()
            val outcome = CaptureUploader(fake.api, nowMs = { 0 }, pause = { pauses += it }).upload(server, token, refused, null, 60_000)
            assertEquals(UploadOutcome.Done, outcome)
            assertEquals(listOf(2_000L), pauses)
        }

    @Test
    fun `stops retrying when the request is about to expire`() =
        runTest {
            val fake = FakeServer(listOf({ throw IOException("down") }))
            val outcome = CaptureUploader(fake.api, nowMs = { 58_000 }, pause = {}).upload(server, token, refused, null, 60_000)
            assertIs<UploadOutcome.GaveUp>(outcome)
            assertEquals(1, fake.requests.size)
        }
}
