package com.jantursky.streamtracktv.collector

import com.jantursky.streamtracktv.core.pairing.ServerUrl
import com.jantursky.streamtracktv.core.wire.CapturePollResponseDto
import com.jantursky.streamtracktv.core.wire.CaptureUploadMetadataDto
import com.jantursky.streamtracktv.data.credentials.CredentialStore
import com.jantursky.streamtracktv.data.settings.SettingsRepository
import com.jantursky.streamtracktv.sync.ApiResult
import com.jantursky.streamtracktv.sync.CaptureUploader
import com.jantursky.streamtracktv.sync.StreamTrackApi
import com.jantursky.streamtracktv.sync.UploadOutcome

/** The TV's side of the conversation with the server about capture requests. */
interface CaptureLink {
    /** The TV holds a device token, so it can talk to the server. */
    suspend fun isPaired(): Boolean

    /** The open request, or null when there is none or the server could not be reached. */
    suspend fun poll(): CapturePollResponseDto.Request?

    /** Answers a request; retries only until [deadlineMs]. */
    suspend fun upload(metadata: CaptureUploadMetadataDto, jpeg: ByteArray?, deadlineMs: Long): UploadOutcome
}

/** [CaptureLink] over the HTTP API, using the paired device token. */
class ApiCaptureLink(
    private val api: StreamTrackApi,
    private val settings: SettingsRepository,
    private val credentials: CredentialStore,
    private val uploader: CaptureUploader = CaptureUploader(api),
) : CaptureLink {
    override suspend fun isPaired(): Boolean = credentials.token() != null

    override suspend fun poll(): CapturePollResponseDto.Request? {
        val (server, token) = target() ?: return null
        return (api.pollCapture(server, token) as? ApiResult.Ok)?.value as? CapturePollResponseDto.Request
    }

    override suspend fun upload(metadata: CaptureUploadMetadataDto, jpeg: ByteArray?, deadlineMs: Long): UploadOutcome {
        val (server, token) = target() ?: return UploadOutcome.GaveUp("Not paired")
        return uploader.upload(server, token, metadata, jpeg, deadlineMs)
    }

    private suspend fun target(): Pair<ServerUrl, String>? {
        val server = settings.current().serverUrl?.let { ServerUrl.parse(it, allowHttp = true) } ?: return null
        val token = credentials.token() ?: return null
        return server to token
    }
}
