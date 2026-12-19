import {
  LIMITS,
  captureSettingsRequestSchema,
  capturePollRequestSchema,
  captureUploadMetadataSchema,
  type CapturePollResponse,
  type CaptureSettingsResponse,
  type CaptureUploadResponse,
} from 'streamtrack-tv'
import { apiError, jsonResponse, parseBody, rateLimited } from '../http/api'
import type { DeviceCredential, IngestStore, RateLimiter } from '../ingest/ports'
import { bearerToken, digestsEqual, sha256 } from '../security/tokens'
import { CAPTURE_RATE_LIMITS, MAX_UPLOAD_BYTES, SETTINGS_MAX_BYTES, captureImagePath } from './limits'
import type { CaptureImages, CaptureStore } from './ports'

export interface CaptureDeviceDeps {
  store: CaptureStore
  images: CaptureImages
  devices: Pick<IngestStore, 'deviceByTokenHash'>
  limiter: RateLimiter
  now: () => Date
  newId: () => string
}

type Authenticated = { ok: true; device: DeviceCredential } | { ok: false; response: Response }

async function authenticate(request: Request, deps: CaptureDeviceDeps): Promise<Authenticated> {
  const token = bearerToken(request.headers.get('authorization'))
  if (token === null) return { ok: false, response: apiError('unauthorized', 'Missing or malformed device token') }
  const tokenHash = sha256(token)
  const device = await deps.devices.deviceByTokenHash(tokenHash)
  if (device === null || !digestsEqual(device.tokenHash, tokenHash)) {
    return { ok: false, response: apiError('unauthorized', 'Unknown or revoked device token') }
  }
  return { ok: true, device }
}

async function limited(
  deps: CaptureDeviceDeps,
  name: keyof typeof CAPTURE_RATE_LIMITS,
  deviceId: string,
): Promise<Response | null> {
  const { limit, windowSeconds } = CAPTURE_RATE_LIMITS[name]
  if (await deps.limiter.hit(`capture-${name}:${deviceId}`, limit, windowSeconds)) return null
  return rateLimited(`Too many capture ${name} calls, try again later`, windowSeconds, deps.now())
}

/** `POST /api/v1/capture/settings`: the TV owner turned Remote capture on or off on the TV. */
export async function handleCaptureSettings(request: Request, deps: CaptureDeviceDeps): Promise<Response> {
  const auth = await authenticate(request, deps)
  if (!auth.ok) return auth.response
  const tooMany = await limited(deps, 'settings', auth.device.id)
  if (tooMany) return tooMany
  const body = await parseBody(request, captureSettingsRequestSchema, SETTINGS_MAX_BYTES)
  if (!body.ok) return body.response
  if (!(await deps.store.setEnabled(auth.device.id, body.value.enabled))) {
    return apiError('unauthorized', 'Unknown or revoked device token')
  }
  const response: CaptureSettingsResponse = { enabled: body.value.enabled }
  return jsonResponse(response)
}

/** `POST /api/v1/capture/poll`: the TV asks whether the owner wants a capture. */
export async function handleCapturePoll(request: Request, deps: CaptureDeviceDeps): Promise<Response> {
  const auth = await authenticate(request, deps)
  if (!auth.ok) return auth.response
  const tooMany = await limited(deps, 'poll', auth.device.id)
  if (tooMany) return tooMany
  const body = await parseBody(request, capturePollRequestSchema, SETTINGS_MAX_BYTES)
  if (!body.ok) return body.response
  const claimed = await deps.store.claim(auth.device.id)
  const response: CapturePollResponse =
    claimed === null ? { status: 'none' } : { status: 'request', requestId: claimed.id, expiresAt: claimed.expiresAt }
  return jsonResponse(response)
}

type Upload = { ok: true; value: { metadata: unknown; image: Uint8Array | null } } | { ok: false; response: Response }

const tooLarge = () => apiError('invalid_payload', `Upload exceeds ${MAX_UPLOAD_BYTES} bytes`, { status: 413 })

