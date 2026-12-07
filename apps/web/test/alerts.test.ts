/* eslint-disable @typescript-eslint/require-await -- in-memory fakes implement async ports without awaiting */
import { beforeEach, describe, expect, it } from 'vitest'
import type { DashboardSource } from '../src/lib/data/source'
import type { Buckets, Device, Goal, SecurityEventRecord } from '../src/lib/data/types'
import {
  evaluateAlertsForDevice,
  sendDue,
  sweepAlerts,
  MAX_ATTEMPTS,
  type AlertEnv,
  type AlertStore,
  type DeliveryRow,
  type AlertDevice,
} from '../src/lib/alerts/evaluate'
import {
  NO_ALERTS,
  bedtimeCandidates,
  goalCandidates,
  silentCandidates,
  wrongPinCandidates,
  type AlertSettings,
} from '../src/lib/alerts/kinds'
import { alertMessage, alertText, webhookBody } from '../src/lib/alerts/message'
import { inQuietHours, localMinute } from '../src/lib/alerts/quiet'
import type { WebhookEndpoint } from '../src/lib/alerts/webhook'

const TODAY = '2026-11-11' // a Wednesday
const USER = 'user-1'
const TV = 'tv-1'
const NOW = new Date('2026-11-11T20:00:00Z')
const day = (d: string, hour: number, screenOnMs: number) => ({ deviceId: TV, day: d, hour, screenOnMs })

describe('kinds', () => {
  const device: Device = {
    id: TV,
    name: 'Living room',
    model: null,
    memberId: null,
    lastSeenAt: null,
    revokedAt: null,
    captureEnabled: false,
    createdAt: TODAY,
  }
  const apps = (packageName: string) => ({ packageName, label: 'Netflix', category: 'streaming' as const })
  const screenGoal: Goal = {
    id: 'g1',
    scope: 'device',
    target: TV,
    metric: 'screen_on',
    period: 'day',
    limit: 3_600_000,
  }
  const buckets = (screen: Buckets['screen'], usage: Buckets['usage'] = []): Buckets => ({ screen, usage, keys: [] })

  it('reports a goal that is over, once per period, and only from the device it belongs to', () => {
    const over = buckets([{ deviceId: TV, day: TODAY, hour: 19, screenOnMs: 4_000_000 }])
    const input = {
      goals: [screenGoal],
      devices: [device],
      apps,
      today: TODAY,
      device,
      occurredAt: NOW.toISOString(),
      appNames: false,
    }
    expect(goalCandidates({ ...input, buckets: over })).toEqual([
      { kind: 'goal', dedupeKey: `g1:${TODAY}`, occurredAt: NOW.toISOString(), value: 4_000_000, app: null },
    ])
    expect(goalCandidates({ ...input, buckets: buckets([]) })).toEqual([])
    const other: Device = { ...device, id: 'tv-2' }
    expect(goalCandidates({ ...input, device: other, buckets: over })).toEqual([])
  })

  it('reports an app goal only when this device used the app in the window, and names the app only if allowed', () => {
    const appGoal: Goal = {
      id: 'g2',
      scope: 'app',
      target: 'com.netflix.ninja',
      metric: 'app_time',
      period: 'day',
      limit: 1_000,
    }
    const usage = [{ deviceId: TV, day: TODAY, hour: 20, packageName: 'com.netflix.ninja', foregroundMs: 5_000 }]
    const base = { goals: [appGoal], devices: [device], apps, today: TODAY, device, occurredAt: NOW.toISOString() }
    expect(goalCandidates({ ...base, buckets: buckets([], usage), appNames: true })[0]?.app).toBe('Netflix')
    expect(goalCandidates({ ...base, buckets: buckets([], usage), appNames: false })[0]?.app).toBeNull()
    expect(goalCandidates({ ...base, buckets: buckets([]), appNames: true })).toEqual([])
  })

  it('reports screen time after bedtime once per night, across midnight', () => {
    const window = { start: 22 * 60, end: 7 * 60 }
    const screen = [
      day('2026-11-10', 23, 600_000), // evening of the 10th: night of the 10th
      day('2026-11-11', 0, 300_000), // early morning of the 11th: still the night of the 10th
      day('2026-11-11', 12, 900_000), // noon: outside the window
    ]
    expect(bedtimeCandidates(screen, window, TV, NOW.toISOString())).toEqual([
      { kind: 'bedtime', dedupeKey: '2026-11-10', occurredAt: NOW.toISOString(), value: 900_000, app: null },
    ])
    expect(bedtimeCandidates(screen, { start: 0, end: 0 }, TV, NOW.toISOString())).toEqual([])
  })

  it('reports three wrong PINs once, keyed by the third one, and only while the burst is fresh', () => {
    const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()
    const event = (id: string, minutesAgo: number): SecurityEventRecord => ({
      id,
      deviceId: TV,
      type: 'pin_wrong',
      at: at(minutesAgo),
      receivedAt: at(minutesAgo),
      value: null,
      detail: null,
    })
    expect(wrongPinCandidates([event('a', 30), event('b', 20)], NOW)).toEqual([])
    const burst = [event('a', 30), event('b', 20), event('c', 10)]
    expect(wrongPinCandidates(burst, NOW)).toMatchObject([{ kind: 'wrong_pin', dedupeKey: 'c', value: 3 }])
    expect(wrongPinCandidates([event('a', 300), event('b', 290), event('c', 280)], NOW)).toEqual([])
  })

  it('reports a TV silent for two days, keyed by its last sync truncated to the hour', () => {
    const lastSeen = new Date(NOW.getTime() - 49 * 3_600_000 - 17 * 60_000).toISOString()
    const [candidate] = silentCandidates({ lastSeenAt: lastSeen }, NOW)
    expect(candidate?.dedupeKey).toBe(new Date(Math.floor(Date.parse(lastSeen) / 3_600_000) * 3_600_000).toISOString())
    expect(silentCandidates({ lastSeenAt: new Date(NOW.getTime() - 47 * 3_600_000).toISOString() }, NOW)).toEqual([])
    expect(silentCandidates({ lastSeenAt: null }, NOW)).toEqual([])
  })
})

