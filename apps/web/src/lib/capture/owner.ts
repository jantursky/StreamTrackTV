import { z } from 'zod'
import { apiError, jsonResponse, parseBody, rateLimited } from '../http/api'
import type { RateLimiter } from '../ingest/ports'
import { CAPTURE_RATE_LIMITS, OWNER_MAX_BYTES, SIGNED_URL_SECONDS } from './limits'
import type { CaptureImages, CaptureRow, CaptureStore, OwnerCaptures } from './ports'

/** Answers for the signed-in owner. Nothing here is reachable with a share link, a member or a token. */
export interface CaptureOwnerDeps {
  /** The signed-in account of this request; `null` for visitors, share links and everyone else. */
  userId: string | null
  store: CaptureStore
  captures: OwnerCaptures
  images: CaptureImages
  limiter: RateLimiter
  now: () => Date
}

const notFound = () => apiError('not_found', 'Not found')
const NO_CACHE = { 'Cache-Control': 'private, no-store' }

const requestBody = z.strictObject({ deviceId: z.uuid() })

/** `POST /api/v1/capture/request`: the owner presses Capture now. */
export async function handleCaptureRequest(request: Request, deps: CaptureOwnerDeps): Promise<Response> {
  if (deps.userId === null) return notFound()
  const body = await parseBody(request, requestBody, OWNER_MAX_BYTES)
  if (!body.ok) return body.response
  const { deviceId } = body.value
  const { limit, windowSeconds } = CAPTURE_RATE_LIMITS.request
  if (!(await deps.limiter.hit(`capture-request:${deviceId}`, limit, windowSeconds))) {
    return rateLimited('Too many capture requests, try again later', windowSeconds, deps.now())
  }
  const result = await deps.store.open(deviceId, deps.userId)
  if (result.status === 'not_found') return notFound()
  if (result.status === 'disabled') {
    return apiError('invalid_payload', 'This TV has not turned on Remote capture', { status: 409 })
  }
  return jsonResponse({ id: result.id, status: 'waiting' }, { headers: NO_CACHE })
}

/** `GET /api/v1/capture/request/:id`: where a request stands. */
export async function handleCaptureStatus(requestId: string, deps: CaptureOwnerDeps): Promise<Response> {
  if (deps.userId === null || !z.uuid().safeParse(requestId).success) return notFound()
  const status = await deps.store.status(requestId, deps.userId)
  if (status === null) return notFound()
  const label = status.status === 'pending' || status.status === 'claimed' ? 'waiting' : status.status
  return jsonResponse(
    { id: status.id, status: label, reason: status.reason, captureId: status.captureId },
    { headers: NO_CACHE },
  )
}

export interface CaptureWithLink {
  id: string
  takenAt: string
  capturedAt: string
  snapshot: CaptureRow['snapshot']
  withheld: CaptureRow['withheld']
  /** A link that works for 60 seconds; `null` when the image was withheld or is gone. */
  imageUrl: string | null
}

/** The device's captures from the last 24 hours, newest first, each with a short-lived image link. */
export async function listCaptures(
  deviceId: string,
  deps: Pick<CaptureOwnerDeps, 'captures' | 'images'>,
): Promise<CaptureWithLink[]> {
  const rows = await deps.captures.list(deviceId)
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      takenAt: row.takenAt,
      capturedAt: row.capturedAt,
      snapshot: row.snapshot,
      withheld: row.withheld,
      imageUrl: row.imagePath === null ? null : await deps.images.signedUrl(row.imagePath, SIGNED_URL_SECONDS),
    })),
  )
}

/** `GET /api/v1/capture?device=<id>`: the device's captures from the last 24 hours, newest first. */
export async function handleCaptureList(deviceId: string | null, deps: CaptureOwnerDeps): Promise<Response> {
  if (deps.userId === null || deviceId === null || !z.uuid().safeParse(deviceId).success) return notFound()
  return jsonResponse({ captures: await listCaptures(deviceId, deps) }, { headers: NO_CACHE })
}

/** `DELETE /api/v1/capture/:id`: removes the capture and its image. */
export async function handleCaptureDelete(captureId: string, deps: CaptureOwnerDeps): Promise<Response> {
  if (deps.userId === null || !z.uuid().safeParse(captureId).success) return notFound()
  const removed = await deps.captures.delete(captureId)
  if (removed === null) return notFound()
  if (removed.imagePath !== null) await deps.images.remove([removed.imagePath])
  return jsonResponse({ deleted: true }, { headers: NO_CACHE })
}
