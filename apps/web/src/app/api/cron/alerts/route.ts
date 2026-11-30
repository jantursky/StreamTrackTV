import { sweepAlerts } from '@/lib/alerts/evaluate'
import { supabaseAlertEnv } from '@/lib/alerts/store'
import { isDemoOnly, mailConfig } from '@/lib/env'
import { apiError, jsonResponse } from '@/lib/http/api'
import { isCronRequest } from '@/lib/http/cron'
import { guarded } from '@/lib/http/route'
import { createAdminClient } from '@/lib/supabase/server'

/**
 * Daily alert job (see vercel.json): reports TVs that went silent, sends held alerts once quiet hours are over,
 * and retries failed deliveries. Skips cleanly when Supabase is not configured.
 */
export function GET(request: Request) {
  return guarded(async () => {
    if (!isCronRequest(request)) return apiError('unauthorized', 'Missing or wrong cron secret')
    const admin = isDemoOnly() ? null : createAdminClient()
    if (admin === null) return jsonResponse({ skipped: 'Supabase is not configured' })
    const now = new Date()
    return jsonResponse(await sweepAlerts(supabaseAlertEnv(admin, mailConfig(), () => now)))
  })
}