describe('quiet hours', () => {
  it('handles a window that crosses midnight and one that does not', () => {
    expect(inQuietHours(23 * 60, 22 * 60, 7 * 60)).toBe(true)
    expect(inQuietHours(3 * 60, 22 * 60, 7 * 60)).toBe(true)
    expect(inQuietHours(12 * 60, 22 * 60, 7 * 60)).toBe(false)
    expect(inQuietHours(13 * 60, 12 * 60, 14 * 60)).toBe(true)
    expect(inQuietHours(13 * 60, null, null)).toBe(false)
    expect(inQuietHours(13 * 60, 9 * 60, 9 * 60)).toBe(false)
  })

  it('reads the clock in the owner’s time zone', () => {
    expect(localMinute(new Date('2026-11-11T23:30:00Z'), 'Europe/Bratislava')).toBe(0 * 60 + 30)
    expect(localMinute(new Date('2026-11-11T23:30:00Z'), 'UTC')).toBe(23 * 60 + 30)
  })
})

describe('message', () => {
  it('names the device and leaves app names out unless they are in the payload', () => {
    const payload = {
      kind: 'goal' as const,
      deviceName: 'Living <room>',
      occurredAt: NOW.toISOString(),
      value: 1,
      app: null,
    }
    expect(alertText(payload)).toBe('A limit was reached on Living <room>')
    expect(alertMessage(payload).html).toBe('<p>A limit was reached on Living &lt;room&gt;</p>')
    expect(alertText({ ...payload, app: 'Netflix' })).toBe('A limit was reached on Living <room> for Netflix')
    expect(JSON.parse(webhookBody(payload))).not.toHaveProperty('app')
    expect((JSON.parse(webhookBody({ ...payload, app: 'Netflix' })) as { app: string }).app).toBe('Netflix')
  })
})

/** In-memory store with the same rules as the unique key and the held and dropped transitions. */
class MemoryAlertStore implements AlertStore {
  devices: AlertDevice[] = []
  settingsByUser = new Map<string, AlertSettings>()
  endpoints = new Map<string, WebhookEndpoint>()
  rows: DeliveryRow[] = []

  async device(id: string) {
    return this.devices.find((d) => d.id === id) ?? null
  }
  async settings(userId: string) {
    return this.settingsByUser.get(userId) ?? null
  }
  async webhook(userId: string) {
    return this.endpoints.get(userId) ?? null
  }
  async insertDelivery(row: Parameters<AlertStore['insertDelivery']>[0]) {
    const exists = this.rows.some(
      (r) =>
        r.userId === row.userId &&
        r.deviceId === row.deviceId &&
        r.kind === row.kind &&
        r.dedupeKey === row.dedupeKey &&
        r.channel === row.channel,
    )
    if (exists) return null
    const id = `row-${this.rows.length + 1}`
    this.rows.push({ ...row, id, attempts: 0, createdAt: new Date(NOW).toISOString() })
    return id
  }
  async update(id: string, patch: Parameters<AlertStore['update']>[1]) {
    const row = this.rows.find((r) => r.id === id)
    if (row) Object.assign(row, { status: patch.status, attempts: patch.attempts })
  }
  async open(userId?: string) {
    return this.rows.filter(
      (r) => (r.status === 'held' || r.status === 'pending') && (userId === undefined || r.userId === userId),
    )
  }
  async silentDevices(before: Date) {
    return this.devices.filter(
      (d) => !d.revoked && d.lastSeenAt !== null && Date.parse(d.lastSeenAt) < before.getTime(),
    )
  }
}

