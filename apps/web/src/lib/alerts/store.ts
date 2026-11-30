import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createSupabaseSource } from '../data/supabase-source'
import type { DashboardSource } from '../data/source'
import type { MailConfig } from '../env'
import { parseRow, parseRows, unwrap } from '../supabase/query'
import { sendMail } from '../digest/mail'
import { minuteOf, NO_ALERTS, type AlertSettings } from './kinds'
import type { AlertPayload } from './message'
import { postWebhook, systemResolve } from './webhook'
import type { AlertDevice, AlertEnv, AlertStore, DeliveryRow } from './evaluate'

const settingsRow = z.object({
  goal_reached: z.boolean(),
  bedtime_screen_on: z.boolean(),
  wrong_pin: z.boolean(),
  silent_tv: z.boolean(),
  quiet_start: z.string().nullable(),
  quiet_end: z.string().nullable(),
  bedtime_start: z.string().nullable(),
  bedtime_end: z.string().nullable(),
  email_enabled: z.boolean(),
  app_names_in_alerts: z.boolean(),
})

const deviceRow = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  last_seen_at: z.string().nullable(),
  revoked_at: z.string().nullable(),
})

const deliveryRow = z.object({
  id: z.string(),
  user_id: z.string(),
  device_id: z.string(),
  kind: z.enum(['goal', 'bedtime', 'wrong_pin', 'silent_tv']),
  dedupe_key: z.string(),
  channel: z.enum(['email', 'webhook']),
  status: z.enum(['held', 'pending', 'sent', 'failed', 'dropped']),
  attempts: z.number(),
  payload: z.custom<AlertPayload>(),
  created_at: z.string(),
})

const toDevice = (row: z.infer<typeof deviceRow>): AlertDevice => ({
  id: row.id,
  userId: row.user_id,
  name: row.name,
  lastSeenAt: row.last_seen_at,
  revoked: row.revoked_at !== null,
})

const toDelivery = (row: z.infer<typeof deliveryRow>): DeliveryRow => ({
  id: row.id,
  userId: row.user_id,
  deviceId: row.device_id,
  kind: row.kind,
  dedupeKey: row.dedupe_key,
  channel: row.channel,
  status: row.status,
  attempts: row.attempts,
  payload: row.payload,
  createdAt: row.created_at,
})

/** Supabase implementation of the alert store. Runs with the service role; every query names its owner. */
export function supabaseAlertStore(admin: SupabaseClient): AlertStore {
  return {
    async device(deviceId) {
      const row = parseRow(
        deviceRow,
        await admin
          .from('devices')
          .select('id, user_id, name, last_seen_at, revoked_at')
          .eq('id', deviceId)
          .maybeSingle(),
      )
      return row === null ? null : toDevice(row)
    },

    async settings(userId) {
      const row = parseRow(
        settingsRow,
        await admin
          .from('alert_settings')
          .select(
            'goal_reached, bedtime_screen_on, wrong_pin, silent_tv, quiet_start, quiet_end, bedtime_start, bedtime_end, email_enabled, app_names_in_alerts',
          )
          .eq('user_id', userId)
          .maybeSingle(),
      )
      if (row === null) return NO_ALERTS
      const settings: AlertSettings = {
        goalReached: row.goal_reached,
        bedtimeScreenOn: row.bedtime_screen_on,
        wrongPin: row.wrong_pin,
        silentTv: row.silent_tv,
        quietStart: minuteOf(row.quiet_start),
        quietEnd: minuteOf(row.quiet_end),
        bedtimeStart: minuteOf(row.bedtime_start),
        bedtimeEnd: minuteOf(row.bedtime_end),
        emailEnabled: row.email_enabled,
        appNamesInAlerts: row.app_names_in_alerts,
      }
      return settings
    },

    async webhook(userId) {
      const row = parseRow(
        z.object({ url: z.string(), secret: z.string() }),
        await admin.from('webhook_endpoints').select('url, secret').eq('user_id', userId).maybeSingle(),
      )
      return row
    },

    async insertDelivery(row) {
      // Upsert with ignored duplicates: a row that already exists comes back as nothing.
      const inserted = parseRows(
        z.object({ id: z.string() }),
        await admin
          .from('alert_deliveries')
          .upsert(
            {
              user_id: row.userId,
              device_id: row.deviceId,
              kind: row.kind,
              dedupe_key: row.dedupeKey,
              channel: row.channel,
              status: row.status,
              payload: row.payload,
            },
            { onConflict: 'user_id,device_id,kind,dedupe_key,channel', ignoreDuplicates: true },
          )
          .select('id'),
      )
      return inserted[0]?.id ?? null
    },

    async update(id, patch) {
      unwrap(
        await admin
          .from('alert_deliveries')
          .update({
            status: patch.status,
            attempts: patch.attempts,
            last_error: patch.lastError ?? null,
            ...(patch.sentAt ? { sent_at: patch.sentAt } : {}),
          })
          .eq('id', id),
      )
    },

    async open(userId) {
      let query = admin
        .from('alert_deliveries')
        .select('id, user_id, device_id, kind, dedupe_key, channel, status, attempts, payload, created_at')
        .in('status', ['held', 'pending'])
      if (userId !== undefined) query = query.eq('user_id', userId)
      return parseRows(deliveryRow, await query.order('created_at', { ascending: true }).limit(500)).map(toDelivery)
    },

    async silentDevices(before) {
      const rows = parseRows(
        deviceRow,
        await admin
          .from('devices')
          .select('id, user_id, name, last_seen_at, revoked_at')
          .is('revoked_at', null)
          .lt('last_seen_at', before.toISOString())
          .limit(1000),
      )
      return rows.map(toDevice)
    },
  }
}

/** The evaluator's environment for the service role: the owner's data, mail, and webhook delivery. */
export function supabaseAlertEnv(admin: SupabaseClient, mail: MailConfig | null, now: () => Date): AlertEnv {
  return {
    store: supabaseAlertStore(admin),
    dashboard: (userId): DashboardSource => createSupabaseSource(admin, userId, now),
    mail,
    async emailOf(userId) {
      const { data, error } = await admin.auth.admin.getUserById(userId)
      return error || !data.user.email ? null : data.user.email
    },
    sendMail: (config, to, message) => sendMail(config, to, message),
    postWebhook: (endpoint, body, at) => postWebhook(endpoint, body, { now: at, resolve: systemResolve }),
    now,
  }
}
