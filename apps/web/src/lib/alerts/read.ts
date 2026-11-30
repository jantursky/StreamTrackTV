import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { parseRows, unwrap } from '../supabase/query'
import { NO_ALERTS, type AlertSettings } from './kinds'
import { supabaseAlertStore } from './store'

export interface FailedDelivery {
  id: string
  kind: 'goal' | 'bedtime' | 'wrong_pin' | 'silent_tv'
  channel: 'email' | 'webhook'
  attempts: number
  lastError: string | null
  createdAt: string
}

export interface AlertPanelData {
  settings: AlertSettings
  webhookUrl: string | null
  webhookRotatedAt: string | null
  failed: FailedDelivery[]
}

/**
 * What the owner sees on the settings page, read through their own session so row level security applies. The
 * webhook secret is not selectable with this client, so it cannot be read back.
 */
export async function readAlertPanel(client: SupabaseClient, userId: string): Promise<AlertPanelData> {
  const [settings, endpoint, failed] = await Promise.all([
    supabaseAlertStore(client).settings(userId),
    client.from('webhook_endpoints').select('url, rotated_at').eq('user_id', userId).maybeSingle(),
    client
      .from('alert_deliveries')
      .select('id, kind, channel, attempts, last_error, created_at')
      .eq('status', 'failed')
      .order('created_at', { ascending: false })
      .limit(20),
  ])
  const endpointRow = z
    .object({ url: z.string(), rotated_at: z.string().nullable() })
    .nullable()
    .parse(unwrap(endpoint))
  const failedRows = parseRows(
    z.object({
      id: z.string(),
      kind: z.enum(['goal', 'bedtime', 'wrong_pin', 'silent_tv']),
      channel: z.enum(['email', 'webhook']),
      attempts: z.number(),
      last_error: z.string().nullable(),
      created_at: z.string(),
    }),
    failed,
  )
  return {
    settings: settings ?? NO_ALERTS,
    webhookUrl: endpointRow?.url ?? null,
    webhookRotatedAt: endpointRow?.rotated_at ?? null,
    failed: failedRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      channel: r.channel,
      attempts: r.attempts,
      lastError: r.last_error,
      createdAt: r.created_at,
    })),
  }
}
