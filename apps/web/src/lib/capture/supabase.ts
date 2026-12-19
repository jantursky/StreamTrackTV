import type { SupabaseClient } from '@supabase/supabase-js'
import { captureSnapshotSchema, LIMITS, type CaptureWithheldReason } from 'streamtrack-tv'
import { z } from 'zod'
import { parseRows, unwrap } from '../supabase/query'
import { CAPTURE_BUCKET } from './storage'
import type { CaptureImages, CaptureStore, OpenResult, OwnerCaptures, RequestStatus } from './ports'

const openResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), id: z.string() }),
  z.object({ status: z.literal('disabled') }),
  z.object({ status: z.literal('not_found') }),
])

const requestStatus = z.object({
  id: z.string(),
  status: z.enum(['pending', 'claimed', 'done', 'refused', 'expired', 'cancelled']),
  reason: z.string().nullable(),
  captureId: z.string().nullable(),
})

const claimRow = z.object({ id: z.string(), expires_at: z.string() })

/** Request state through the SQL functions of the capture migration, with the service role. */
export function supabaseCaptureStore(admin: SupabaseClient): CaptureStore {
  return {
    async setEnabled(deviceId, enabled) {
      const result = await admin.rpc('set_capture_enabled', { p_device_id: deviceId, p_enabled: enabled })
      return z.boolean().parse(unwrap(result))
    },
    async open(deviceId, userId): Promise<OpenResult> {
      const result = await admin.rpc('open_capture_request', {
        p_device_id: deviceId,
        p_user_id: userId,
        p_ttl_seconds: LIMITS.captureRequestTtlSeconds,
      })
      return openResult.parse(unwrap(result))
    },
    async status(requestId, userId): Promise<RequestStatus | null> {
      const data = unwrap(await admin.rpc('capture_request_status', { p_request_id: requestId, p_user_id: userId }))
      return data === null ? null : requestStatus.parse(data)
    },
    async claim(deviceId) {
      const rows = parseRows(claimRow, await admin.rpc('claim_capture_request', { p_device_id: deviceId }))
      const row = rows[0]
      return row ? { id: row.id, expiresAt: row.expires_at } : null
    },
    async isOpen(requestId, deviceId) {
      const result = await admin.rpc('capture_request_open', { p_request_id: requestId, p_device_id: deviceId })
      return z.boolean().parse(unwrap(result))
    },
    async refuse(requestId, deviceId, reason) {
      const result = await admin.rpc('refuse_capture_request', {
        p_request_id: requestId,
        p_device_id: deviceId,
        p_reason: reason,
      })
      return z.boolean().parse(unwrap(result))
    },
    async store(capture) {
      const result = await admin.rpc('store_capture', {
        p_capture_id: capture.captureId,
        p_request_id: capture.requestId,
        p_device_id: capture.deviceId,
        p_captured_at: capture.capturedAt,
        p_snapshot: capture.snapshot,
        p_image_path: capture.imagePath,
        p_withheld: capture.withheld,
      })
      return z.boolean().parse(unwrap(result))
    },
  }
}

const captureRow = z.object({
  id: z.string(),
  taken_at: z.string(),
  captured_at: z.string(),
  snapshot: captureSnapshotSchema,
  image_path: z.string().nullable(),
  withheld: z.string().nullable(),
})

/**
 * The owner's captures through their own session, so row level security decides: only their rows, only the
 * last 24 hours. `owner` must be a session client, never the service role.
 */
export function supabaseOwnerCaptures(session: SupabaseClient): OwnerCaptures {
  return {
    async list(deviceId) {
      const rows = parseRows(
        captureRow,
        await session
          .from('captures')
          .select('id, taken_at, captured_at, snapshot, image_path, withheld')
          .eq('device_id', deviceId)
          .order('taken_at', { ascending: false })
          .limit(LIMITS.maxCapturesPerDevice),
      )
      return rows.map((row) => ({
        id: row.id,
        takenAt: row.taken_at,
        capturedAt: row.captured_at,
        snapshot: row.snapshot,
        imagePath: row.image_path,
        withheld: row.withheld as CaptureWithheldReason | null,
      }))
    },
    async delete(captureId) {
      const rows = parseRows(
        z.object({ image_path: z.string().nullable() }),
        await session.from('captures').delete().eq('id', captureId).select('image_path'),
      )
      const row = rows[0]
      return row ? { imagePath: row.image_path } : null
    },
  }
}

/** The private bucket through the service role. */
export function supabaseCaptureImages(admin: SupabaseClient): CaptureImages {
  const bucket = () => admin.storage.from(CAPTURE_BUCKET)
  return {
    async put(path, bytes) {
      const { error } = await bucket().upload(path, bytes, { contentType: 'image/jpeg', upsert: false })
      if (error) throw new Error(error.message)
    },
    async remove(paths) {
      const { error } = await bucket().remove(paths)
      if (error) throw new Error(error.message)
    },
    async signedUrl(path, seconds) {
      const { data, error } = await bucket().createSignedUrl(path, seconds)
      return error ? null : data.signedUrl
    },
  }
}