function setup(settings: Partial<AlertSettings>, options: { mail?: boolean; webhook?: boolean; now?: Date } = {}) {
  const store = new MemoryAlertStore()
  store.devices.push({ id: TV, userId: USER, name: 'Living room', lastSeenAt: NOW.toISOString(), revoked: false })
  store.settingsByUser.set(USER, { ...NO_ALERTS, ...settings })
  if (options.webhook) store.endpoints.set(USER, { url: 'https://hooks.example/a', secret: 'x'.repeat(40) })
  const sent: { to: string; subject: string }[] = []
  const posted: string[] = []
  const failures = { mail: 0, webhook: 0 }
  let clock = options.now ?? NOW

  const goal: Goal = { id: 'g1', scope: 'device', target: TV, metric: 'screen_on', period: 'day', limit: 3_600_000 }
  const screen: Buckets['screen'] = [{ deviceId: TV, day: TODAY, hour: 19, screenOnMs: 4_000_000 }]
  const source = {
    today: async () => TODAY,
    settings: async () => ({
      timezone: 'UTC',
      timezoneSource: 'account',
      locale: 'en',
      retentionDays: 365,
      digestEnabled: false,
    }),
    devices: async (): Promise<Device[]> => [
      {
        id: TV,
        name: 'Living room',
        model: null,
        memberId: null,
        lastSeenAt: null,
        revokedAt: null,
        captureEnabled: false,
        createdAt: TODAY,
      },
    ],
    apps: async () => [],
    goals: async () => [goal],
    buckets: async (span: { from: string; to: string }, ids: readonly string[] | null): Promise<Buckets> => ({
      usage: [],
      keys: [],
      screen: screen.filter(
        (r) => r.day >= span.from && r.day <= span.to && (ids === null || ids.includes(r.deviceId)),
      ),
    }),
    securityEvents: async () => [],
  } as unknown as DashboardSource

  const env: AlertEnv = {
    store,
    dashboard: () => source,
    mail: options.mail === false ? null : { apiKey: 'key', from: 'StreamTrack TV <a@b.c>' },
    emailOf: async () => 'owner@example.com',
    sendMail: async (_config, to, message) => {
      if (failures.mail > 0) {
        failures.mail--
        throw new Error('Mail provider answered 500')
      }
      sent.push({ to, subject: message.subject })
    },
    postWebhook: async (_endpoint, body) => {
      if (failures.webhook > 0) {
        failures.webhook--
        return { ok: false, reason: 'The endpoint answered 500' }
      }
      posted.push(body)
      return { ok: true }
    },
    now: () => clock,
  }
  return {
    store,
    env,
    sent,
    posted,
    failures,
    setClock: (at: Date) => (clock = at),
  }
}

