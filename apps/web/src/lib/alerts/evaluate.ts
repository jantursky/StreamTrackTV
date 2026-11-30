import { appDirectory } from '../data/catalog'
import type { DashboardSource } from '../data/source'
import type { Device } from '../data/types'
import type { MailConfig } from '../env'
import { addDays, startOfWeek } from '../time/days'
import { alertMessage, webhookBody, type AlertPayload } from './message'
import { localMinute, inQuietHours } from './quiet'
import {
  ALERT_KINDS,
  bedtimeCandidates,
  enabledKind,
  goalCandidates,
  SILENT_AFTER_MS,
  silentCandidates,
  wrongPinCandidates,
  type AlertKind,
  type AlertSettings,
  type Candidate,
} from './kinds'
import type { WebhookEndpoint, WebhookResult } from './webhook'
import type { MailMessage } from '../digest/mail'

/** A delivery that failed this often is marked failed and no longer retried. */
export const MAX_ATTEMPTS = 3
/** A held alert older than this is dropped rather than sent late: a bedtime alert at breakfast is noise. */
export const HELD_MAX_MS = 12 * 3_600_000
/** Stored error text, kept short so a failed delivery can be listed on the settings page. */
const LAST_ERROR_MAX = 200

export type Channel = 'email' | 'webhook'

export interface AlertDevice {
  id: string
  userId: string
  name: string
  lastSeenAt: string | null
  revoked: boolean
}

export interface DeliveryRow {
  id: string
  userId: string
  deviceId: string
  kind: AlertKind
  dedupeKey: string
  channel: Channel
  status: 'held' | 'pending' | 'sent' | 'failed' | 'dropped'
  attempts: number
  payload: AlertPayload
  createdAt: string
}

/** Everything the evaluator reads and writes. The Supabase adapter and an in-memory fake both implement it. */
export interface AlertStore {
  device(deviceId: string): Promise<AlertDevice | null>
  /** `null` when the owner has never opened the alert settings: nothing is on. */
  settings(userId: string): Promise<AlertSettings | null>
  webhook(userId: string): Promise<WebhookEndpoint | null>
  /** Inserts one delivery; returns its id, or `null` when the same alert and channel already exists. */
  insertDelivery(
    row: Omit<DeliveryRow, 'id' | 'attempts' | 'createdAt' | 'status'> & { status: 'held' | 'pending' },
  ): Promise<string | null>
  update(
    id: string,
    patch: { status: DeliveryRow['status']; attempts: number; lastError?: string | null; sentAt?: string },
  ): Promise<void>
  /** Deliveries still to do: held, or pending after a failed try. */
  open(userId?: string): Promise<DeliveryRow[]>
  /** Devices that have synced before `before` and are not revoked, across all owners. */
  silentDevices(before: Date): Promise<AlertDevice[]>
}

export interface AlertEnv {
  store: AlertStore
  /** The owner's data, read the same way the dashboard and the digest read it. */
  dashboard(userId: string): DashboardSource
  mail: MailConfig | null
  emailOf(userId: string): Promise<string | null>
  sendMail(config: MailConfig, to: string, message: MailMessage): Promise<void>
  postWebhook(endpoint: WebhookEndpoint, body: string, now: Date): Promise<WebhookResult>
  now(): Date
}

/** Whether the owner's quiet hours are on right now, in their own time zone. */
async function quietNow(env: AlertEnv, userId: string, settings: AlertSettings, now: Date): Promise<boolean> {
  const { timezone } = await env.dashboard(userId).settings()
  return inQuietHours(localMinute(now, timezone), settings.quietStart, settings.quietEnd)
}

async function sendDelivery(env: AlertEnv, row: DeliveryRow, now: Date): Promise<void> {
  let result: { ok: true } | { ok: false; reason: string }
  if (row.channel === 'email') {
    const mail = env.mail
    const to = await env.emailOf(row.userId)
    if (mail === null) result = { ok: false, reason: 'No mail provider is set' }
    else if (to === null) result = { ok: false, reason: 'The owner has no email address' }
    else {
      try {
        await env.sendMail(mail, to, alertMessage(row.payload))
        result = { ok: true }
      } catch (error) {
        result = { ok: false, reason: error instanceof Error ? error.message : 'The mail could not be sent' }
      }
    }
  } else {
    const endpoint = await env.store.webhook(row.userId)
    result = endpoint
      ? await env.postWebhook(endpoint, webhookBody(row.payload), now)
      : { ok: false, reason: 'There is no webhook address' }
  }

  const attempts = row.attempts + 1
  if (result.ok) {
    await env.store.update(row.id, { status: 'sent', attempts, lastError: null, sentAt: now.toISOString() })
  } else {
    await env.store.update(row.id, {
      status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
      attempts,
      lastError: result.reason.slice(0, LAST_ERROR_MAX),
    })
  }
}

/**
 * Stores each candidate once per channel and sends it now, or holds it while the owner's quiet hours last.
 * The insert comes first: when two evaluations race, only the one whose insert created the row sends.
 */
