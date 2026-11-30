import { createAdminClient } from '../supabase/server'
import { isDemoOnly } from '../env'
import {
  supabaseEventsStore,
  supabaseIngestStore,
  supabasePairingStore,
  supabasePinResetStore,
  supabaseRateLimiter,
} from '../supabase/stores'
import { apiError, withRequestId } from './api'
import { mailConfig } from '../env'
import { supabaseAlertEnv } from '../alerts/store'

/** Service-role ports for the device API; `null` on a demo-only deployment. */
export function deviceApi() {
  const admin = isDemoOnly() ? null : createAdminClient()
  if (admin === null) return null
  return {
    alerts: supabaseAlertEnv(admin, mailConfig(), () => new Date()),
    events: supabaseEventsStore(admin),
    ingest: supabaseIngestStore(admin),
    pairing: supabasePairingStore(admin),
    pinReset: supabasePinResetStore(admin),
    limiter: supabaseRateLimiter(admin),
    now: () => new Date(),
  }
}

export const disabled = () => apiError('not_found', 'The device API is not enabled on this deployment')

/**
 * Turns any unexpected failure into an `ApiError` without leaking internals. Every answer carries a request id,
 * and the same id goes into the server log for a failed request.
 */
export async function guarded(handler: () => Promise<Response>): Promise<Response> {
  const requestId = crypto.randomUUID()
  let response: Response
  try {
    response = await handler()
  } catch (error) {
    console.error(`[request ${requestId}]`, error)
    response = apiError('server_error', 'Unexpected server error')
  }
  if (response.status >= 500) console.error(`[request ${requestId}] answered ${response.status}`)
  return withRequestId(response, requestId)
}

/** Client address as reported by the platform proxy; only used to key rate limits. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded) return forwarded
  return request.headers.get('x-real-ip') ?? 'unknown'
}