describe('evaluateAlertsForDevice', () => {
  let ctx: ReturnType<typeof setup>
  beforeEach(() => {
    ctx = setup({ goalReached: true, emailEnabled: true }, { webhook: true })
  })

  it('sends an over-limit goal once per channel, however often the TV syncs', async () => {
    await evaluateAlertsForDevice(ctx.env, TV)
    await evaluateAlertsForDevice(ctx.env, TV)
    await evaluateAlertsForDevice(ctx.env, TV)
    expect(ctx.sent).toHaveLength(1)
    expect(ctx.posted).toHaveLength(1)
    expect(ctx.store.rows.map((r) => `${r.channel}:${r.status}`).sort()).toEqual(['email:sent', 'webhook:sent'])
  })

  it('sends nothing while every kind is off', async () => {
    const quiet = setup({}, { webhook: true })
    await evaluateAlertsForDevice(quiet.env, TV)
    expect(quiet.sent).toHaveLength(0)
    expect(quiet.store.rows).toHaveLength(0)
  })

  it('holds an alert raised in quiet hours and sends it once they are over', async () => {
    const night = setup(
      { goalReached: true, emailEnabled: true, quietStart: 22 * 60, quietEnd: 7 * 60 },
      { now: new Date('2026-11-11T23:30:00Z') },
    )
    await evaluateAlertsForDevice(night.env, TV)
    expect(night.sent).toHaveLength(0)
    expect(night.store.rows[0]?.status).toBe('held')

    night.setClock(new Date('2026-11-12T06:00:00Z'))
    await sendDue(night.env, USER)
    expect(night.sent).toHaveLength(0)

    night.setClock(new Date('2026-11-12T07:30:00Z'))
    await sendDue(night.env, USER)
    expect(night.sent).toHaveLength(1)
    expect(night.store.rows[0]?.status).toBe('sent')
  })

  it('drops a held alert that is older than 12 hours instead of sending it late', async () => {
    const night = setup(
      { goalReached: true, emailEnabled: true, quietStart: 22 * 60, quietEnd: 7 * 60 },
      { now: new Date('2026-11-11T23:30:00Z') },
    )
    await evaluateAlertsForDevice(night.env, TV)
    night.setClock(new Date('2026-11-12T13:00:00Z'))
    await sendDue(night.env, USER)
    expect(night.sent).toHaveLength(0)
    expect(night.store.rows[0]?.status).toBe('dropped')
  })

  it('retries a failed delivery at later runs and marks it failed after three tries', async () => {
    const flaky = setup({ goalReached: true, emailEnabled: true })
    flaky.failures.mail = 10
    await evaluateAlertsForDevice(flaky.env, TV)
    expect(flaky.store.rows[0]).toMatchObject({ status: 'pending', attempts: 1 })
    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      await sendDue(flaky.env, USER)
    }
    expect(flaky.store.rows[0]).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS })
    expect(flaky.sent).toHaveLength(0)
  })

  it('does not send anything when no channel is configured', async () => {
    const none = setup({ goalReached: true, emailEnabled: true }, { mail: false })
    await evaluateAlertsForDevice(none.env, TV)
    expect(none.sent).toHaveLength(0)
    expect(none.store.rows).toHaveLength(0)
  })
})

describe('sweepAlerts', () => {
  it('reports a silent TV once, only for owners who turned that on', async () => {
    const ctx = setup({ silentTv: true, emailEnabled: true })
    ctx.store.devices[0] = {
      ...ctx.store.devices[0]!,
      lastSeenAt: new Date(NOW.getTime() - 50 * 3_600_000).toISOString(),
    }
    const first = await sweepAlerts(ctx.env)
    expect(first.silent).toBe(1)
    expect(ctx.sent.map((s) => s.subject)).toEqual(['StreamTrack TV: Living room has not synced for 2 days'])
    await sweepAlerts(ctx.env)
    expect(ctx.sent).toHaveLength(1)
  })

  it('leaves a silent TV alone when the owner has not asked for it', async () => {
    const ctx = setup({ emailEnabled: true })
    ctx.store.devices[0] = {
      ...ctx.store.devices[0]!,
      lastSeenAt: new Date(NOW.getTime() - 50 * 3_600_000).toISOString(),
    }
    expect((await sweepAlerts(ctx.env)).silent).toBe(0)
    expect(ctx.sent).toHaveLength(0)
  })
})

describe('alerts beside the device API', () => {
  it('leaves the sync answer unchanged when the alert evaluation throws', async () => {
    const { handleSync } = await import('../src/lib/ingest/sync')
    const { sha256 } = await import('../src/lib/security/tokens')
    const { MemoryIngestStore, MemoryLimiter, jsonRequest } = await import('./helpers/memory')
    const token = 'c'.repeat(43)
    const store = new MemoryIngestStore()
    store.devices.push({ id: TV, userId: USER, tokenHash: sha256(token) })
    const body = {
      schemaVersion: 1,
      sentAt: '2026-11-11T20:15:00+01:00',
      timezone: 'UTC',
      usage: [],
      keys: [],
      screen: [{ day: TODAY, hour: 19, screenOnMs: 1_000 }],
    }
    const response = await handleSync(
      jsonRequest('https://tv.example/api/v1/sync', body, { authorization: `Bearer ${token}` }),
      {
        store,
        limiter: new MemoryLimiter(),
        now: () => NOW,
        afterIngest: () => {
          throw new Error('alerts are down')
        },
      },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ accepted: { usage: 0, keys: 0, screen: 1 }, serverTime: NOW.toISOString() })
  })

  it('never throws from the wrapper that runs after the response', async () => {
    const { evaluateAlertsSafely } = await import('../src/lib/alerts/evaluate')
    const ctx = setup({ goalReached: true })
    ctx.env.store.device = async () => {
      throw new Error('database down')
    }
    await expect(evaluateAlertsSafely(ctx.env, TV)).resolves.toBeUndefined()
  })
})