async function raise(
  env: AlertEnv,
  device: Pick<AlertDevice, 'id' | 'userId' | 'name'>,
  settings: AlertSettings,
  candidates: readonly Candidate[],
  now: Date,
): Promise<void> {
  if (candidates.length === 0) return
  const channels: Channel[] = []
  if (settings.emailEnabled && env.mail !== null) channels.push('email')
  if ((await env.store.webhook(device.userId)) !== null) channels.push('webhook')
  if (channels.length === 0) return

  const held = await quietNow(env, device.userId, settings, now)
  for (const candidate of candidates) {
    const payload: AlertPayload = {
      kind: candidate.kind,
      deviceName: device.name,
      occurredAt: candidate.occurredAt,
      value: candidate.value,
      app: candidate.app,
    }
    for (const channel of channels) {
      const id = await env.store.insertDelivery({
        userId: device.userId,
        deviceId: device.id,
        kind: candidate.kind,
        dedupeKey: candidate.dedupeKey,
        channel,
        status: held ? 'held' : 'pending',
        payload,
      })
      if (id !== null && !held) {
        await sendDelivery(
          env,
          {
            id,
            userId: device.userId,
            deviceId: device.id,
            kind: candidate.kind,
            dedupeKey: candidate.dedupeKey,
            channel,
            status: 'pending',
            attempts: 0,
            payload,
            createdAt: now.toISOString(),
          },
          now,
        )
      }
    }
  }
}

/** Sends what is due for one owner: held alerts once quiet hours are over, failed tries that are still allowed. */
export async function sendDue(env: AlertEnv, userId: string): Promise<void> {
  const settings = await env.store.settings(userId)
  if (settings === null) return
  const now = env.now()
  const quiet = await quietNow(env, userId, settings, now)
  for (const row of await env.store.open(userId)) {
    if (row.status === 'held') {
      if (quiet) continue
      if (now.getTime() - Date.parse(row.createdAt) > HELD_MAX_MS) {
        await env.store.update(row.id, { status: 'dropped', attempts: row.attempts })
        continue
      }
      await sendDelivery(env, { ...row, status: 'pending' }, now)
    } else if (row.status === 'pending' && row.attempts > 0 && !quiet) {
      await sendDelivery(env, row, now)
    }
  }
}

/** Everything the owner's enabled alerts say about one device right now. Errors propagate to the caller. */
export async function evaluateAlertsForDevice(env: AlertEnv, deviceId: string): Promise<void> {
  const now = env.now()
  const device = await env.store.device(deviceId)
  if (device === null || device.revoked) return
  const settings = await env.store.settings(device.userId)
  if (settings === null) return
  // Due sends come first: held alerts whose quiet hours are over, and failed tries from earlier runs. New
  // candidates below are sent at once, so a fresh failure waits for the next run before it is retried.
  await sendDue(env, device.userId)
  if (!ALERT_KINDS.some((kind) => enabledKind(settings, kind))) return

  const source = env.dashboard(device.userId)
  const today = await source.today()
  const occurredAt = now.toISOString()
  const candidates: Candidate[] = []

  if (settings.goalReached) {
    const [devices, apps, buckets, goals] = await Promise.all([
      source.devices(),
      source.apps(null),
      source.buckets({ from: startOfWeek(today), to: today }, null),
      source.goals(),
    ])
    const thisDevice = devices.find((d: Device) => d.id === deviceId)
    if (thisDevice !== undefined) {
      candidates.push(
        ...goalCandidates({
          goals,
          buckets,
          devices,
          apps: appDirectory(apps),
          today,
          device: thisDevice,
          occurredAt,
          appNames: settings.appNamesInAlerts,
        }),
      )
    }
  }

  if (settings.bedtimeScreenOn && settings.bedtimeStart !== null && settings.bedtimeEnd !== null) {
    const buckets = await source.buckets({ from: addDays(today, -1), to: today }, [deviceId])
    candidates.push(
      ...bedtimeCandidates(
        buckets.screen,
        { start: settings.bedtimeStart, end: settings.bedtimeEnd },
        deviceId,
        occurredAt,
      ),
    )
  }

  if (settings.wrongPin) {
    const events = await source.securityEvents({ deviceIds: [deviceId], types: ['pin_wrong'], limit: 50 })
    candidates.push(...wrongPinCandidates(events, now))
  }

  await raise(env, device, settings, candidates, now)
}

/**
 * The daily job: releases held alerts, retries failed tries, and reports TVs that have gone silent.
 * Each owner is handled on its own, so one failure does not stop the rest.
 */
export async function sweepAlerts(env: AlertEnv): Promise<{ owners: number; silent: number }> {
  const now = env.now()
  const owners = [...new Set((await env.store.open()).map((row) => row.userId))]
  for (const userId of owners) {
    try {
      await sendDue(env, userId)
    } catch (error) {
      console.error(`alerts for ${userId} could not be sent`, error)
    }
  }

  let silent = 0
  const threshold = new Date(now.getTime() - SILENT_AFTER_MS)
  for (const device of await env.store.silentDevices(threshold)) {
    try {
      const settings = await env.store.settings(device.userId)
      if (!settings?.silentTv) continue
      await raise(env, device, settings, silentCandidates(device, now), now)
      silent++
    } catch (error) {
      console.error(`silent check for device ${device.id} failed`, error)
    }
  }
  return { owners: owners.length, silent }
}

/**
 * Runs an evaluation from `after()`: the response has already gone out, so a failure is only logged.
 * Never throws.
 */
export async function evaluateAlertsSafely(env: AlertEnv, deviceId: string): Promise<void> {
  try {
    await evaluateAlertsForDevice(env, deviceId)
  } catch (error) {
    console.error(`alerts for device ${deviceId} failed`, error)
  }
}
