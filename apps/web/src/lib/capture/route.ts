import { captureEnabled, isDemoOnly } from '../env'
import { currentUser } from '../auth/session'
import { apiError } from '../http/api'
import { deviceApi } from '../http/route'
import { createAdminClient, createSessionClient } from '../supabase/server'
import { supabaseRateLimiter } from '../supabase/stores'
import type { CaptureDeviceDeps } from './device'
import type { CaptureOwnerDeps } from './owner'
import { supabaseCaptureImages, supabaseCaptureStore, supabaseOwnerCaptures } from './supabase'

/** The answer of every capture route while the deployment has capture turned off. */
export const captureOff = () => apiError('not_found', 'Not found')

/** Ports for the TV's capture calls; `null` when the feature is off or the deployment is demo-only. */
export function captureDeviceApi(): CaptureDeviceDeps | null {
  if (!captureEnabled()) return null
  const api = deviceApi()
  const admin = isDemoOnly() ? null : createAdminClient()
  if (api === null || admin === null) return null
  return {
    store: supabaseCaptureStore(admin),
    images: supabaseCaptureImages(admin),
    devices: api.ingest,
    limiter: api.limiter,
    now: api.now,
    newId: () => crypto.randomUUID(),
  }
}

/**
 * Ports for the owner's capture calls, tied to the signed-in account of this request. `userId` is null for
 * anyone without a session, so share links and members get the same not found as a stranger.
 */
export async function captureOwnerApi(): Promise<CaptureOwnerDeps | null> {
  if (!captureEnabled() || isDemoOnly()) return null
  const admin = createAdminClient()
  const session = await createSessionClient()
  if (admin === null || session === null) return null
  const user = await currentUser()
  return {
    userId: user?.id ?? null,
    store: supabaseCaptureStore(admin),
    captures: supabaseOwnerCaptures(session),
    images: supabaseCaptureImages(admin),
    limiter: supabaseRateLimiter(admin),
    now: () => new Date(),
  }
}