/** Reads the multipart body without ever holding more than the limit. */
async function readUpload(request: Request): Promise<Upload> {
  const type = request.headers.get('content-type') ?? ''
  if (!type.startsWith('multipart/form-data')) {
    return { ok: false, response: apiError('invalid_payload', 'Expected multipart/form-data') }
  }
  if (Number(request.headers.get('content-length') ?? '0') > MAX_UPLOAD_BYTES)
    return { ok: false, response: tooLarge() }
  if (request.body === null) return { ok: false, response: apiError('invalid_payload', 'Missing body') }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_UPLOAD_BYTES) {
      await reader.cancel()
      return { ok: false, response: tooLarge() }
    }
    chunks.push(value)
  }
  let form: FormData
  try {
    form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': type } }).formData()
  } catch {
    return { ok: false, response: apiError('invalid_payload', 'Body is not valid multipart/form-data') }
  }
  const metadataPart = form.get('metadata')
  if (typeof metadataPart !== 'string') {
    return { ok: false, response: apiError('invalid_payload', 'Missing metadata part') }
  }
  let metadata: unknown
  try {
    metadata = JSON.parse(metadataPart)
  } catch {
    return { ok: false, response: apiError('invalid_payload', 'metadata is not valid JSON') }
  }
  const imagePart = form.get('image')
  if (imagePart === null) return { ok: true, value: { metadata, image: null } }
  if (typeof imagePart === 'string') return { ok: false, response: apiError('invalid_payload', 'image must be a file') }
  if (imagePart.size > LIMITS.maxCaptureImageBytes) return { ok: false, response: tooLarge() }
  return { ok: true, value: { metadata, image: new Uint8Array(await imagePart.arrayBuffer()) } }
}

const isJpeg = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

/** `POST /api/v1/capture/upload`: the TV answers a request with a snapshot (and image), or refuses it. */
export async function handleCaptureUpload(request: Request, deps: CaptureDeviceDeps): Promise<Response> {
  const auth = await authenticate(request, deps)
  if (!auth.ok) return auth.response
  const tooMany = await limited(deps, 'upload', auth.device.id)
  if (tooMany) return tooMany

  const upload = await readUpload(request)
  if (!upload.ok) return upload.response
  const parsed = captureUploadMetadataSchema.safeParse(upload.value.metadata)
  if (!parsed.success) {
    return apiError('invalid_payload', parsed.error.issues[0]?.message ?? 'Invalid metadata', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })),
    })
  }
  const metadata = parsed.data
  const { image } = upload.value
  const device = auth.device

  if (metadata.outcome === 'refused') {
    if (image !== null) return apiError('invalid_payload', 'A refusal carries no image')
    const done = await deps.store.refuse(metadata.requestId, device.id, metadata.reason)
    if (!done) return apiError('not_found', 'No open capture request')
    const response: CaptureUploadResponse = { stored: false }
    return jsonResponse(response)
  }

  if (metadata.hasImage !== (image !== null)) {
    return apiError('invalid_payload', 'hasImage does not match the image part')
  }
  if (image !== null && !isJpeg(image)) {
    return apiError('invalid_payload', 'The image must be a JPEG', { status: 415 })
  }
  if (!(await deps.store.isOpen(metadata.requestId, device.id))) {
    return apiError('not_found', 'No open capture request')
  }

  const captureId = deps.newId()
  const imagePath = image === null ? null : captureImagePath(device.userId, device.id, captureId)
  if (imagePath !== null && image !== null) await deps.images.put(imagePath, image)
  try {
    const stored = await deps.store.store({
      captureId,
      requestId: metadata.requestId,
      deviceId: device.id,
      capturedAt: metadata.snapshot.capturedAt,
      snapshot: metadata.snapshot,
      imagePath,
      withheld: metadata.withheld ?? null,
    })
    if (!stored) {
      if (imagePath !== null) await deps.images.remove([imagePath])
      return apiError('not_found', 'No open capture request')
    }
  } catch (error) {
    if (imagePath !== null) await deps.images.remove([imagePath])
    throw error
  }
  const response: CaptureUploadResponse = { stored: true }
  return jsonResponse(response)
}
